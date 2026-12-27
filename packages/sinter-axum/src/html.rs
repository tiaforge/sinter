//! `sinter({ embed: { html } })`, experimental: a listed page is a Jinja template (src/server-template.ts), which
//! MiniJinja fills with the page's data. Here is only what that library lacks: dates, checked attributes, and the
//! app's own helpers.
use std::{borrow::Cow, collections::HashMap, fmt::Write, sync::Arc};

use bytes::Bytes;
use jiff::{Timestamp, civil::Date, tz::TimeZone};
use minijinja::{
    AutoEscape, Environment, Error, Output, UndefinedBehavior, Value,
    value::{Rest, ValueKind},
};
use serde::Deserialize;

/// A page's template, as `sinter-embed.json` has it.
#[derive(Debug, Clone, Deserialize)]
pub(crate) struct Template {
    /// the page up to its first content, sent while the data is fetched
    pub head: String,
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
    match v.kind() {
        ValueKind::Undefined | ValueKind::None => "".into(),
        ValueKind::Bool => if v.is_true() { "true" } else { "false" }.into(),
        ValueKind::Number => number(v).map_or_else(|| "NaN".into(), written).into(),
        ValueKind::Seq | ValueKind::Iterable => {
            v.try_iter().map(|l| l.map(|x| text(&x).into_owned()).collect::<Vec<_>>().join(",")).unwrap_or_default().into()
        }
        _ => "[object Object]".into(),
    }
}
/// A value in a text put together, where nothing is a word.
fn part(v: &Value) -> Cow<'_, str> {
    match v.kind() {
        ValueKind::None => "null".into(),
        ValueKind::Undefined => "undefined".into(),
        _ => text(v),
    }
}
/// A number as JavaScript writes it.
fn written(n: f64) -> String {
    if n != 0.0 && !(1e-6..1e21).contains(&n.abs()) {
        format!("{n:e}").replace('e', "e+").replace("+-", "-")
    } else {
        format!("{}", n + 0.0)
    }
}
/// A value as a number; None: `NaN`.
fn number(v: &Value) -> Option<f64> {
    match v.kind() {
        ValueKind::None => Some(0.0),
        ValueKind::Bool => Some(v.is_true() as u8 as f64),
        ValueKind::Number => v.to_string().parse().ok().filter(|n: &f64| !n.is_nan()),
        ValueKind::String => Some(v.as_str()?.trim()).map(|t| if t.is_empty() { Some(0.0) } else { t.parse().ok() })?,
        _ => None,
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
        // where JavaScript differs from Jinja: conditions, texts put together, comparisons, sums
        env.add_filter("on", |v: Value| matches!(v.kind(), ValueKind::Seq | ValueKind::Map | ValueKind::Iterable) || v.is_true());
        env.add_filter("str", |v: Value| part(&v).into_owned());
        env.add_filter("less", |a: Value, b: Value, same: bool| {
            let by = match (a.as_str(), b.as_str()) {
                (Some(a), Some(b)) => Some(a.cmp(b)),
                _ => number(&a).zip(number(&b)).and_then(|(a, b)| a.partial_cmp(&b)),
            };
            by.is_some_and(|by| by.is_lt() || (same && by.is_eq()))
        });
        env.add_filter("calc", |a: Value, op: &str, b: Value| {
            if op == "+" && (a.as_str().is_some() || b.as_str().is_some()) {
                return Value::from(part(&a) + part(&b));
            }
            Value::from(number(&a).zip(number(&b)).map_or(f64::NAN, |(a, b)| match op {
                "+" => a + b,
                "-" => a - b,
                "*" => a * b,
                "/" => a / b,
                _ => a % b,
            }))
        });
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
            let t = text(&v);
            for b in t.bytes().filter(|_| t != "." && t != "..") {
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

    /// The page after its `head`, with its data: each resource by its placeholder's number and name. Without all of it (`None`),
    /// or when a helper fails, the page as any other, whose content the browser writes.
    pub fn write(&self, page: &str, url: Value, data: &[(u32, &str, Option<&Bytes>)]) -> String {
        let make = |all: bool| {
            let mut r = Vec::with_capacity(data.len());
            let mut vars = vec![("all".to_owned(), all.into()), ("url".into(), url.clone())];
            for (id, name, json) in data.iter().filter_map(|(id, name, json)| Some((id, name, (*json)?))) {
                if all {
                    r.push((name.to_string(), serde_json::from_slice::<Value>(json).map_err(|e| e.to_string())?));
                }
                vars.push((format!("json{id}"), Value::from_safe_string(String::from_utf8_lossy(json).into_owned())));
            }
            vars.push(("r".into(), Value::from_iter(r)));
            self.0.get_template(page).and_then(|t| t.render(Value::from_iter(vars))).map_err(|e| format!("{e:#}"))
        };
        let made = if data.iter().all(|d| d.2.is_some()) { make(true) } else { make(false) };
        made.or_else(|e| {
            eprintln!("sinter-axum: {page}: {e}");
            make(false)
        })
        .unwrap_or_default()
    }
}
