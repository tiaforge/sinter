//! `sinter({ embed: { html } })`, experimental: a listed page is a Jinja template (src/server-template.ts), which
//! MiniJinja fills with the page's data. Here is only what that library lacks: dates, checked attributes, and the
//! app's own helpers.
use std::{collections::HashMap, fmt::Write, sync::Arc};

use bytes::Bytes;
use jiff::{Timestamp, civil::Date, tz::TimeZone};
use minijinja::{AutoEscape, Environment, Output, UndefinedBehavior, Value, value::Rest};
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
fn text(v: &Value) -> String {
    match f64::try_from(v.clone()) {
        _ if none(v) => String::new(),
        // a number as JavaScript writes it
        Ok(n) if v.is_number() && n.fract() == 0.0 && n.abs() < 1e15 => (n as i64).to_string(),
        _ => v.to_string(),
    }
}
fn escape(t: &str) -> String {
    let mut out = String::with_capacity(t.len() + 8);
    for c in t.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            c => out.push(c),
        }
    }
    out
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
            out.write_str(&if v.is_safe() { v.to_string() } else { escape(&text(v)) }).map_err(Into::into)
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
            let t = if v.is_safe() { v.to_string() } else { escape(&text(&v)) };
            Value::from_safe_string(if t.is_empty() {
                "<!---->".into()
            } else if more {
                t + "<!--.-->"
            } else {
                t
            })
        });
        env.add_filter("attr", |v: Value, name: String, url: bool| {
            let t = if v.is_true() && v.kind() == minijinja::value::ValueKind::Bool { String::new() } else { text(&v) };
            let no = none(&v) || (v.kind() == minijinja::value::ValueKind::Bool && !v.is_true()) || (url && !allowed(&t));
            Value::from_safe_string(if no { String::new() } else { format!(" {name}=\"{}\"", escape(&t)) })
        });
        env.add_filter("css", |v: Value, name: String| {
            let t = text(&v);
            let no = none(&v) || t.contains([';', '{', '}', '\\']) || t.to_ascii_lowercase().contains("url(");
            Value::from_safe_string(if no { String::new() } else { format!("{name}:{};", escape(&t)) })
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
