//! `html` in `sinter-embed.json` (`sinter({ embed: { html } })`, experimental): a page's template, filled with its data.
//! Its expressions are JavaScript's; what the browser alone knows, and what would throw there, is `Stop::Throw`: that
//! binding is written as the page has it, and the browser draws it.
use std::borrow::Cow;
use std::cell::Cell;
use std::collections::HashMap;
use std::rc::Rc;

use serde_json::Value as Json;

use crate::url::Param;

// ---- the template ------------------------------------------------------------------------------

type Sym = u32;
enum Ex {
    Lit(Json),
    Undef,
    Browser,
    Name(Sym),
    /// what a helper the server ran gave (`compute`), by its placeholder
    Result(u32),
    Member(Box<Ex>, String, bool),
    Index(Box<Ex>, Box<Ex>, bool),
    Chain(Box<Ex>),
    Cond(Box<Ex>, Box<Ex>, Box<Ex>),
    And(Box<Ex>, Box<Ex>),
    Or(Box<Ex>, Box<Ex>),
    Nullish(Box<Ex>, Box<Ex>),
    Bin(Op, Box<Ex>, Box<Ex>),
    Not(Box<Ex>),
    Neg(Box<Ex>),
    Seq(Vec<Ex>),
    Text(Vec<Ex>),
    List(Vec<Ex>),
    Object(Vec<(String, Ex)>),
    Spread(Box<Ex>),
    Let(Sym, Box<Ex>, Box<Ex>),
    Fn(Vec<Sym>, Box<Ex>),
    Helper(usize),
    Method(Method, Box<Ex>, Vec<Ex>, bool),
    Call(Box<Ex>, Vec<Ex>),
    Std(Std, Vec<Ex>),
}
#[derive(Clone, Copy, PartialEq)]
enum Op {
    Same,
    NotSame,
    Eq,
    NotEq,
    Lt,
    Le,
    Gt,
    Ge,
    Add,
    Sub,
    Mul,
    Div,
    Rem,
}
#[derive(Clone, Copy, PartialEq)]
enum Method {
    Map,
    Filter,
    Find,
    FindIndex,
    Some,
    Every,
    Includes,
    Join,
    Slice,
    Concat,
    At,
    FlatMap,
    IndexOf,
    Trim,
    Lower,
    Upper,
    StartsWith,
    EndsWith,
    Split,
    PadStart,
}
#[derive(Clone, Copy)]
enum Std {
    IsArray,
    Keys,
    Values,
    Entries,
    Max,
    Min,
    Round,
    Floor,
    Ceil,
    Abs,
    PathValue,
    Query,
    Key,
    String,
    Number,
    Boolean,
    Encode,
    Set,
    Date,
    Time,
    Format,
    Range,
}

enum Node {
    Html(String),
    Text(Ex, String),
    Attr(String, Ex, bool, Option<String>),
    Class(String, Vec<(Option<String>, Ex)>),
    Style(String, Vec<(String, Ex)>),
    If(Ex, Vec<Node>, Vec<Node>),
    For(Ex, Sym, Option<Sym>, Vec<Node>),
    Choice(Ex, Vec<(Sym, Vec<Node>)>),
    State(Sym, Ex, Vec<Node>),
    Slot(u32),
    /// nodes of `parts`
    Part(usize),
    /// a component's content, over its props
    Component(Ex, Vec<Node>),
}

/// A resource its expressions read (`$r.<name>`).
struct Resource {
    name: String,
    /// the path to its value in the API's answer
    select: Option<String>,
    /// a list: `[]` when the path holds nothing
    list: bool,
}

impl std::fmt::Debug for Template {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Template")
    }
}

/// A page's template (`html` in `sinter-embed.json`).
pub(crate) struct Template {
    names: Names,
    resources: Vec<Resource>,
    dates: HashMap<String, Vec<String>>,
    /// dates with a time: the months' patterns and weekdays, and the hours'
    times: HashMap<String, (Vec<String>, Vec<String>)>,
    numbers: HashMap<String, Format>,
    parts: Vec<Vec<Node>>,
    helpers: Vec<Ex>,
    body: Vec<Node>,
}
/// How numbers are written in one format of the page's language (`server-formats.ts` `NumberTable`).
struct Format {
    around: [[String; 2]; 2],
    point: String,
    group: String,
    /// digits: of the last group, of the others, and before the first group sign
    last: usize,
    rest: usize,
    first: usize,
    min: usize,
    max: usize,
    shift: i32,
}
/// The names of an expression's variables and of the parts, as numbers; `results`: the placeholders of helpers it reads.
#[derive(Default)]
struct Names(Vec<String>, Vec<String>, Vec<u32>);
impl Names {
    fn part(&mut self, n: &str) -> Result<usize, Bad> {
        self.1.iter().position(|x| x == n).ok_or_else(|| format!("there is no part `{n}`"))
    }
    fn of(&mut self, n: &str) -> Sym {
        let i = self.0.iter().position(|x| x == n).unwrap_or_else(|| {
            self.0.push(n.to_owned());
            self.0.len() - 1
        });
        i as Sym
    }
}

type Bad = String;
fn text(v: &Json) -> Result<&str, Bad> {
    v.as_str().ok_or_else(|| format!("not a text: {v}"))
}
fn list(v: &Json) -> Result<&[Json], Bad> {
    v.as_array().map(Vec::as_slice).ok_or_else(|| format!("not a list: {v}"))
}

fn at(a: &[Json], i: usize) -> Result<&Json, Bad> {
    a.get(i).ok_or_else(|| "it is cut short".into())
}

fn ex(v: &Json, n: &mut Names) -> Result<Ex, Bad> {
    let a = list(v)?;
    let mut b = |i: usize| -> Result<Box<Ex>, Bad> { Ok(Box::new(ex(a.get(i).ok_or("an expression is cut short")?, n)?)) };
    Ok(match text(at(a, 0)?)? {
        "#" => Ex::Lit(at(a, 1)?.clone()),
        "#u" => Ex::Undef,
        "browser" => Ex::Browser,
        "$" => Ex::Name(n.of(text(at(a, 1)?)?)),
        k @ ("." | "?.") => Ex::Member(b(1)?, text(at(a, 2)?)?.into(), k == "?."),
        k @ ("[" | "?[") => Ex::Index(b(1)?, b(2)?, k == "?["),
        "result" => {
            let id = at(a, 1)?.as_u64().ok_or("a placeholder's number")? as u32;
            n.2.push(id);
            Ex::Result(id)
        }
        "~" => Ex::Chain(b(1)?),
        "?" => Ex::Cond(b(1)?, b(2)?, b(3)?),
        "&&" => Ex::And(b(1)?, b(2)?),
        "||" => Ex::Or(b(1)?, b(2)?),
        "??" => Ex::Nullish(b(1)?, b(2)?),
        "!" => Ex::Not(b(1)?),
        "neg" => Ex::Neg(b(1)?),
        "..." => Ex::Spread(b(1)?),
        "," => Ex::Seq(all(a.get(1..).unwrap_or_default(), n)?),
        "`" => Ex::Text(all(a.get(1..).unwrap_or_default(), n)?),
        "[]" => Ex::List(all(a.get(1..).unwrap_or_default(), n)?),
        "{}" => Ex::Object(
            a.get(1..).unwrap_or_default().chunks(2).map(|c| Ok((text(&c[0])?.into(), ex(&c[1], n)?))).collect::<Result<_, Bad>>()?,
        ),
        "let" => {
            let s = n.of(text(at(a, 1)?)?);
            Ex::Let(s, Box::new(ex(at(a, 2)?, n)?), Box::new(ex(at(a, 3)?, n)?))
        }
        "=>" => {
            let ps = list(at(a, 1)?)?.iter().map(|p| Ok(n.of(text(p)?))).collect::<Result<_, Bad>>()?;
            Ex::Fn(ps, Box::new(ex(at(a, 2)?, n)?))
        }
        "h" => Ex::Helper(at(a, 1)?.as_u64().ok_or("a helper's number")? as usize),
        "call" => {
            let f = b(1)?;
            Ex::Call(f, all(a.get(2..).unwrap_or_default(), n)?)
        }
        k @ ("()" | "?()") => {
            let on = b(2)?;
            Ex::Method(method(text(at(a, 1)?)?)?, on, all(a.get(3..).unwrap_or_default(), n)?, k == "?()")
        }
        "f" => Ex::Std(std_of(text(at(a, 1)?)?)?, all(a.get(2..).unwrap_or_default(), n)?),
        o => Ex::Bin(
            match o {
                "===" => Op::Same,
                "!==" => Op::NotSame,
                "==" => Op::Eq,
                "!=" => Op::NotEq,
                "<" => Op::Lt,
                "<=" => Op::Le,
                ">" => Op::Gt,
                ">=" => Op::Ge,
                "+" => Op::Add,
                "-" => Op::Sub,
                "*" => Op::Mul,
                "/" => Op::Div,
                "%" => Op::Rem,
                _ => return Err(format!("`{o}` is not known: the build is newer than this server")),
            },
            b(1)?,
            b(2)?,
        ),
    })
}
fn all(v: &[Json], n: &mut Names) -> Result<Vec<Ex>, Bad> {
    v.iter().map(|x| ex(x, n)).collect()
}
fn method(s: &str) -> Result<Method, Bad> {
    use Method::*;
    Ok(match s {
        "map" => Map,
        "filter" => Filter,
        "find" => Find,
        "findIndex" => FindIndex,
        "some" => Some,
        "every" => Every,
        "includes" => Includes,
        "join" => Join,
        "slice" => Slice,
        "concat" => Concat,
        "at" => At,
        "flatMap" => FlatMap,
        "indexOf" => IndexOf,
        "trim" => Trim,
        "toLowerCase" => Lower,
        "toUpperCase" => Upper,
        "startsWith" => StartsWith,
        "endsWith" => EndsWith,
        "split" => Split,
        "padStart" => PadStart,
        _ => return Err(format!("`.{s}()` is not known")),
    })
}
fn std_of(s: &str) -> Result<Std, Bad> {
    use Std::*;
    Ok(match s {
        "Array.isArray" => IsArray,
        "Object.keys" => Keys,
        "Object.values" => Values,
        "Object.entries" => Entries,
        "Math.max" => Max,
        "Math.min" => Min,
        "Math.round" => Round,
        "Math.floor" => Floor,
        "Math.ceil" => Ceil,
        "Math.abs" => Abs,
        "$hv" => PathValue,
        "$hq" => Query,
        "$k" => Key,
        "String" => String,
        "Number" => Number,
        "Boolean" => Boolean,
        "encodeURIComponent" => Encode,
        "Set" => Set,
        "date" => Date,
        "time" => Time,
        "number" => Format,
        "range" => Range,
        _ => return Err(format!("`{s}()` is not known")),
    })
}
fn nodes(v: &Json, n: &mut Names) -> Result<Vec<Node>, Bad> {
    list(v)?
        .iter()
        .map(|x| {
            if let Some(t) = x.as_str() {
                return Ok(Node::Html(t.into()));
            }
            let a = list(x)?;
            Ok(match text(at(a, 0)?)? {
                "t" => Node::Text(ex(at(a, 1)?, n)?, text(at(a, 2)?)?.into()),
                "a" => Node::Attr(text(at(a, 1)?)?.into(), ex(at(a, 2)?, n)?, at(a, 3)? == 1, at(a, 4)?.as_str().map(str::to_owned)),
                "c" => Node::Class(
                    text(at(a, 1)?)?.into(),
                    list(at(a, 2)?)?.iter().map(|c| Ok((c[0].as_str().map(str::to_owned), ex(&c[1], n)?))).collect::<Result<_, Bad>>()?,
                ),
                "s" => Node::Style(
                    text(at(a, 1)?)?.into(),
                    list(at(a, 2)?)?.iter().map(|c| Ok((text(&c[0])?.into(), ex(&c[1], n)?))).collect::<Result<_, Bad>>()?,
                ),
                "if" => Node::If(ex(at(a, 1)?, n)?, nodes(at(a, 2)?, n)?, nodes(at(a, 3)?, n)?),
                "for" => Node::For(ex(at(a, 1)?, n)?, n.of(text(at(a, 2)?)?), at(a, 3)?.as_str().map(|i| n.of(i)), nodes(at(a, 4)?, n)?),
                "ch" => Node::Choice(
                    ex(at(a, 1)?, n)?,
                    list(at(a, 2)?)?.iter().map(|c| Ok((n.of(text(&c[0])?), nodes(&c[1], n)?))).collect::<Result<_, Bad>>()?,
                ),
                "state" => Node::State(n.of(text(at(a, 1)?)?), ex(at(a, 2)?, n)?, nodes(at(a, 3)?, n)?),
                "json" => Node::Slot(at(a, 1)?.as_u64().ok_or("a placeholder's number")? as u32),
                "part" => Node::Part(n.part(text(at(a, 1)?)?)?),
                "cmp" => Node::Component(ex(at(a, 1)?, n)?, nodes(at(a, 2)?, n)?),
                o => return Err(format!("`{o}` is not known: the build is newer than this server")),
            })
        })
        .collect()
}

fn texts(v: &Json) -> Result<Vec<String>, Bad> {
    list(v)?.iter().map(|x| Ok(text(x)?.to_owned())).collect()
}
/// An object's members, read by `f`.
fn table<T>(v: &Json, f: impl Fn(&Json) -> Result<T, Bad>) -> Result<HashMap<String, T>, Bad> {
    v.as_object().into_iter().flatten().map(|(k, x)| Ok((k.clone(), f(x)?))).collect()
}
fn format_of(v: &Json) -> Result<Format, Bad> {
    let a = list(v)?;
    let t = |i: usize| Ok::<_, Bad>(text(at(a, i)?)?.to_owned());
    let n = |i: usize| at(a, i)?.as_u64().ok_or_else(|| Bad::from("a number format's digits"));
    let f = Format {
        around: [[t(0)?, t(1)?], [t(2)?, t(3)?]],
        point: t(4)?,
        group: t(5)?,
        last: n(6)? as usize,
        rest: n(7)? as usize,
        first: n(8)? as usize,
        min: n(9)? as usize,
        max: n(10)? as usize,
        shift: n(11)? as i32,
    };
    if f.last == 0 || f.rest == 0 || f.max > 100 { Err("a number format's digits".into()) } else { Ok(f) }
}

impl Template {
    /// The placeholders of helpers the server runs whose results the page's content reads.
    pub fn results(&self) -> &[u32] {
        &self.names.2
    }
    /// Reads a page's template; an error when it was written for a newer server.
    pub fn read(p: &Json) -> Result<Self, String> {
        let mut names = Names::default();
        for x in ["$r", "$meta", "$url", "$pp"] {
            names.of(x);
        }
        Ok(Template {
            resources: p["resources"]
                .as_object()
                .into_iter()
                .flatten()
                .map(|(k, r)| Resource { name: k.clone(), select: r["select"].as_str().map(str::to_owned), list: r["list"] == true })
                .collect(),
            dates: table(&p["dates"], texts)?,
            times: table(&p["times"], |t| Ok((texts(&t["days"])?, texts(&t["hours"])?)))?,
            numbers: table(&p["numbers"], format_of)?,
            parts: match p["parts"].as_object() {
                Some(o) => {
                    names.1 = o.keys().cloned().collect();
                    o.values().map(|x| nodes(x, &mut names)).collect::<Result<_, Bad>>()?
                }
                None => Vec::new(),
            },
            helpers: all(list(&p["helpers"])?, &mut names)?,
            body: nodes(&p["body"], &mut names)?,
            names,
        })
    }
}

// ---- values ------------------------------------------------------------------------------------

#[derive(Clone)]
enum V<'a> {
    Undef,
    Null,
    Bool(bool),
    Num(f64),
    Str(Cow<'a, str>),
    Json(&'a Json),
    List(Rc<Vec<V<'a>>>),
    Object(Rc<Vec<(&'a str, V<'a>)>>),
}
enum Stop {
    Throw,
    Short,
}
type R<T> = Result<T, Stop>;

fn from(j: &Json) -> V<'_> {
    match j {
        Json::Null => V::Null,
        Json::Bool(b) => V::Bool(*b),
        Json::Number(n) => V::Num(n.as_f64().unwrap_or(f64::NAN)),
        Json::String(s) => V::Str(Cow::Borrowed(s)),
        _ => V::Json(j),
    }
}
impl<'a> V<'a> {
    fn truthy(&self) -> bool {
        match self {
            V::Undef | V::Null => false,
            V::Bool(b) => *b,
            V::Num(n) => *n != 0.0 && !n.is_nan(),
            V::Str(s) => !s.is_empty(),
            _ => true,
        }
    }
    fn nullish(&self) -> bool {
        matches!(self, V::Undef | V::Null)
    }
    fn text(&self) -> Cow<'a, str> {
        match self {
            V::Undef => "undefined".into(),
            V::Null => "null".into(),
            V::Bool(b) => {
                if *b {
                    "true".into()
                } else {
                    "false".into()
                }
            }
            V::Num(n) => number(*n).into(),
            V::Str(s) => s.clone(),
            v => match v.items() {
                Some(all) => join(&all, ",").into(),
                None => "[object Object]".into(),
            },
        }
    }
    fn num(&self) -> f64 {
        match self {
            V::Undef => f64::NAN,
            V::Null => 0.0,
            V::Bool(b) => *b as u8 as f64,
            V::Num(n) => *n,
            V::Str(s) => {
                let t = s.trim();
                if t.is_empty() {
                    0.0
                } else if t.bytes().all(|b| b.is_ascii_digit() || b"+-.eE".contains(&b)) {
                    t.parse().unwrap_or(f64::NAN)
                } else {
                    f64::NAN
                }
            }
            _ => f64::NAN,
        }
    }
    fn items(&self) -> Option<Cow<'_, [V<'a>]>> {
        match self {
            V::List(l) => Some(Cow::Borrowed(l)),
            V::Json(Json::Array(a)) => Some(Cow::Owned(a.iter().map(from).collect())),
            _ => None,
        }
    }
    fn get(&self, key: &str) -> R<V<'a>> {
        Ok(match self {
            V::Undef | V::Null => return Err(Stop::Throw),
            V::Json(Json::Object(o)) => match o.get(key) {
                Some(v) => from(v),
                None => V::Undef,
            },
            V::Object(o) => match o.iter().find(|(k, _)| *k == key) {
                Some((_, v)) => v.clone(),
                None => V::Undef,
            },
            V::Json(Json::Array(a)) => {
                if key == "length" {
                    V::Num(a.len() as f64)
                } else {
                    key.parse::<usize>().ok().and_then(|i| a.get(i)).map_or(V::Undef, from)
                }
            }
            V::List(a) => {
                if key == "length" || key == "size" {
                    V::Num(a.len() as f64)
                } else {
                    key.parse::<usize>().ok().and_then(|i| a.get(i).cloned()).unwrap_or(V::Undef)
                }
            }
            V::Str(s) if key == "length" => V::Num(s.encode_utf16().count() as f64),
            _ => V::Undef,
        })
    }
}
fn number(n: f64) -> String {
    if n.fract() == 0.0 && n.abs() < 1e15 { format!("{}", n as i64) } else { ryu_js::Buffer::new().format(n).to_owned() }
}
fn join(all: &[V], by: &str) -> String {
    all.iter().map(|v| if v.nullish() { "".into() } else { v.text() }).collect::<Vec<_>>().join(by)
}
fn same(a: &V, b: &V) -> bool {
    match (a, b) {
        (V::Undef, V::Undef) | (V::Null, V::Null) => true,
        (V::Bool(a), V::Bool(b)) => a == b,
        (V::Num(a), V::Num(b)) => a == b,
        (V::Str(a), V::Str(b)) => a == b,
        (V::Json(a), V::Json(b)) => std::ptr::eq(*a, *b),
        (V::List(a), V::List(b)) => Rc::ptr_eq(a, b),
        (V::Object(a), V::Object(b)) => Rc::ptr_eq(a, b),
        _ => false,
    }
}
fn equal(a: &V, b: &V) -> bool {
    if a.nullish() || b.nullish() {
        return a.nullish() && b.nullish();
    }
    match (a, b) {
        (V::Str(_), V::Str(_)) => same(a, b),
        (V::Num(_) | V::Bool(_) | V::Str(_), V::Num(_) | V::Bool(_) | V::Str(_)) => a.num() == b.num(),
        _ => same(a, b),
    }
}

// ---- expressions -------------------------------------------------------------------------------

struct Scope<'s, 'a> {
    name: Sym,
    value: V<'a>,
    up: Option<&'s Scope<'s, 'a>>,
}
struct Run<'a> {
    page: &'a Template,
    zone: &'a jiff::tz::TimeZone,
    slot: &'a dyn Fn(u32) -> Option<&'a [u8]>,
    results: &'a HashMap<u32, Json>,
    /// the parts being written, one inside the other
    depth: Cell<usize>,
}
/// Deeper content is the browser's (a document inside itself a hundred times is nobody's).
const DEEP: usize = 100;

impl<'a> Run<'a> {
    fn eval(&self, e: &'a Ex, s: &Scope<'_, 'a>) -> R<V<'a>> {
        Ok(match e {
            Ex::Lit(j) => from(j),
            Ex::Undef => V::Undef,
            Ex::Browser | Ex::Spread(_) | Ex::Fn(..) | Ex::Helper(_) => return Err(Stop::Throw),
            Ex::Name(n) => {
                let mut at = Some(s);
                while let Some(x) = at {
                    if x.name == *n {
                        return Ok(x.value.clone());
                    }
                    at = x.up;
                }
                return Err(Stop::Throw);
            }
            Ex::Result(id) => from(self.results.get(id).and_then(|r| r.get("v")).ok_or(Stop::Throw)?),
            Ex::Member(o, k, optional) => {
                // a resource the server has no data for, or what only the browser knows of one
                let closed = matches!(**o, Ex::Name(0 | 1)) || matches!(&**o, Ex::Member(i, ..) if matches!(**i, Ex::Name(1)));
                let v = self.eval(o, s)?;
                if *optional && v.nullish() {
                    return Err(Stop::Short);
                }
                let got = v.get(k)?;
                if closed && matches!(got, V::Undef) {
                    return Err(Stop::Throw);
                }
                got
            }
            Ex::Index(o, k, optional) => {
                let v = self.eval(o, s)?;
                if *optional && v.nullish() {
                    return Err(Stop::Short);
                }
                let k = self.eval(k, s)?.text();
                if matches!(&*k, "constructor" | "__proto__" | "prototype") {
                    return Err(Stop::Throw);
                }
                v.get(&k)?
            }
            Ex::Chain(e) => match self.eval(e, s) {
                Err(Stop::Short) => V::Undef,
                r => return r,
            },
            Ex::Cond(a, b, c) => return if self.eval(a, s)?.truthy() { self.eval(b, s) } else { self.eval(c, s) },
            Ex::And(a, b) => {
                let v = self.eval(a, s)?;
                if v.truthy() {
                    return self.eval(b, s);
                }
                v
            }
            Ex::Or(a, b) => {
                let v = self.eval(a, s)?;
                if !v.truthy() {
                    return self.eval(b, s);
                }
                v
            }
            Ex::Nullish(a, b) => {
                let v = self.eval(a, s)?;
                if v.nullish() {
                    return self.eval(b, s);
                }
                v
            }
            Ex::Not(a) => V::Bool(!self.eval(a, s)?.truthy()),
            Ex::Neg(a) => V::Num(-self.eval(a, s)?.num()),
            Ex::Seq(all) => {
                let mut v = V::Undef;
                for x in all {
                    v = self.eval(x, s)?;
                }
                v
            }
            Ex::Text(all) => {
                let mut t = String::new();
                for x in all {
                    t.push_str(&self.eval(x, s)?.text());
                }
                V::Str(t.into())
            }
            Ex::List(all) => V::List(Rc::new(self.args(all, s)?)),
            Ex::Object(all) => V::Object(Rc::new(all.iter().map(|(k, x)| Ok((k.as_str(), self.eval(x, s)?))).collect::<R<_>>()?)),
            Ex::Let(n, v, then) => {
                let value = self.eval(v, s)?;
                return self.eval(then, &Scope { name: *n, value, up: Some(s) });
            }
            Ex::Bin(op, a, b) => {
                let (a, b) = (self.eval(a, s)?, self.eval(b, s)?);
                bin(*op, a, b)
            }
            Ex::Call(f, args) => {
                let args = self.args(args, s)?;
                return self.apply(f, s, args);
            }
            Ex::Method(m, on, args, optional) => {
                let v = self.eval(on, s)?;
                if v.nullish() {
                    return Err(if *optional { Stop::Short } else { Stop::Throw });
                }
                return self.method(*m, v, args, s);
            }
            Ex::Std(f, args) => return self.standard(*f, args, s),
        })
    }
    fn args(&self, all: &'a [Ex], s: &Scope<'_, 'a>) -> R<Vec<V<'a>>> {
        let mut out = Vec::with_capacity(all.len());
        for x in all {
            match x {
                Ex::Spread(x) => out.extend(self.eval(x, s)?.items().ok_or(Stop::Throw)?.into_owned()),
                x => out.push(self.eval(x, s)?),
            }
        }
        Ok(out)
    }
    /// Calls a function written in the template, or one of its helpers (which see their arguments alone).
    fn apply(&self, f: &'a Ex, s: &Scope<'_, 'a>, args: Vec<V<'a>>) -> R<V<'a>> {
        match f {
            Ex::Helper(i) => self.apply(&self.page.helpers[*i], s, args),
            Ex::Fn(ps, body) => self.bind(ps, body, s, args.into_iter()),
            Ex::Std(Std::Boolean, _) => Ok(V::Bool(args.first().is_some_and(V::truthy))),
            _ => Err(Stop::Throw),
        }
    }
    fn bind(&self, ps: &[Sym], body: &'a Ex, s: &Scope<'_, 'a>, mut args: std::vec::IntoIter<V<'a>>) -> R<V<'a>> {
        match ps.split_first() {
            Some((p, rest)) => {
                let value = args.next().unwrap_or(V::Undef);
                self.bind(rest, body, &Scope { name: *p, value, up: Some(s) }, args)
            }
            // an optional chain ends in the function it is written in
            None => self.eval(body, s),
        }
    }
    fn method(&self, m: Method, v: V<'a>, args: &'a [Ex], s: &Scope<'_, 'a>) -> R<V<'a>> {
        use Method::*;
        if let V::Json(Json::Array(_)) | V::List(_) = &v {
            if let Map | Filter | Find | FindIndex | Some | Every | FlatMap = m {
                let f = args.first().ok_or(Stop::Throw)?;
                let mut out = Vec::new();
                let len = match &v {
                    V::Json(Json::Array(a)) => a.len(),
                    V::List(a) => a.len(),
                    _ => 0,
                };
                for i in 0..len {
                    let x = match &v {
                        V::Json(Json::Array(a)) => from(&a[i]),
                        V::List(a) => a[i].clone(),
                        _ => V::Undef,
                    };
                    let r = self.apply(f, s, vec![x.clone(), V::Num(i as f64)])?;
                    match m {
                        Map => out.push(r),
                        FlatMap => match r.items() {
                            Option::Some(l) => out.extend(l.into_owned()),
                            None => out.push(r.clone()),
                        },
                        Filter => {
                            if r.truthy() {
                                out.push(x.clone())
                            }
                        }
                        Find => {
                            if r.truthy() {
                                return Ok(x.clone());
                            }
                        }
                        FindIndex => {
                            if r.truthy() {
                                return Ok(V::Num(i as f64));
                            }
                        }
                        Some => {
                            if r.truthy() {
                                return Ok(V::Bool(true));
                            }
                        }
                        _ => {
                            if !r.truthy() {
                                return Ok(V::Bool(false));
                            }
                        }
                    }
                }
                return Ok(match m {
                    Find => V::Undef,
                    FindIndex => V::Num(-1.0),
                    Some => V::Bool(false),
                    Every => V::Bool(true),
                    _ => V::List(Rc::new(out)),
                });
            }
            let all = v.items().unwrap();
            let args = self.args(args, s)?;
            let a = |i: usize| args.get(i).cloned().unwrap_or(V::Undef);
            return Ok(match m {
                Includes => V::Bool(all.iter().any(|x| same(x, &a(0)))),
                IndexOf => V::Num(all.iter().position(|x| same(x, &a(0))).map_or(-1.0, |i| i as f64)),
                Join => V::Str(join(&all, if args.is_empty() { ",".into() } else { a(0).text() }.as_ref()).into()),
                Slice => {
                    let (from, to) = range(all.len(), &a(0), &a(1));
                    V::List(Rc::new(all[from..to].to_vec()))
                }
                At => {
                    let i = a(0).num() as i64;
                    let i = if i < 0 { i + all.len() as i64 } else { i };
                    usize::try_from(i).ok().and_then(|i| all.get(i).cloned()).unwrap_or(V::Undef)
                }
                Concat => {
                    let mut out = all.to_vec();
                    for x in &args {
                        match x.items() {
                            Option::Some(l) => out.extend(l.into_owned()),
                            None => out.push(x.clone()),
                        }
                    }
                    V::List(Rc::new(out))
                }
                _ => return Err(Stop::Throw),
            });
        }
        let args = self.args(args, s)?;
        let a = |i: usize| args.get(i).cloned().unwrap_or(V::Undef);
        let V::Str(t) = &v else { return Err(Stop::Throw) };
        Ok(match m {
            Trim => V::Str(t.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}').to_owned().into()),
            Lower => V::Str(t.to_lowercase().into()),
            Upper => V::Str(t.to_uppercase().into()),
            Includes => V::Bool(t.contains(&*a(0).text())),
            StartsWith => V::Bool(t.starts_with(&*a(0).text())),
            EndsWith => V::Bool(t.ends_with(&*a(0).text())),
            IndexOf => V::Num(t.find(&*a(0).text()).map_or(-1.0, |i| t[..i].encode_utf16().count() as f64)),
            Concat => {
                let mut o = t.to_string();
                for x in &args {
                    o.push_str(&x.text());
                }
                V::Str(o.into())
            }
            Split => {
                let by = a(0).text();
                if by.is_empty() {
                    return Err(Stop::Throw);
                }
                V::List(Rc::new(t.split(&*by).map(|p| V::Str(p.to_owned().into())).collect()))
            }
            // positions count UTF-16 units, as in JavaScript
            Slice => {
                let u: Vec<u16> = t.encode_utf16().collect();
                let (from, to) = range(u.len(), &a(0), &a(1));
                V::Str(String::from_utf16_lossy(&u[from..to]).into())
            }
            PadStart => {
                let n = a(0).num() as usize;
                if n > 1000 {
                    return Err(Stop::Throw);
                }
                let (n, len) = (n, t.encode_utf16().count());
                let by = if args.len() > 1 { a(1).text() } else { " ".into() };
                V::Str((by.chars().cycle().take(n.saturating_sub(len)).collect::<String>() + t).into())
            }
            _ => return Err(Stop::Throw),
        })
    }
    fn standard(&self, f: Std, args: &'a [Ex], s: &Scope<'_, 'a>) -> R<V<'a>> {
        let args = self.args(args, s)?;
        let a = |i: usize| args.get(i).cloned().unwrap_or(V::Undef);
        let entries = || -> R<Vec<(V<'a>, V<'a>)>> {
            Ok(match a(0) {
                V::Json(Json::Object(o)) => o.iter().map(|(k, v)| (V::Str(k.as_str().into()), from(v))).collect(),
                V::Object(o) => o.iter().map(|(k, v)| (V::Str((*k).into()), v.clone())).collect(),
                _ => return Err(Stop::Throw),
            })
        };
        Ok(match f {
            Std::IsArray => V::Bool(a(0).items().is_some()),
            Std::Keys => V::List(Rc::new(entries()?.into_iter().map(|x| x.0).collect())),
            Std::Values => V::List(Rc::new(entries()?.into_iter().map(|x| x.1).collect())),
            Std::Entries => V::List(Rc::new(entries()?.into_iter().map(|(k, v)| V::List(Rc::new(vec![k, v]))).collect())),
            Std::Max => {
                V::Num(args.iter().map(V::num).fold(f64::NEG_INFINITY, |m, x| if m.is_nan() || x.is_nan() { f64::NAN } else { m.max(x) }))
            }
            Std::Min => {
                V::Num(args.iter().map(V::num).fold(f64::INFINITY, |m, x| if m.is_nan() || x.is_nan() { f64::NAN } else { m.min(x) }))
            }
            Std::Round => V::Num((a(0).num() + 0.5).floor()),
            Std::Floor => V::Num(a(0).num().floor()),
            Std::Ceil => V::Num(a(0).num().ceil()),
            Std::Abs => V::Num(a(0).num().abs()),
            Std::Number => V::Num(a(0).num()),
            Std::String => V::Str(a(0).text()),
            Std::Boolean => V::Bool(a(0).truthy()),
            Std::Key => {
                let k = a(0);
                if matches!(&*k.text(), "constructor" | "__proto__" | "prototype") {
                    return Err(Stop::Throw);
                }
                k
            }
            Std::Encode => V::Str(encode(&a(0).text()).into()),
            Std::PathValue => {
                let t = a(0);
                if t.items().is_some() || (!a(1).truthy() && matches!(&*t.text(), "." | "..")) {
                    return Err(Stop::Throw);
                }
                V::Str(if t.nullish() { String::new() } else { encode(&t.text()) }.into())
            }
            Std::Query => {
                let mut o: Vec<String> = Vec::new();
                for p in a(0).items().ok_or(Stop::Throw)?.iter() {
                    match p.items() {
                        Some(kv) => {
                            let vs = kv[1].items().map_or_else(|| vec![kv[1].clone()], Cow::into_owned);
                            o.extend(vs.iter().filter(|v| !v.nullish()).map(|v| format!("{}={}", kv[0].text(), encode(&v.text()))));
                        }
                        None => o.push(p.text().into_owned()),
                    }
                }
                V::Str(if o.is_empty() { String::new() } else { format!("?{}", o.join("&")) }.into())
            }
            Std::Set => {
                let mut out: Vec<V> = Vec::new();
                for x in a(0).items().ok_or(Stop::Throw)?.iter() {
                    if !out.iter().any(|y| same(x, y)) {
                        out.push(x.clone());
                    }
                }
                V::List(Rc::new(out))
            }
            Std::Time => V::Str(self.time(&a(0), &a(1).text()).ok_or(Stop::Throw)?.into()),
            Std::Format => {
                let v = a(0);
                if matches!(v, V::Json(_) | V::List(_) | V::Object(_)) {
                    return Err(Stop::Throw);
                }
                let n = v.num();
                if v.nullish() || n.is_nan() || matches!(&v, V::Str(t) if t.is_empty()) {
                    return Ok(V::Str("".into()));
                }
                let f = self.page.numbers.get(&*a(1).text()).ok_or(Stop::Throw)?;
                V::Str(grouped(f, n).ok_or(Stop::Throw)?.into())
            }
            // the empty list `Array.from({ length })` makes
            Std::Range => {
                let n = a(0).num();
                if n > 10_000.0 {
                    return Err(Stop::Throw);
                }
                V::List(Rc::new(vec![V::Undef; if n > 0.0 { n as usize } else { 0 }]))
            }
            Std::Date => V::Str(self.date(&a(0), &a(1).text()).ok_or(Stop::Throw)?.into()),
        })
    }
    /// A date in one of the build's tables (the browser's `$dates`): the day in the site's time zone.
    fn date(&self, v: &V, style: &str) -> Option<String> {
        let V::Str(t) = v else { return v.nullish().then(String::new) };
        if t.is_empty() {
            return Some(String::new());
        }
        let day: jiff::civil::Date =
            if t.len() == 10 { t.parse().ok()? } else { t.parse::<jiff::Timestamp>().ok()?.to_zoned(self.zone.clone()).date() };
        days(self.page.dates.get(style)?, day, "")
    }
    /// A date with a time, or a time: both in the site's time zone, a calendar date (midnight UTC in JavaScript) included.
    fn time(&self, v: &V, style: &str) -> Option<String> {
        let V::Str(t) = v else { return v.nullish().then(String::new) };
        if t.is_empty() {
            return Some(String::new());
        }
        let at = if t.len() == 10 {
            t.parse::<jiff::civil::Date>().ok()?.to_zoned(jiff::tz::TimeZone::UTC).ok()?.timestamp()
        } else {
            t.parse::<jiff::Timestamp>().ok()?
        };
        let at = at.to_zoned(self.zone.clone());
        let (table, hours) = self.page.times.get(style)?;
        let mut time = String::new();
        for c in hours.get(at.hour() as usize)?.chars() {
            match c {
                '\u{1}' => time += &format!("{:02}", at.minute()),
                '\u{2}' => time += &format!("{:02}", at.second()),
                c => time.push(c),
            }
        }
        days(table, at.date(), &time)
    }
}
/// A day by its month's pattern; None for a year the build did not check.
fn days(table: &[String], day: jiff::civil::Date, time: &str) -> Option<String> {
    let mut out = String::new();
    for c in table.get(day.month() as usize - 1).filter(|_| day.year() >= 1600)?.chars() {
        match c {
            '\u{1}' => out += &day.day().to_string(),
            '\u{2}' => out += &format!("{:02}", day.day()),
            '\u{3}' => out += &day.year().to_string(),
            '\u{4}' => out += &format!("{:02}", day.year() % 100),
            '\u{5}' => out += table.get(12 + day.weekday().to_sunday_zero_offset() as usize)?,
            '\u{6}' => out += time,
            c => out.push(c),
        }
    }
    Some(out)
}
/// A number in one of the build's formats, as `Intl` writes it (`written` in `server-formats.ts`): its shortest digits,
/// rounded half away from zero.
fn grouped(f: &Format, n: f64) -> Option<String> {
    let mut buffer = ryu_js::Buffer::new();
    let text = if n.is_finite() { buffer.format_finite(n.abs()) } else { return None };
    let (digits, e) = text.split_once('e').unwrap_or((text, "0"));
    let (int, dec) = digits.split_once('.').unwrap_or((digits, ""));
    let mut digits: Vec<u8> = int.bytes().chain(dec.bytes()).collect();
    let mut at = int.len() as i32 + e.parse::<i32>().ok()? + f.shift;
    if at < 0 {
        digits.splice(0..0, std::iter::repeat_n(b'0', -at as usize));
        at = 0;
    }
    let mut at = at as usize;
    let len = at + f.max;
    if digits.len() <= len {
        digits.resize(len + 1, b'0');
    }
    let up = digits[len] >= b'5';
    digits.truncate(len);
    if up {
        match digits.iter().rposition(|d| *d != b'9') {
            Some(i) => {
                digits[i] += 1;
                digits[i + 1..].fill(b'0');
            }
            None => {
                digits.fill(b'0');
                digits.insert(0, b'1');
                at += 1;
            }
        }
    }
    let digits = String::from_utf8(digits).ok()?;
    let (int, dec) = digits.split_at(at);
    let int = match int.trim_start_matches('0') {
        "" => "0",
        t => t,
    };
    let mut dec = dec;
    while dec.len() > f.min && dec.ends_with('0') {
        dec = &dec[..dec.len() - 1];
    }
    let [before, after] = &f.around[n.is_sign_negative() as usize];
    let mut out = before.clone();
    let grouped = !f.group.is_empty() && int.len() >= f.last + f.first;
    for (i, c) in int.char_indices() {
        let left = int.len() - i;
        if grouped && i > 0 && left >= f.last && (left - f.last) % f.rest == 0 {
            out += &f.group;
        }
        out.push(c);
    }
    if !dec.is_empty() {
        out += &f.point;
        out += dec;
    }
    Some(out + after)
}
fn range(len: usize, from: &V, to: &V) -> (usize, usize) {
    let at = |v: &V, none: usize| {
        if matches!(v, V::Undef) {
            none
        } else {
            let n = v.num();
            if n < 0.0 { (len as f64 + n).max(0.0) as usize } else { (n as usize).min(len) }
        }
    };
    let from = at(from, 0);
    (from, at(to, len).max(from))
}
fn bin<'a>(op: Op, a: V<'a>, b: V<'a>) -> V<'a> {
    let strings = |f: fn(std::cmp::Ordering) -> bool, n: fn(&f64, &f64) -> bool| {
        V::Bool(match (&a, &b) {
            (V::Str(x), V::Str(y)) => f(x.encode_utf16().cmp(y.encode_utf16())),
            _ => n(&a.num(), &b.num()),
        })
    };
    match op {
        Op::Same => V::Bool(same(&a, &b)),
        Op::NotSame => V::Bool(!same(&a, &b)),
        Op::Eq => V::Bool(equal(&a, &b)),
        Op::NotEq => V::Bool(!equal(&a, &b)),
        Op::Lt => strings(|o| o.is_lt(), f64::lt),
        Op::Le => strings(|o| o.is_le(), f64::le),
        Op::Gt => strings(|o| o.is_gt(), f64::gt),
        Op::Ge => strings(|o| o.is_ge(), f64::ge),
        Op::Add => {
            if let (V::Num(_) | V::Bool(_) | V::Null | V::Undef, V::Num(_) | V::Bool(_) | V::Null | V::Undef) = (&a, &b) {
                V::Num(a.num() + b.num())
            } else {
                let mut t = a.text().into_owned();
                t.push_str(&b.text());
                V::Str(t.into())
            }
        }
        Op::Sub => V::Num(a.num() - b.num()),
        Op::Mul => V::Num(a.num() * b.num()),
        Op::Div => V::Num(a.num() / b.num()),
        Op::Rem => V::Num(a.num() % b.num()),
    }
}
fn encode(t: &str) -> String {
    let mut out = String::with_capacity(t.len());
    for b in t.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) { out.push(b as char) } else { out.push_str(&format!("%{b:02X}")) }
    }
    out
}

// ---- writing -----------------------------------------------------------------------------------

fn escape(t: &str, out: &mut String) {
    let mut from = 0;
    for (i, b) in t.bytes().enumerate() {
        let x = match b {
            b'&' => "&amp;",
            b'<' => "&lt;",
            b'>' => "&gt;",
            b'"' => "&quot;",
            _ => continue,
        };
        out.push_str(&t[from..i]);
        out.push_str(x);
        from = i + 1;
    }
    out.push_str(&t[from..]);
}
/// The scheme rule of the browser's `urlAllowed`, for a page served over http(s).
fn allowed(name: &str, url: &str) -> bool {
    if name.ends_with("srcset") {
        return url.split(',').all(|c| allowed("src", c.split_whitespace().next().unwrap_or("")));
    }
    let url: String = url.trim_start_matches(|c: char| c <= ' ').chars().filter(|c| !matches!(c, '\t' | '\n' | '\r')).collect();
    match url.split_once(':') {
        Some((s, _))
            if s.starts_with(|c: char| c.is_ascii_alphabetic()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || b"+-.".contains(&b)) =>
        {
            ["http", "https", "mailto", "tel"].iter().any(|x| s.eq_ignore_ascii_case(x))
        }
        _ => true,
    }
}

impl<'a> Run<'a> {
    fn write(&self, all: &'a [Node], s: &Scope<'_, 'a>, out: &mut String) {
        for n in all {
            match n {
                Node::Html(t) => out.push_str(t),
                Node::Text(e, fixed) => match self.eval(e, s) {
                    Ok(v) => {
                        if !v.nullish() {
                            escape(&v.text(), out)
                        }
                    }
                    Err(_) => out.push_str(fixed),
                },
                Node::Attr(name, e, url, fixed) => match self.eval(e, s) {
                    // unknown here: as the page has it
                    Err(_) => {
                        if let Some(t) = fixed {
                            out.push(' ');
                            out.push_str(name);
                            out.push_str("=\"");
                            escape(t, out);
                            out.push('"');
                        }
                    }
                    Ok(V::Undef | V::Null | V::Bool(false)) => {}
                    Ok(V::Bool(true)) => {
                        out.push(' ');
                        out.push_str(name);
                        out.push_str("=\"\"");
                    }
                    Ok(v) => {
                        let t = v.text();
                        if !*url || allowed(name, &t) {
                            out.push(' ');
                            out.push_str(name);
                            out.push_str("=\"");
                            escape(&t, out);
                            out.push('"');
                        }
                    }
                },
                Node::Class(fixed, more) => {
                    let mut all: Vec<Cow<str>> = fixed.split_whitespace().map(Cow::Borrowed).collect();
                    for (name, e) in more {
                        let Ok(v) = self.eval(e, s) else { continue };
                        let (name, on) = match name {
                            Some(n) => (Cow::Borrowed(n.as_str()), v.truthy()),
                            None => {
                                let Some(p) = v.items() else { continue };
                                if p.len() < 2 || !p[0].truthy() {
                                    continue;
                                }
                                (p[0].text(), p[1].truthy())
                            }
                        };
                        all.retain(|x| *x != name);
                        if on {
                            all.push(name);
                        }
                    }
                    if !all.is_empty() {
                        out.push_str(" class=\"");
                        escape(&all.join(" "), out);
                        out.push('"');
                    }
                }
                Node::Style(fixed, more) => {
                    let mut t = fixed.clone();
                    for (name, e) in more {
                        let Ok(v) = self.eval(e, s) else { continue };
                        if v.nullish() || matches!(v, V::Bool(false)) {
                            continue;
                        }
                        let v = v.text();
                        // a value is one declaration's, and loads nothing
                        let low = v.to_ascii_lowercase();
                        if v.contains([';', '\\', '{', '}']) || low.contains("url(") || low.contains("image(") || low.contains("image-set(")
                        {
                            continue;
                        }
                        if !t.is_empty() && !t.trim_end().ends_with(';') {
                            t.push(';');
                        }
                        t.push_str(&format!("{name}:{v}"));
                    }
                    if !t.is_empty() {
                        out.push_str(" style=\"");
                        escape(&t, out);
                        out.push('"');
                    }
                }
                Node::If(e, a, b) => {
                    if let Ok(v) = self.eval(e, s) {
                        self.write(if v.truthy() { a } else { b }, s, out)
                    }
                }
                Node::For(e, item, index, body) => {
                    let Ok(v) = self.eval(e, s) else { continue };
                    let mut row = |i: usize, value: V<'a>| {
                        let s = Scope { name: *item, value, up: Some(s) };
                        match index {
                            Some(n) => self.write(body, &Scope { name: *n, value: V::Num(i as f64), up: Some(&s) }, out),
                            None => self.write(body, &s, out),
                        }
                    };
                    match v {
                        V::Json(Json::Array(l)) => l.iter().enumerate().for_each(|(i, x)| row(i, from(x))),
                        V::List(l) => l.iter().enumerate().for_each(|(i, x)| row(i, x.clone())),
                        _ => {}
                    }
                }
                Node::Choice(e, cases) => {
                    let Ok(v) = self.eval(e, s) else { continue };
                    let Some(v) = v.items() else { continue };
                    if let Some((item, body)) = cases.get(v[0].num() as usize) {
                        let own = Scope { name: *item, value: v[1].clone(), up: Some(s) };
                        self.write(body, &Scope { name: 3, value: v[1].clone(), up: Some(&own) }, out)
                    }
                }
                Node::State(name, e, body) => match self.eval(e, s) {
                    Ok(value) => self.write(body, &Scope { name: *name, value, up: Some(s) }, out),
                    Err(_) => self.write(body, s, out),
                },
                Node::Part(i) => {
                    let deep = self.depth.get();
                    if deep < DEEP {
                        self.depth.set(deep + 1);
                        self.write(&self.page.parts[*i], s, out);
                        self.depth.set(deep);
                    }
                }
                // (props not known here: its element is empty, as the page has it)
                Node::Component(e, body) => {
                    if let Ok(value) = self.eval(e, s) {
                        self.write(body, &Scope { name: 0, value, up: Some(s) }, out)
                    }
                }
                Node::Slot(id) => {
                    if let Some(t) = (self.slot)(*id) {
                        out.push_str(&String::from_utf8_lossy(t))
                    }
                }
            }
        }
    }
}

/// The parameters of the page's address, as `$url` has them.
fn url_of(params: &HashMap<String, Param>) -> V<'_> {
    V::Object(Rc::new(
        params
            .iter()
            .map(|(k, v)| {
                let v = match v {
                    Param::One(s) => V::Str(s.as_str().into()),
                    Param::List(l) => V::List(Rc::new(l.iter().map(|s| V::Str(s.as_str().into())).collect())),
                };
                (k.as_str(), v)
            })
            .collect(),
    ))
}

impl Template {
    /// The page: `data` the parsed answers by resource, `slot` a placeholder's content by its id (`<` escaped), `results` the
    /// parsed content of those of [`results`](Self::results).
    pub fn render<'a>(
        &'a self,
        data: &'a HashMap<&str, Json>,
        slot: &'a dyn Fn(u32) -> Option<&'a [u8]>,
        results: &'a HashMap<u32, Json>,
        params: &'a HashMap<String, Param>,
        zone: &'a jiff::tz::TimeZone,
    ) -> String {
        let mut r: Vec<(&str, V)> = Vec::new();
        for x in &self.resources {
            // a resource without an answer is not known here
            let Some(mut v) = data.get(x.name.as_str()) else { continue };
            for k in x.select.iter().flat_map(|s| s.split('.')) {
                v = &v[k];
            }
            r.push((&x.name, if v.is_null() && x.list { V::List(Rc::new(Vec::new())) } else { from(v) }));
        }
        let meta = r
            .iter()
            .map(|(n, _)| (*n, V::Object(Rc::new(vec![("loading", V::Bool(false)), ("error", V::Null), ("loadedAt", V::Bool(true))]))))
            .collect();
        debug_assert!(self.names.0[0] == "$r");
        let s = Scope { name: 0, value: V::Object(Rc::new(r)), up: None };
        let s = Scope { name: 1, value: V::Object(Rc::new(meta)), up: Some(&s) };
        let s = Scope { name: 2, value: url_of(params), up: Some(&s) };
        let mut out = String::with_capacity(16 * 1024);
        Run { page: self, zone, slot, results, depth: Cell::new(0) }.write(&self.body, &s, &mut out);
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn written(html: Json, data: Json, name: &str) -> String {
        let t = Template::read(&html).unwrap();
        let data = HashMap::from([(name, data)]);
        t.render(&data, &|_| None, &HashMap::new(), &HashMap::new(), &jiff::tz::TimeZone::UTC)
    }

    /// Every number and time as `Intl` writes it, by the build's tables (test/vite/server-html.test.ts makes the file).
    #[test]
    fn numbers_and_times_are_intls() {
        let all: Json = serde_json::from_str(include_str!("../tests/fixtures/html/formats.json")).unwrap();
        let mut n = 0;
        for x in all["numbers"].as_array().unwrap() {
            let f = format_of(&x[0]).unwrap();
            for v in x[1].as_array().unwrap() {
                let (from, to) = (v[0].as_str().unwrap(), v[1].as_str().unwrap());
                assert_eq!(grouped(&f, from.parse().unwrap()).unwrap(), to, "{from}");
                n += 1;
            }
        }
        let zone = jiff::tz::TimeZone::get("Europe/Berlin").unwrap();
        for x in all["times"].as_array().unwrap() {
            let html = serde_json::json!({ "resources": { "v": {} }, "times": { "t": x[0] }, "helpers": [], "body": [["t", ["f", "time", [".", ["$", "$r"], "v"], ["#", "t"]], "?"]] });
            let t = Template::read(&html).unwrap();
            for v in x[1].as_array().unwrap() {
                let data = HashMap::from([("v", v[0].clone())]);
                assert_eq!(t.render(&data, &|_| None, &HashMap::new(), &HashMap::new(), &zone), v[1].as_str().unwrap(), "{}", v[0]);
                n += 1;
            }
        }
        assert!(n > 700, "{n}");
    }

    /// sinter-markdown's documents (tests/fixtures/markdown) as HTML, through its template for servers. `UPDATE=1` writes them
    /// anew; packages/sinter-markdown/test/server.test.ts holds them against what the browser makes.
    #[test]
    fn markdown_is_written() {
        let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/markdown");
        let part = concat!(env!("CARGO_MANIFEST_DIR"), "/../sinter-markdown/sinter/components/internal/md-view.server.json");
        // (not in the published crate)
        let Ok(part) = std::fs::read_to_string(part) else { return };
        let part: Json = serde_json::from_str(&part).unwrap();
        let html = serde_json::json!({ "resources": { "doc": {} }, "helpers": [], "parts": part["parts"], "body": part["body"] });
        for f in std::fs::read_dir(dir).unwrap().map(|e| e.unwrap().path()).filter(|p| p.extension().is_some_and(|x| x == "json")) {
            let tree: Json = serde_json::from_str(&std::fs::read_to_string(&f).unwrap()).unwrap();
            let (out, at) = (written(html.clone(), tree["v"].clone(), "doc"), f.with_extension("html"));
            if std::env::var_os("UPDATE").is_some() {
                std::fs::write(&at, &out).unwrap();
            }
            assert_eq!(out, std::fs::read_to_string(&at).unwrap(), "{}", f.display());
        }
        // as deep as a document may be, on a thread with the stack a server's have; an unsafe address is left out
        let mut deep = serde_json::json!({ "type": "paragraph", "children": [{ "type": "link", "url": "javascript:x", "title": null, "children": [] }] });
        for _ in 0..60 {
            deep = serde_json::json!({ "type": "blockquote", "children": [deep] });
        }
        let doc = serde_json::json!({ "type": "root", "children": [deep] });
        let run = move || written(html, doc, "doc");
        let out = std::thread::Builder::new().stack_size(2 << 20).spawn(run).unwrap().join().unwrap();
        assert!(out.ends_with(&"</blockquote>".repeat(40)) && !out.contains("javascript"));
    }
}
