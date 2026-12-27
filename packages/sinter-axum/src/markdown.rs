//! `md.parse` of sinter-markdown in Rust, for the calls the server runs (`sinter({ compute: ['md.parse'] })`): the tree it
//! returns with its default options (raw HTML shown as text, headings and images kept, no `base`), made with pulldown-cmark.
//! CommonMark, GFM tables, task lists, `~~strikethrough~~` and autolinks. tests/fixtures/markdown has documents and their
//! trees, which packages/sinter-markdown/test/server.test.ts compares with `md.parse`. The tree builder is hazel-cms's
//! (crates/hazel-cms-core/src/markdown.rs, MIT): a fix here belongs there too.

use std::ops::Range;

use pulldown_cmark::{Alignment, CodeBlockKind, Event, HeadingLevel, LinkType, Options, Parser, Tag, TagEnd};
use serde_json::{Value, json};

/// How deep quotes, lists (two levels each: the list and its item) and inline formatting may be nested; what is deeper
/// stays the text it was written as. A tree is walked, dropped and written as JSON by recursion, so without a limit a
/// small text could use up the stack. JSON takes two levels for each of these, and serde_json reads up to 128.
const DEEPEST: usize = 50;

fn options() -> Options {
    // Subscript is on only so that a single `~` is not strikethrough, as in markdown-it; the
    // tree turns it back into the text it was written as.
    Options::ENABLE_TABLES | Options::ENABLE_STRIKETHROUGH | Options::ENABLE_TASKLISTS | Options::ENABLE_SUBSCRIPT
}

// The tree ------------------------------------------------------------------------------------

enum Frame {
    /// Block content: the document, a blockquote or a list item.
    Blocks {
        kind: BlockKind,
        out: Vec<Value>,
    },
    List {
        ordered: bool,
        start: Option<u64>,
        spread: bool,
        items: Vec<Value>,
    },
    /// Phrasing content: a paragraph (`implicit` in a tight list item), a heading, a cell, or
    /// an element inside one.
    Inline {
        kind: InlineKind,
        out: Vec<Value>,
    },
    Image {
        url: String,
        title: Option<String>,
        alt: String,
    },
    /// Content shown as the source it was written as (a refused link, a subscript).
    Raw {
        range: Range<usize>,
    },
    Code {
        lang: Option<String>,
        meta: Option<String>,
        value: String,
    },
    Html(String),
    Table {
        align: Vec<Value>,
        rows: Vec<Value>,
    },
    Row(Vec<Value>),
}

enum BlockKind {
    Root,
    Blockquote,
    /// `marker`: a task marker's source, `[x]` or `[ ]`.
    Item {
        checked: Option<bool>,
        marker: Option<String>,
    },
}

enum InlineKind {
    Paragraph { implicit: bool },
    Heading(u8),
    Cell,
    Emphasis,
    Strong,
    Delete,
    Link { url: String, title: Option<String> },
}

struct Builder<'s> {
    source: &'s str,
    stack: Vec<Frame>,
    ids: std::collections::HashSet<String>,
    /// For a heading that was there before: the number to try next.
    repeats: std::collections::HashMap<String, usize>,
}

/// Appends phrasing content, merging adjacent text.
fn push_inline(out: &mut Vec<Value>, node: Value) {
    if node["type"] == "text" {
        let v = node["value"].as_str().unwrap_or_default();
        if v.is_empty() {
            return;
        }
        if let Some(last) = out.last_mut().filter(|n| n["type"] == "text") {
            // (added to, not written again: a paragraph may have thousands of lines)
            if let Value::String(s) = &mut last["value"] {
                s.push_str(v);
                return;
            }
        }
    }
    out.push(node);
}

fn text_node(v: &str) -> Value {
    json!({ "type": "text", "value": v })
}

impl<'s> Builder<'s> {
    fn top_is_blocks(&self) -> bool {
        matches!(self.stack.last(), Some(Frame::Blocks { .. }))
    }

    /// Phrasing content in a tight list item has no paragraph event: open one.
    fn ensure_inline(&mut self) {
        if self.top_is_blocks() {
            self.stack.push(Frame::Inline { kind: InlineKind::Paragraph { implicit: true }, out: Vec::new() });
        }
    }

    /// Closes a paragraph opened by [`Self::ensure_inline`] before a block starts or ends.
    fn close_implicit(&mut self) {
        if matches!(self.stack.last(), Some(Frame::Inline { kind: InlineKind::Paragraph { implicit: true }, .. })) {
            self.end_frame();
        }
    }

    /// The alt text being collected, when the innermost frames are an image's description.
    fn alt(&mut self) -> Option<&mut String> {
        for f in self.stack.iter_mut().rev() {
            match f {
                Frame::Raw { range } if range.start == range.end => continue,
                Frame::Image { alt, .. } => return Some(alt),
                _ => return None,
            }
        }
        None
    }

    fn inline_text(&mut self, v: &str) {
        if let Some(alt) = self.alt() {
            alt.push_str(v);
            return;
        }
        match self.stack.last_mut() {
            Some(Frame::Raw { .. }) => {}
            Some(Frame::Code { value, .. }) => value.push_str(v),
            Some(Frame::Html(s)) => s.push_str(v),
            _ => {
                self.ensure_inline();
                if let Some(Frame::Inline { out, .. }) = self.stack.last_mut() {
                    push_inline(out, text_node(v));
                }
            }
        }
    }

    fn inline_node(&mut self, node: Value) {
        if let Some(alt) = self.alt() {
            // An image's alt is the plain text of its description.
            if node["type"] == "inlineCode" {
                alt.push_str(node["value"].as_str().unwrap_or_default());
            }
            return;
        }
        match self.stack.last_mut() {
            Some(Frame::Raw { .. }) => {}
            _ => {
                self.ensure_inline();
                if let Some(Frame::Inline { out, .. }) = self.stack.last_mut() {
                    push_inline(out, node);
                }
            }
        }
    }

    /// Adds a finished block to the content it belongs in.
    fn add_block(&mut self, node: Value) {
        match self.stack.last_mut() {
            Some(Frame::Blocks { out, .. }) => out.push(node),
            _ => {
                // A block where phrasing content was open cannot happen with pulldown's
                // events; keep the content rather than lose it.
                if let Some(Frame::Inline { out, .. }) = self.stack.last_mut() {
                    out.push(node);
                }
            }
        }
    }

    fn in_cell(&self) -> bool {
        self.stack.iter().any(|f| matches!(f, Frame::Inline { kind: InlineKind::Cell, .. }))
    }

    fn in_link(&self) -> bool {
        self.stack.iter().any(|f| matches!(f, Frame::Inline { kind: InlineKind::Link { .. }, .. }))
    }

    fn start(&mut self, tag: Tag<'_>, range: Range<usize>) {
        let inline_tag = matches!(
            tag,
            Tag::Emphasis | Tag::Strong | Tag::Strikethrough | Tag::Subscript | Tag::Superscript | Tag::Link { .. } | Tag::Image { .. }
        );
        if inline_tag {
            // Inside an image's description or a raw span, only the text counts.
            if matches!(self.stack.last(), Some(Frame::Image { .. })) {
                if let Tag::Image { .. } = tag {
                    // A nested image's alt joins the outer one (see `end_frame`).
                    self.stack.push(Frame::Image { url: String::new(), title: None, alt: String::new() });
                } else {
                    // Emphasis or a link in a description: its text goes to the alt.
                    self.stack.push(Frame::Raw { range: 0..0 });
                }
                return;
            }
            if matches!(self.stack.last(), Some(Frame::Raw { .. })) {
                self.stack.push(Frame::Raw { range: 0..0 });
                return;
            }
            self.ensure_inline();
        } else {
            self.close_implicit();
        }
        let frame = match tag {
            Tag::Paragraph => {
                if let [.., Frame::List { spread, .. }, Frame::Blocks { kind: BlockKind::Item { .. }, .. }] = &mut self.stack[..] {
                    // A paragraph event in an item: the list is loose.
                    *spread = true;
                }
                Frame::Inline { kind: InlineKind::Paragraph { implicit: false }, out: Vec::new() }
            }
            Tag::Heading { level, .. } => Frame::Inline { kind: InlineKind::Heading(heading_depth(level)), out: Vec::new() },
            Tag::BlockQuote(_) => Frame::Blocks { kind: BlockKind::Blockquote, out: Vec::new() },
            Tag::CodeBlock(kind) => {
                let (lang, meta) = match kind {
                    CodeBlockKind::Indented => (None, None),
                    CodeBlockKind::Fenced(info) => {
                        let info = info.trim();
                        match info.find(char::is_whitespace) {
                            None if info.is_empty() => (None, None),
                            None => (Some(info.to_owned()), None),
                            Some(i) => {
                                let meta = info[i..].trim();
                                (Some(info[..i].to_owned()), (!meta.is_empty()).then(|| meta.to_owned()))
                            }
                        }
                    }
                };
                Frame::Code { lang, meta, value: String::new() }
            }
            Tag::HtmlBlock => Frame::Html(String::new()),
            Tag::List(start) => Frame::List { ordered: start.is_some(), start, spread: false, items: Vec::new() },
            Tag::Item => Frame::Blocks { kind: BlockKind::Item { checked: None, marker: None }, out: Vec::new() },
            Tag::Table(align) => Frame::Table {
                align: align
                    .iter()
                    .map(|a| match a {
                        Alignment::None => Value::Null,
                        Alignment::Left => json!("left"),
                        Alignment::Center => json!("center"),
                        Alignment::Right => json!("right"),
                    })
                    .collect(),
                rows: Vec::new(),
            },
            Tag::TableHead | Tag::TableRow => Frame::Row(Vec::new()),
            Tag::TableCell => Frame::Inline { kind: InlineKind::Cell, out: Vec::new() },
            Tag::Emphasis => Frame::Inline { kind: InlineKind::Emphasis, out: Vec::new() },
            Tag::Strong => Frame::Inline { kind: InlineKind::Strong, out: Vec::new() },
            Tag::Strikethrough => Frame::Inline { kind: InlineKind::Delete, out: Vec::new() },
            Tag::Subscript | Tag::Superscript => Frame::Raw { range },
            Tag::Link { link_type, dest_url, title, .. } => {
                let url = match link_type {
                    LinkType::Email => format!("mailto:{dest_url}"),
                    _ => dest_url.to_string(),
                };
                // As written: sinter-markdown neither encodes nor refuses URLs (renderers
                // decide what is safe).
                Frame::Inline { kind: InlineKind::Link { url, title: (!title.is_empty()).then(|| title.to_string()) }, out: Vec::new() }
            }
            Tag::Image { dest_url, title, .. } => {
                Frame::Image { url: dest_url.to_string(), title: (!title.is_empty()).then(|| title.to_string()), alt: String::new() }
            }
            // Not enabled: footnotes, definition lists, metadata blocks.
            _ => Frame::Raw { range: 0..0 },
        };
        self.stack.push(frame);
    }

    fn end(&mut self, tag: TagEnd) {
        let block_end = matches!(tag, TagEnd::Item | TagEnd::BlockQuote(_) | TagEnd::List(_) | TagEnd::Paragraph);
        if block_end && !matches!(tag, TagEnd::Paragraph) {
            self.close_implicit();
        }
        self.end_frame();
    }

    fn end_frame(&mut self) {
        let Some(frame) = self.stack.pop() else { return };
        match frame {
            Frame::Blocks { kind: BlockKind::Root, .. } => unreachable!("the root frame is never popped"),
            Frame::Blocks { kind: BlockKind::Blockquote, out } => self.add_block(json!({ "type": "blockquote", "children": out })),
            Frame::Blocks { kind: BlockKind::Item { mut checked, marker }, mut out } => {
                // A marker with nothing after it is no task (sinter-markdown wants text after it).
                if let (true, Some(m)) = (out.is_empty(), marker) {
                    checked = None;
                    out.push(json!({ "type": "paragraph", "children": [text_node(&m)] }));
                }
                if let Some(Frame::List { items, .. }) = self.stack.last_mut() {
                    items.push(json!({ "type": "listItem", "checked": checked, "children": out }));
                }
            }
            Frame::List { ordered, start, spread, items } => self.add_block(json!({
                "type": "list", "ordered": ordered, "start": start, "spread": spread, "children": items,
            })),
            Frame::Inline { kind, mut out } => {
                if !self.in_link() && !matches!(kind, InlineKind::Link { .. }) {
                    out = linkify(out);
                }
                match kind {
                    InlineKind::Paragraph { .. } => {
                        if !out.is_empty() {
                            self.add_block(json!({ "type": "paragraph", "children": out }));
                        }
                    }
                    InlineKind::Heading(depth) => {
                        let slug = numbered_slug(&plain(&out), &mut self.ids, &mut self.repeats);
                        self.add_block(json!({ "type": "heading", "depth": depth, "slug": slug, "children": out }));
                    }
                    InlineKind::Cell => {
                        if let Some(Frame::Row(cells)) = self.stack.last_mut() {
                            cells.push(json!({ "type": "tableCell", "children": out }));
                        }
                    }
                    InlineKind::Emphasis => self.inline_node(json!({ "type": "emphasis", "children": out })),
                    InlineKind::Strong => self.inline_node(json!({ "type": "strong", "children": out })),
                    InlineKind::Delete => self.inline_node(json!({ "type": "delete", "children": out })),
                    InlineKind::Link { url, title } => {
                        self.inline_node(json!({ "type": "link", "url": url, "title": title, "children": out }))
                    }
                }
            }
            Frame::Image { url, title, alt } => match self.alt() {
                // An image inside an image's description adds its alt text.
                Some(outer) => outer.push_str(&alt),
                None => self.inline_node(json!({ "type": "image", "url": url, "title": title, "alt": alt })),
            },
            Frame::Raw { range } => {
                if range.start != range.end {
                    let src = &self.source[range];
                    self.inline_text(src);
                }
            }
            Frame::Code { lang, meta, value } => {
                let value = value.strip_suffix('\n').unwrap_or(&value).to_owned();
                self.add_block(json!({ "type": "code", "lang": lang, "meta": meta, "value": value }));
            }
            Frame::Html(s) => {
                let value = s.trim_end_matches('\n');
                self.add_block(json!({ "type": "paragraph", "children": [text_node(value)] }));
            }
            Frame::Table { align, rows } => {
                self.add_block(json!({ "type": "table", "align": align, "children": rows }));
            }
            Frame::Row(cells) => {
                if let Some(Frame::Table { rows, .. }) = self.stack.last_mut() {
                    rows.push(json!({ "type": "tableRow", "children": cells }));
                }
            }
        }
    }
}

/// `<br>`, `<br/>` or `<br />`
fn is_br(html: &str) -> bool {
    let name = html.strip_prefix('<').and_then(|t| t.strip_suffix('>')).map(|t| t.strip_suffix('/').unwrap_or(t));
    name.is_some_and(|n| n.trim_end_matches(is_js_space).eq_ignore_ascii_case("br"))
}

fn heading_depth(level: HeadingLevel) -> u8 {
    match level {
        HeadingLevel::H1 => 1,
        HeadingLevel::H2 => 2,
        HeadingLevel::H3 => 3,
        HeadingLevel::H4 => 4,
        HeadingLevel::H5 => 5,
        HeadingLevel::H6 => 6,
    }
}

/// Turns bare URLs and e-mail addresses in text nodes into links, as sinter-markdown's
/// autolink rule does (GFM's extended autolinks): `http(s)://`, `ftp://`, `www.`, `mailto:`,
/// `xmpp:` and plain addresses.
fn linkify(nodes: Vec<Value>) -> Vec<Value> {
    if !nodes.iter().any(|n| n["type"] == "text" && n["value"].as_str().is_some_and(|v| v.contains(['.', '@', ':']))) {
        return nodes;
    }
    let mut out = Vec::with_capacity(nodes.len());
    for n in nodes {
        let Some(text) = n["value"].as_str().filter(|_| n["type"] == "text") else {
            out.push(n);
            continue;
        };
        let mut pos = 0;
        for (start, end, href) in autolinks(text) {
            push_inline(&mut out, text_node(&text[pos..start]));
            out.push(json!({
                "type": "link", "url": href, "title": null, "children": [text_node(&text[start..end])],
            }));
            pos = end;
        }
        push_inline(&mut out, text_node(&text[pos..]));
    }
    out
}

fn is_word(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

fn is_js_space(c: char) -> bool {
    c.is_whitespace() || c == '\u{feff}'
}

/// The length of `[\w.+-]+` at `i`.
fn local_part(b: &[u8], i: usize) -> usize {
    b[i..].iter().take_while(|c| is_word(**c) || matches!(c, b'.' | b'+' | b'-')).count()
}

/// The length of `[\w.+-]+@[\w-]+(?:\.[\w-]+)+` at `i`, if it matches.
fn email_at(b: &[u8], i: usize) -> Option<usize> {
    let word = |k: usize| b[k..].iter().take_while(|c| is_word(**c) || **c == b'-').count();
    let local = local_part(b, i);
    if local == 0 || b.get(i + local) != Some(&b'@') {
        return None;
    }
    let mut k = i + local + 1;
    let first = word(k);
    if first == 0 {
        return None;
    }
    k += first;
    let mut parts = 0;
    while b.get(k) == Some(&b'.') {
        let w = word(k + 1);
        if w == 0 {
            break;
        }
        k += 1 + w;
        parts += 1;
    }
    (parts > 0).then_some(k - i)
}

/// A character of a domain label: not whitespace and not ASCII punctuation other than `-`
/// and `_`.
fn domain_char(c: char) -> bool {
    if is_js_space(c) {
        return false;
    }
    !matches!(c as u32, 0x21..=0x2C | 0x2E | 0x2F | 0x3A..=0x40 | 0x5B..=0x5E | 0x60 | 0x7B..=0x7E)
}

/// The length of a domain (`D+(?:\.D+)*`) at `i`.
fn domain_at(s: &str, i: usize) -> usize {
    let label = |k: usize| -> usize { s[k..].chars().take_while(|c| domain_char(*c)).map(char::len_utf8).sum() };
    let first = label(i);
    if first == 0 {
        return 0;
    }
    let mut k = i + first;
    while s[k..].starts_with('.') {
        let l = label(k + 1);
        if l == 0 {
            break;
        }
        k += 1 + l;
    }
    k - i
}

/// The scanner's match at `i`: a scheme (`https://`, `ftp://`, `www.`, `mailto:`, `xmpp:`),
/// else a run of `[\w.+-]` with an optional `@`. Case-insensitive.
fn scan_at(s: &str, i: usize) -> Option<usize> {
    let rest = &s.as_bytes()[i..];
    let starts = |p: &str| rest.len() >= p.len() && rest[..p.len()].eq_ignore_ascii_case(p.as_bytes());
    for p in ["https://", "http://", "ftp://", "www."] {
        if starts(p) {
            return Some(p.len());
        }
    }
    for p in ["mailto:", "xmpp:"] {
        if starts(p) {
            let b = s.as_bytes();
            let l = local_part(b, i + p.len());
            if l > 0 && b.get(i + p.len() + l) == Some(&b'@') {
                return Some(p.len());
            }
        }
    }
    let l = local_part(s.as_bytes(), i);
    if l == 0 {
        return None;
    }
    Some(if rest.get(l) == Some(&b'@') { l + 1 } else { l })
}

/// The link starting at `i` whose scanner match is `start`: its end and href.
fn link_at(s: &str, i: usize, start: &str) -> Option<(usize, String)> {
    let b = s.as_bytes();
    if start.ends_with('@') || start.ends_with(':') {
        let scheme = if start.ends_with(':') { start } else { "" };
        let j = i + scheme.len();
        let len = email_at(b, j)?;
        let mut email = &s[j..j + len];
        if let Some(e) = email.strip_suffix('.') {
            email = e;
        }
        if email.ends_with(['-', '_']) {
            return None;
        }
        let mut end = j + email.len();
        if scheme.eq_ignore_ascii_case("xmpp:") && b.get(end) == Some(&b'/') {
            let mut k = end + 1;
            while k < b.len() && (is_word(b[k]) || matches!(b[k], b'@' | b'.' | b'-')) {
                k += 1;
            }
            let r = &s[end..k];
            end += r.strip_suffix('.').unwrap_or(r).len();
        }
        let scheme = if scheme.is_empty() { "mailto:" } else { scheme };
        return Some((end, format!("{scheme}{}", &s[j..end])));
    }
    let www = start.len() >= 3 && start[..3].eq_ignore_ascii_case("www");
    let host = i + if www { 0 } else { start.len() };
    let dlen = domain_at(s, host);
    if dlen == 0 {
        return None;
    }
    let domain = &s[host..host + dlen];
    let segments: Vec<&str> = domain.split('.').collect();
    let last_two = segments[segments.len().saturating_sub(2)..].concat();
    if last_two.contains('_') || (www && segments.len() < 3) {
        return None;
    }
    let from = host + dlen;
    let path: usize = s[from..].chars().take_while(|c| !is_js_space(*c) && *c != '<').map(char::len_utf8).sum();
    let mut end = from + path;
    let (mut open, mut close) = (0usize, 0usize);
    for c in &b[i..end] {
        match c {
            b'(' => open += 1,
            b')' => close += 1,
            _ => {}
        }
    }
    while end > from {
        let c = b[end - 1];
        if b"?!.,:*_~'\"".contains(&c) {
            end -= 1;
        } else if c == b')' && close > open {
            close -= 1;
            end -= 1;
        } else if c == b';' {
            match s[..end - 1].rfind('&') {
                Some(amp)
                    if amp >= from && !s[amp + 1..end - 1].is_empty() && s[amp + 1..end - 1].bytes().all(|x| x.is_ascii_alphanumeric()) =>
                {
                    end = amp
                }
                _ => break,
            }
        } else {
            break;
        }
    }
    let href = if www { format!("http://{}", &s[i..end]) } else { s[i..end].to_owned() };
    Some((end, href))
}

/// The autolinks in a text run: `(start, end, href)`.
fn autolinks(s: &str) -> Vec<(usize, usize, String)> {
    let mut out = Vec::new();
    let mut search = 0;
    'scan: while search < s.len() {
        // The leftmost match at or after `search`.
        let mut i = search;
        let len = loop {
            if i >= s.len() {
                break 'scan;
            }
            if let Some(l) = scan_at(s, i) {
                break l;
            }
            i += s[i..].chars().next().map_or(1, char::len_utf8);
        };
        let start = &s[i..i + len];
        let lower = start.to_ascii_lowercase();
        let email = start.ends_with('@') || start.ends_with(':');
        if !email && !["http:", "https:", "ftp:", "www."].iter().any(|p| lower.starts_with(p)) {
            search = i + len;
            continue;
        }
        let prev = s[..i].chars().next_back().unwrap_or(' ');
        let prev_ok = if lower.starts_with("www") {
            is_js_space(prev) || matches!(prev, '*' | '_' | '~' | '(')
        } else if email {
            !(prev.is_ascii_alphanumeric() || matches!(prev, '_' | '.' | '+' | '-'))
        } else {
            !prev.is_ascii_alphanumeric()
        };
        match prev_ok.then(|| link_at(s, i, start)).flatten() {
            Some((end, href)) => {
                out.push((i, end, href));
                search = end;
            }
            None => {
                search = if start.ends_with('@') { i + len } else { i + s[i..].chars().next().map_or(1, char::len_utf8) };
            }
        }
    }
    out
}

/// Whether a tag can have others like it inside, to any depth.
fn nests(tag: &Tag<'_>) -> bool {
    matches!(
        tag,
        Tag::BlockQuote(_)
            | Tag::List(_)
            | Tag::Emphasis
            | Tag::Strong
            | Tag::Strikethrough
            | Tag::Subscript
            | Tag::Superscript
            | Tag::Link { .. }
            | Tag::Image { .. }
    )
}

/// The tree `md.parse(source)` returns, except for what is nested deeper than `DEEPEST`: `{ "type": "root", "children": [...] }`.
fn tree(source: &str) -> Value {
    let mut b = Builder {
        source,
        stack: vec![Frame::Blocks { kind: BlockKind::Root, out: Vec::new() }],
        ids: Default::default(),
        repeats: Default::default(),
    };
    // Inside something nested too deep: how many of its tags are open.
    let mut beyond = 0usize;
    for (event, range) in Parser::new_ext(source, options()).into_offset_iter() {
        if beyond > 0 {
            match event {
                Event::Start(_) => beyond += 1,
                Event::End(_) => beyond -= 1,
                _ => {}
            }
            continue;
        }
        match event {
            Event::Start(tag) if b.stack.len() >= DEEPEST && nests(&tag) => {
                if matches!(tag, Tag::BlockQuote(_) | Tag::List(_)) {
                    b.close_implicit();
                }
                b.inline_text(source[range].trim_end());
                beyond = 1;
            }
            Event::Start(tag) => b.start(tag, range),
            Event::End(tag) => b.end(tag),
            Event::Text(t) => b.inline_text(&t),
            Event::Code(t) => b.inline_node(json!({ "type": "inlineCode", "value": t.as_ref() })),
            Event::Html(t) => {
                if let Some(Frame::Html(s)) = b.stack.last_mut() {
                    s.push_str(&t);
                }
            }
            // an image's alt has none
            Event::InlineHtml(_) if b.alt().is_some() => {}
            // (a cell is one line of Markdown and has no other way to write a line break)
            Event::InlineHtml(t) if is_br(&t) && b.in_cell() => b.inline_node(json!({ "type": "break" })),
            Event::InlineHtml(t) => b.inline_text(&t),
            Event::SoftBreak => b.inline_text("\n"),
            Event::HardBreak => {
                if b.alt().is_some() {
                    b.inline_text("\n");
                } else {
                    b.inline_node(json!({ "type": "break" }));
                }
            }
            Event::Rule => {
                b.close_implicit();
                b.add_block(json!({ "type": "thematicBreak" }));
            }
            Event::TaskListMarker(checked) => {
                if let Some(Frame::Blocks { kind: BlockKind::Item { checked: c, marker }, .. }) =
                    b.stack.iter_mut().rev().find(|f| matches!(f, Frame::Blocks { .. }))
                {
                    *c = Some(checked);
                    *marker = Some(source[range].to_owned());
                }
            }
            Event::FootnoteReference(_) | Event::InlineMath(_) | Event::DisplayMath(_) => {
                b.inline_text(&source[range]);
            }
        }
    }
    while b.stack.len() > 1 {
        b.end_frame();
    }
    let Some(Frame::Blocks { out, .. }) = b.stack.pop() else { unreachable!("the root frame stays") };
    json!({ "type": "root", "children": out })
}

/// The anchor of a heading, as sinter-markdown's `slug` makes it: lower case, punctuation removed, spaces as `-`, `-1`, `-2`, …
/// for repeats. `repeats` keeps how far each has been counted, so that thousands of the same
/// are not counted from the start each time.
fn numbered_slug(
    value: &str,
    taken: &mut std::collections::HashSet<String>,
    repeats: &mut std::collections::HashMap<String, usize>,
) -> String {
    let lower = value.to_lowercase();
    let base: String = lower
        .trim()
        .chars()
        .filter(|c| c.is_alphanumeric() || *c == '_' || *c == ' ' || *c == '-' || is_mark(*c))
        .map(|c| if c == ' ' { '-' } else { c })
        .collect();
    let base = if base.is_empty() { "section".to_owned() } else { base };
    let mut id = base.clone();
    if taken.contains(&id) {
        let next = repeats.entry(base.clone()).or_insert(1);
        while taken.contains(&id) {
            id = format!("{base}-{next}");
            *next += 1;
        }
    }
    taken.insert(id.clone());
    id
}

/// Combining marks in the common blocks (not covered by `is_alphanumeric`).
fn is_mark(c: char) -> bool {
    matches!(c as u32, 0x0300..=0x036F | 0x1AB0..=0x1AFF | 0x1DC0..=0x1DFF | 0x20D0..=0x20FF | 0xFE20..=0xFE2F)
}

/// The text of phrasing content, without its markup.
fn plain(nodes: &[Value]) -> String {
    let mut out = String::new();
    for n in nodes {
        match n["type"].as_str().unwrap_or_default() {
            "text" | "inlineCode" => out.push_str(n["value"].as_str().unwrap_or_default()),
            "image" => out.push_str(n["alt"].as_str().unwrap_or_default()),
            "break" => out.push(' '),
            _ => out.push_str(&plain(n["children"].as_array().map(Vec::as_slice).unwrap_or(&[]))),
        }
    }
    out
}

/// The key of a call with this text as its only argument, as the browser computes it (`callKey` in src/compute-key.ts).
fn key(source: &str) -> String {
    let len = source.encode_utf16().count();
    let (mut a, mut b) = (0xdead_beef_u32, 0x41c6_ce57_u32);
    for c in format!("s{len}:").encode_utf16().chain(source.encode_utf16()) {
        a = (a ^ c as u32).wrapping_mul(2654435761);
        b = (b ^ c as u32).wrapping_mul(1597334677);
    }
    a = (a ^ (a >> 16)).wrapping_mul(2246822507) ^ (b ^ (b >> 13)).wrapping_mul(3266489909);
    b = (b ^ (b >> 16)).wrapping_mul(2246822507) ^ (a ^ (a >> 13)).wrapping_mul(3266489909);
    format!("{b:08x}{a:08x}:{len}")
}

/// The text a job parses, from the API's answer and the path to it; None when there is no text there.
pub(crate) fn source(answer: &[u8], path: &[String]) -> Option<String> {
    let mut answer: Value = serde_json::from_slice(answer).ok()?;
    match path.iter().try_fold(&mut answer, |v, k| v.get_mut(k))?.take() {
        Value::String(s) => Some(s),
        _ => None,
    }
}
/// A text's placeholder, `{"k":…,"v":…}` (docs/compute.md), with `<` escaped.
pub(crate) fn job(source: &str) -> String {
    json!({ "k": key(source), "v": tree(source) }).to_string().replace('<', "\\u003c")
}

#[cfg(test)]
mod tests {
    use super::*;

    /// `UPDATE=1` writes the trees anew: read the diff, then run packages/sinter-markdown's tests, which hold them against `md.parse`.
    #[test]
    fn the_documents_have_their_trees() {
        let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/markdown");
        let mut n = 0;
        for f in std::fs::read_dir(dir).unwrap().map(|e| e.unwrap().path()).filter(|p| p.extension().is_some_and(|x| x == "md")) {
            let (source, json) = (std::fs::read_to_string(&f).unwrap(), f.with_extension("json"));
            let made = json!({ "k": key(&source), "v": tree(&source) });
            if std::env::var_os("UPDATE").is_some() {
                std::fs::write(&json, serde_json::to_string(&made).unwrap() + "\n").unwrap();
            }
            assert_eq!(made, serde_json::from_str::<Value>(&std::fs::read_to_string(&json).unwrap()).unwrap(), "{}", f.display());
            n += 1;
        }
        assert!(n > 5);
    }

    #[test]
    fn a_job_reads_its_text_from_the_answer() {
        let path = |p: &str| p.split('.').map(String::from).collect::<Vec<_>>();
        let answer = br#"{"article":{"body":"a <b>","n":1}}"#;
        let out = job(&source(answer, &path("article.body")).unwrap());
        assert!(out.contains(r#""value":"a \u003cb>""#), "{out}");
        for p in ["article.n", "article.none", "none.body"] {
            assert_eq!(source(answer, &path(p)), None, "{p}");
        }
    }

    #[test]
    fn a_text_is_parsed_once() {
        let kept = std::sync::Mutex::new(crate::cache::Cache::new(10_000));
        let of = |t: &'static str| crate::parsed(&kept, t.into());
        let first = of("a *b*");
        assert_eq!(first, job("a *b*"));
        assert_eq!(of("a *b*").as_ptr(), first.as_ptr());
        assert_eq!(of("a *c*"), job("a *c*"));
    }
}
