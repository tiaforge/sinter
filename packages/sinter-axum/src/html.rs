//! `sinter({ embed: { html } })`, experimental: a listed page is a Jinja template (src/server-template.ts), which
//! MiniJinja fills with the page's data. Here is only what that library lacks: dates, checked attributes, and the
//! app's own helpers.
use std::{borrow::Cow, collections::HashMap, fmt::Write, sync::Arc};

use bytes::Bytes;
use jiff::{Timestamp, civil::Date, tz::TimeZone};
use minijinja::{AutoEscape, Environment, Error, Output, UndefinedBehavior, Value, value::Rest};
use serde::Deserialize;

/// A page's template, as `sinter-embed.json` has it.
#[derive(Debug, Clone, Deserialize)]
pub(crate) struct Template {
    text: String,
    dates: HashMap<String, Table>,
    helpers: Vec<String>,
}
/// A date format: each month's pattern, then the weekdays' names; with a time, each hour's.
#[derive(Debug, Clone, Deserialize)]
struct Table {
    days: Vec<String>,
    #[serde(default)]
    hours: Vec<String>,
}
pub(crate) type Helper = Arc<dyn Fn(&[Value]) -> Value + Send + Sync>;

pub(crate) struct Pages(Environment<'static>);

fn none(v: &Value) -> bool {
    v.is_none() || v.is_undefined()
}
fn text(v: &Value) -> Cow<'_, str> {
    if let Some(t) = v.as_str() {
        return t.into();
    }
    match f64::try_from(v.clone()) {
        _ if none(v) => "".into(),
        // a number as JavaScript writes it
        Ok(n) if v.is_number() && n.fract() == 0.0 && n.abs() < 1e15 => (n as i64).to_string().into(),
        _ => v.to_string().into(),
    }
}
fn escape(out: &mut impl Write, t: &str) -> std::fmt::Result {
    let mut from = 0;
    for (i, b) in t.bytes().enumerate() {
        let e = match b {
            b'&' => "&amp;",
            b'<' => "&lt;",
            b'>' => "&gt;",
            b'"' => "&quot;",
            _ => continue,
        };
        out.write_str(&t[from..i])?;
        out.write_str(e)?;
        from = i + 1;
    }
    out.write_str(&t[from..])
}
/// sinter's rule for addresses (runtime/security.ts).
fn allowed(url: &str) -> bool {
    let url: String = url.chars().filter(|c| *c > ' ').collect();
    let scheme = url.split([':', '/', '?', '#']).next().filter(|s| url[s.len()..].starts_with(':'));
    scheme.is_none_or(|s| ["http", "https", "mailto", "tel", "sms", "ftp"].contains(&s.to_ascii_lowercase().as_str()))
}
fn date(v: &Value, t: &Table, zone: &TimeZone) -> Option<String> {
    let v = v.as_str().filter(|v| !v.is_empty())?;
    let utc = v.len() == 10;
    let at = if utc { v.parse::<Date>().ok()?.to_zoned(TimeZone::UTC).ok()?.timestamp() } else { v.parse::<Timestamp>().ok()? };
    let at = at.to_zoned(if utc && t.hours.is_empty() { TimeZone::UTC } else { zone.clone() });
    let mut out = String::new();
    let hour = t
        .hours
        .get(at.hour() as usize)
        .map(|h| h.replace('\u{1}', &format!("{:02}", at.minute())).replace('\u{2}', &format!("{:02}", at.second())));
    for c in t.days.get(at.month() as usize - 1)?.chars() {
        match c {
            '\u{1}' => write!(out, "{}", at.day()).ok()?,
            '\u{2}' => write!(out, "{:02}", at.day()).ok()?,
            '\u{3}' => write!(out, "{}", at.year()).ok()?,
            '\u{4}' => write!(out, "{:02}", at.year() % 100).ok()?,
            '\u{5}' => out.push_str(t.days.get(12 + at.weekday().to_sunday_zero_offset() as usize)?),
            '\u{6}' => out.push_str(hour.as_deref()?),
            c => out.push(c),
        }
    }
    Some(out)
}

impl Pages {
    pub fn new<'a>(
        pages: impl Iterator<Item = (&'a str, &'a Template)>,
        helpers: HashMap<String, Helper>,
        zone: &str,
    ) -> Result<Self, String> {
        let zone = TimeZone::get(zone).map_err(|e| e.to_string())?;
        let mut env = Environment::new();
        env.set_auto_escape_callback(|_| AutoEscape::Html);
        env.set_undefined_behavior(UndefinedBehavior::Chainable);
        env.set_formatter(|out: &mut Output, _, v| {
            let t = text(v);
            if v.is_safe() { out.write_str(&t) } else { escape(out, &t) }.map_err(Into::into)
        });
        // the zone's offsets this winter and summer: a visitor with others gets their own times from the browser
        let year = Timestamp::now().to_zoned(zone.clone()).year();
        let at =
            |m| Date::new(year, m, 1).ok()?.to_zoned(zone.clone()).ok().map(|z| (z.offset().seconds() / 60, z.timestamp().as_second()));
        let said: Vec<String> = [at(1), at(7)].into_iter().flatten().map(|(o, s)| format!("{o},{s},{s}")).collect();
        env.add_global("zone", said.join(" "));
        env.add_filter("value", |v: Value, or: Value| if none(&v) { or } else { v });
        env.add_filter("len", |v: Value| v.as_str().map_or(v.len().unwrap_or(0), |s| s.encode_utf16().count()));
        env.add_filter("by", |l: Value, key: String, v: Value| {
            l.try_iter().ok().and_then(|mut l| l.find(|x| x.get_attr(&key).is_ok_and(|x| x == v))).unwrap_or_default()
        });
        env.add_filter("run", |v: Value, more: bool| {
            let (t, mut out) = (text(&v), String::new());
            if v.is_safe() { out.write_str(&t) } else { escape(&mut out, &t) }?;
            out += if t.is_empty() {
                "<!---->"
            } else if more {
                "<!--.-->"
            } else {
                ""
            };
            Ok::<_, Error>(Value::from_safe_string(out))
        });
        env.add_filter("attr", |v: Value, name: String, url: bool| {
            let t = if v.is_true() && v.kind() == minijinja::value::ValueKind::Bool { "".into() } else { text(&v) };
            let no = none(&v) || (v.kind() == minijinja::value::ValueKind::Bool && !v.is_true()) || (url && !allowed(&t));
            let mut out = String::new();
            if !no {
                write!(out, " {name}=\"")?;
                escape(&mut out, &t)?;
                out.push('"');
            }
            Ok::<_, Error>(Value::from_safe_string(out))
        });
        env.add_filter("css", |v: Value, name: String| {
            let t = text(&v);
            let no = none(&v) || t.contains([';', '{', '}', '\\']) || t.to_ascii_lowercase().contains("url(");
            let mut out = String::new();
            if !no {
                write!(out, "{name}:")?;
                escape(&mut out, &t)?;
                out.push(';');
            }
            Ok::<_, Error>(Value::from_safe_string(out))
        });
        // `encodeURIComponent`; what the browser refuses in a path (runtime/url.ts `$hv`) is left out
        env.add_filter("uri", |v: Value| {
            let mut out = String::new();
            for b in Some(text(&v)).filter(|t| t != "." && t != "..").iter().flat_map(|t| t.bytes()) {
                match b {
                    b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'!' | b'~' | b'*' | b'\'' | b'(' | b')' => {
                        out.push(b as char)
                    }
                    b => write!(out, "%{b:02X}")?,
                }
            }
            Ok::<_, Error>(out)
        });
        let mut dates = HashMap::new();
        for (path, t) in pages {
            dates.extend(t.dates.clone());
            if let Some(h) = t.helpers.iter().find(|h| !helpers.contains_key(*h)) {
                return Err(format!("{path}: the build has the server run `{h}`: add `.helper(\"{h}\", …)`"));
            }
            env.add_template_owned(path.to_owned(), t.text.clone()).map_err(|e| format!("{path}: {e:#}"))?;
        }
        env.add_filter("date", move |v: Value, style: String| dates.get(&style).and_then(|t| date(&v, t, &zone)));
        env.add_function("helper", move |name: String, args: Rest<Value>| helpers[&name](&args));
        Ok(Pages(env))
    }

    /// The page with its data: each resource by its placeholder's number and name.
    pub fn write(&self, page: &str, url: Value, data: &[(u32, &str, &Bytes)]) -> Result<String, String> {
        let mut r = Vec::with_capacity(data.len());
        let mut all = Vec::with_capacity(data.len() + 2);
        for (id, name, json) in data {
            r.push((name.to_string(), serde_json::from_slice::<Value>(json).map_err(|e| e.to_string())?));
            all.push((format!("json{id}"), Value::from_safe_string(String::from_utf8_lossy(json).into_owned())));
        }
        all.push(("r".into(), Value::from_iter(r)));
        all.push(("url".into(), url));
        self.0.get_template(page).and_then(|t| t.render(Value::from_iter(all))).map_err(|e| format!("{e:#}"))
    }
}
