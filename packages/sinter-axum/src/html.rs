//! `html` in `sinter-embed.json` (`sinter({ embed: { html } })`, experimental): a page's template, filled with its data.
//! Its expressions are JavaScript's; what the browser alone knows, and what would throw there, is `Stop::Throw`: that
//! binding is written as the page has it, and the browser draws it.
use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::fmt::Write;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, LazyLock, Mutex};

use bumpalo::Bump;
use bumpalo::collections::{String as Text, Vec as Many};
use serde::de::{DeserializeSeed, Deserializer, MapAccess, SeqAccess, Visitor};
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
    /// `at`: where the last object had the name, as a list's rows are alike
    Member(Box<Ex>, String, bool, AtomicUsize),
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
    /// a text without an element, and whether a text follows it
    Run(Ex, bool),
    Attr(String, Ex, bool, Option<String>),
    Class(String, Vec<(Option<String>, Ex)>),
    Style(String, Vec<(String, Ex)>),
    If(Ex, Vec<Node>, Vec<Node>),
    For(Ex, Sym, Option<Sym>, Vec<Node>, Option<Reads>),
    Choice(Ex, Vec<(Sym, Vec<Node>)>),
    /// (and whether the browser may have stored another)
    State(Sym, Ex, Vec<Node>, bool),
    Slot(u32),
    /// a place of the page by its number, and whether the build left some of it to the browser
    Root(u32, bool, Vec<Node>),
    /// a control's value, the browser's to write when there is one
    Empty(Ex),
    /// in `<html>`: what the browser is told of the places
    Told,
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
    /// placeholders whose data the page only shows, and the places that show it
    shown: (Vec<u32>, Vec<u32>),
    parts: Vec<Vec<Node>>,
    helpers: Vec<Ex>,
    body: Vec<Node>,
    kept: Mutex<Kept>,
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
/// The names of an expression's variables and of the parts, as numbers; the placeholders of helpers it reads; how many
/// lists have rows to keep.
#[derive(Default)]
struct Names(Vec<String>, Vec<String>, Vec<u32>, usize);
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
        k @ ("." | "?.") => Ex::Member(b(1)?, text(at(a, 2)?)?.into(), k == "?.", AtomicUsize::new(0)),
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
                "for" => {
                    let (list, item) = (ex(at(a, 1)?, n)?, n.of(text(at(a, 2)?)?));
                    let (index, body) = (at(a, 3)?.as_str().map(|i| n.of(i)), nodes(at(a, 4)?, n)?);
                    let reads = Reads::of(&list, item, index, &body, n);
                    Node::For(list, item, index, body, reads)
                }
                "ch" => Node::Choice(
                    ex(at(a, 1)?, n)?,
                    list(at(a, 2)?)?.iter().map(|c| Ok((n.of(text(&c[0])?), nodes(&c[1], n)?))).collect::<Result<_, Bad>>()?,
                ),
                "state" => Node::State(n.of(text(at(a, 1)?)?), ex(at(a, 2)?, n)?, nodes(at(a, 3)?, n)?, a.len() > 4),
                "x" => Node::Run(ex(at(a, 1)?, n)?, at(a, 2)? == 1),
                "root" => Node::Root(at(a, 1)?.as_u64().ok_or("a place's number")? as u32, at(a, 2)? == 1, nodes(at(a, 3)?, n)?),
                "empty" => Node::Empty(ex(at(a, 1)?, n)?),
                "told" => Node::Told,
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
fn numbers(v: &Json) -> Vec<u32> {
    v.as_array().into_iter().flatten().filter_map(Json::as_u64).map(|n| n as u32).collect()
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
            shown: (numbers(&p["shown"]["ids"]), numbers(&p["shown"]["roots"])),
            parts: match p["parts"].as_object() {
                Some(o) => {
                    names.1 = o.keys().cloned().collect();
                    o.values().map(|x| nodes(x, &mut names)).collect::<Result<_, Bad>>()?
                }
                None => Vec::new(),
            },
            helpers: all(list(&p["helpers"])?, &mut names)?,
            body: nodes(&p["body"], &mut names)?,
            kept: Default::default(),
            names,
        })
    }
}

// ---- rows that are kept ------------------------------------------------------------------------

/// What a list's rows are made from besides their item. A row made before from equal values is written again as it was: when
/// one item of a hundred changes, one row is made.
struct Reads {
    list: usize,
    /// variables around the list, and resources (`$r.<name>`) by name
    names: Vec<Sym>,
    resources: Vec<String>,
    /// the row's position is a part of it
    index: bool,
    /// how many times in a row fewer than half of the rows were there from before
    missed: AtomicUsize,
}
/// Rows by what they are made from, byte for byte: nobody gets a row of other data.
#[derive(Default)]
struct Kept {
    rows: HashMap<Box<[u8]>, Row>,
    /// what is read around a list, as a number the keys of its rows begin with; each is given once
    around: HashMap<Box<[u8]>, u64>,
    next: u64,
    size: usize,
}
/// A row as it was written, and what was seen in it.
type Row = (Arc<str>, Seen);
impl Kept {
    /// Room for `size` more bytes.
    fn room(&mut self, size: usize) {
        if self.size + size > KEPT {
            *self = Kept { next: self.next, ..Kept::default() };
        }
        self.size += size;
    }
}
/// The most a page's rows may take up, in bytes; then they are made anew.
const KEPT: usize = 4 << 20;

impl Reads {
    /// Whether to keep the rows this time. Where most of them are new every time, that costs more than it saves: then only
    /// two pages of sixteen do, the second of which finds the first's rows when that has changed.
    fn keep(&self) -> bool {
        let n = self.missed.fetch_add(1, Ordering::Relaxed);
        n < 16 || n % 16 < 2
    }
    /// None when the rows are not to be kept: too small, or with parts told only as a whole (a document, a placeholder).
    fn of(list: &Ex, item: Sym, index: Option<Sym>, body: &[Node], n: &mut Names) -> Option<Reads> {
        if body.iter().filter(|x| !matches!(x, Node::Html(_))).count() < 3 {
            return None;
        }
        let (mut f, mut of) = (Free::default(), Free::default());
        f.nodes(body, &mut vec![item])?;
        of.ex(list, &mut Vec::new())?;
        // a row may ask whether it is a certain one of the list (`item === shows[0]`)
        let own = f.resources.iter().any(|r| of.resources.contains(r)) || f.names.iter().any(|x| of.names.contains(x));
        let indexed = index.is_some_and(|i| f.names.contains(&i));
        f.names.retain(|x| Some(*x) != index);
        n.3 += 1;
        Some(Reads { list: n.3, names: f.names, resources: f.resources, index: indexed || own, missed: AtomicUsize::new(0) })
    }
}
/// The variables an expression or a part of the page reads from around it; None for what is not told by its variables.
#[derive(Default)]
struct Free {
    names: Vec<Sym>,
    resources: Vec<String>,
}
impl Free {
    fn with(&mut self, name: &[Sym], bound: &mut Vec<Sym>, f: impl FnOnce(&mut Self, &mut Vec<Sym>) -> Option<()>) -> Option<()> {
        let len = bound.len();
        bound.extend(name);
        f(self, bound)?;
        bound.truncate(len);
        Some(())
    }
    fn exs(&mut self, all: &[Ex], b: &mut Vec<Sym>) -> Option<()> {
        all.iter().try_for_each(|x| self.ex(x, b))
    }
    fn ex(&mut self, e: &Ex, b: &mut Vec<Sym>) -> Option<()> {
        match e {
            Ex::Lit(_) | Ex::Undef | Ex::Browser | Ex::Helper(_) => Some(()),
            Ex::Result(_) => None,
            Ex::Member(o, k, ..) if matches!(**o, Ex::Name(0)) && !b.contains(&0) => {
                if !self.resources.contains(k) {
                    self.resources.push(k.clone());
                }
                Some(())
            }
            // all resources
            Ex::Name(0) if !b.contains(&0) => None,
            Ex::Name(n) => {
                if !b.contains(n) && !self.names.contains(n) {
                    self.names.push(*n);
                }
                Some(())
            }
            Ex::Member(o, ..) | Ex::Chain(o) | Ex::Not(o) | Ex::Neg(o) | Ex::Spread(o) => self.ex(o, b),
            Ex::Index(x, y, _) | Ex::And(x, y) | Ex::Or(x, y) | Ex::Nullish(x, y) | Ex::Bin(_, x, y) => {
                self.ex(x, b)?;
                self.ex(y, b)
            }
            Ex::Cond(x, y, z) => {
                self.ex(x, b)?;
                self.ex(y, b)?;
                self.ex(z, b)
            }
            Ex::Seq(all) | Ex::Text(all) | Ex::List(all) | Ex::Std(_, all) => self.exs(all, b),
            Ex::Object(all) => all.iter().try_for_each(|(_, x)| self.ex(x, b)),
            Ex::Let(n, v, then) => {
                self.ex(v, b)?;
                self.with(&[*n], b, |f, b| f.ex(then, b))
            }
            Ex::Fn(ps, body) => self.with(ps, b, |f, b| f.ex(body, b)),
            Ex::Method(_, on, args, _) | Ex::Call(on, args) => {
                self.ex(on, b)?;
                self.exs(args, b)
            }
        }
    }
    fn nodes(&mut self, all: &[Node], b: &mut Vec<Sym>) -> Option<()> {
        all.iter().try_for_each(|n| match n {
            Node::Html(_) => Some(()),
            Node::Empty(e) | Node::Text(e, _) | Node::Run(e, _) | Node::Attr(_, e, ..) => self.ex(e, b),
            Node::Class(_, more) => more.iter().try_for_each(|(_, e)| self.ex(e, b)),
            Node::Style(_, more) => more.iter().try_for_each(|(_, e)| self.ex(e, b)),
            Node::If(e, x, y) => {
                self.ex(e, b)?;
                self.nodes(x, b)?;
                self.nodes(y, b)
            }
            Node::For(e, item, index, body, _) => {
                self.ex(e, b)?;
                self.with(&[*item, index.unwrap_or(*item)], b, |f, b| f.nodes(body, b))
            }
            // (`$pp` is the choice's value)
            Node::Choice(e, cases) => {
                self.ex(e, b)?;
                cases.iter().try_for_each(|(item, body)| self.with(&[*item, 3], b, |f, b| f.nodes(body, b)))
            }
            Node::State(name, e, body, _) => {
                self.ex(e, b)?;
                self.with(&[*name], b, |f, b| f.nodes(body, b))
            }
            Node::Root(..) | Node::Told | Node::Slot(_) | Node::Part(_) | Node::Component(..) => None,
        })
    }
}
/// A value as bytes that no other value has.
fn told(v: V, out: &mut Vec<u8>) {
    let len = |n: usize, out: &mut Vec<u8>| out.extend_from_slice(&(n as u32).to_le_bytes());
    let text = |s: &str, out: &mut Vec<u8>| {
        len(s.len(), out);
        out.extend_from_slice(s.as_bytes());
    };
    match v {
        V::Undef => out.push(0),
        V::Null => out.push(1),
        V::Bool(b) => out.push(2 + b as u8),
        V::Num(n) => {
            out.push(4);
            out.extend_from_slice(&n.to_bits().to_le_bytes());
        }
        V::Str(s) => {
            out.push(5);
            text(s, out);
        }
        V::List(l) => {
            out.push(6);
            len(l.len(), out);
            l.iter().for_each(|v| told(*v, out));
        }
        V::Object(o) => {
            out.push(7);
            len(o.members.len(), out);
            o.members.iter().for_each(|(k, v)| {
                text(k, out);
                told(*v, out);
            });
        }
    }
}

// ---- values ------------------------------------------------------------------------------------

/// A value of JavaScript. Everything a page is made with is in one arena, freed as a whole: a value is copied, not counted.
#[derive(Clone, Copy)]
enum V<'a> {
    Undef,
    Null,
    Bool(bool),
    Num(f64),
    Str(&'a str),
    List(&'a [V<'a>]),
    Object(&'a Object<'a>),
}
/// The members an object is searched through one by one.
const SMALL: usize = 16;
struct Object<'a> {
    members: &'a [(&'a str, V<'a>)],
    /// of a large one, its members by name
    sorted: &'a [u32],
}
enum Stop {
    Throw,
    Short,
}
type R<T> = Result<T, Stop>;

impl<'a> Object<'a> {
    fn value(members: &'a [(&'a str, V<'a>)], arena: &'a Bump) -> V<'a> {
        let sorted: &[u32] = if members.len() > SMALL {
            let all = arena.alloc_slice_fill_iter(0..members.len() as u32);
            all.sort_by_key(|i| members[*i as usize].0);
            all
        } else {
            &[]
        };
        V::Object(arena.alloc(Object { members, sorted }))
    }
    fn find(&self, key: &str) -> Option<usize> {
        if self.sorted.is_empty() {
            return self.members.iter().position(|m| m.0 == key);
        }
        let i = self.sorted.partition_point(|i| self.members[*i as usize].0 <= key);
        self.sorted.get(i.checked_sub(1)?).map(|i| *i as usize).filter(|i| self.members[*i].0 == key)
    }
    fn get(&self, key: &str) -> Option<V<'a>> {
        self.find(key).map(|i| self.members[i].1)
    }
}
/// A list, which is itself alone: an empty one too has an address of its own.
fn items<'a>(all: &'a [V<'a>], arena: &'a Bump) -> V<'a> {
    V::List(if all.is_empty() { &arena.alloc_slice_copy(&[V::Undef])[..0] } else { all })
}

/// JSON as a value: its texts stay where they are, but those with an escape.
fn parse<'a>(json: &'a str, arena: &'a Bump) -> Option<V<'a>> {
    let mut d = serde_json::Deserializer::from_str(json);
    let v = Read(arena).deserialize(&mut d).ok()?;
    d.end().ok()?;
    Some(v)
}
#[derive(Clone, Copy)]
struct Read<'a>(&'a Bump);
impl<'a> DeserializeSeed<'a> for Read<'a> {
    type Value = V<'a>;
    fn deserialize<D: Deserializer<'a>>(self, d: D) -> Result<V<'a>, D::Error> {
        d.deserialize_any(self)
    }
}
impl<'a> Visitor<'a> for Read<'a> {
    type Value = V<'a>;
    fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        f.write_str("JSON")
    }
    fn visit_unit<E>(self) -> Result<V<'a>, E> {
        Ok(V::Null)
    }
    fn visit_bool<E>(self, b: bool) -> Result<V<'a>, E> {
        Ok(V::Bool(b))
    }
    fn visit_i64<E>(self, n: i64) -> Result<V<'a>, E> {
        Ok(V::Num(n as f64))
    }
    fn visit_u64<E>(self, n: u64) -> Result<V<'a>, E> {
        Ok(V::Num(n as f64))
    }
    fn visit_f64<E>(self, n: f64) -> Result<V<'a>, E> {
        Ok(V::Num(n))
    }
    fn visit_borrowed_str<E>(self, s: &'a str) -> Result<V<'a>, E> {
        Ok(V::Str(s))
    }
    fn visit_str<E>(self, s: &str) -> Result<V<'a>, E> {
        Ok(V::Str(self.0.alloc_str(s)))
    }
    fn visit_seq<A: SeqAccess<'a>>(self, mut a: A) -> Result<V<'a>, A::Error> {
        let mut all = Many::new_in(self.0);
        while let Some(v) = a.next_element_seed(self)? {
            all.push(v);
        }
        Ok(items(all.into_bump_slice(), self.0))
    }
    fn visit_map<A: MapAccess<'a>>(self, mut a: A) -> Result<V<'a>, A::Error> {
        let mut all = Many::with_capacity_in(8, self.0);
        while let Some(k) = a.next_key_seed(self)? {
            let V::Str(k) = k else { continue };
            let v = a.next_value_seed(self)?;
            // a name given twice has its last value
            match all.iter_mut().take(SMALL).find(|m: &&mut (&str, V)| m.0 == k) {
                Some(m) => m.1 = v,
                None => all.push((k, v)),
            }
        }
        Ok(Object::value(all.into_bump_slice(), self.0))
    }
}

/// A literal of the template (the build writes no lists or objects as one).
fn literal(j: &Json) -> V<'_> {
    match j {
        Json::Null => V::Null,
        Json::Bool(b) => V::Bool(*b),
        Json::Number(n) => V::Num(n.as_f64().unwrap_or(f64::NAN)),
        Json::String(s) => V::Str(s),
        _ => V::Undef,
    }
}
impl<'a> V<'a> {
    fn truthy(self) -> bool {
        match self {
            V::Undef | V::Null => false,
            V::Bool(b) => b,
            V::Num(n) => n != 0.0 && !n.is_nan(),
            V::Str(s) => !s.is_empty(),
            _ => true,
        }
    }
    fn nullish(self) -> bool {
        matches!(self, V::Undef | V::Null)
    }
    fn text(self, arena: &'a Bump) -> &'a str {
        match self {
            V::Undef => "undefined",
            V::Null => "null",
            V::Bool(true) => "true",
            V::Bool(false) => "false",
            V::Num(n) => number(n, arena),
            V::Str(s) => s,
            V::List(all) => join(all, ",", arena),
            V::Object(_) => "[object Object]",
        }
    }
    fn num(self) -> f64 {
        match self {
            V::Null => 0.0,
            V::Bool(b) => b as u8 as f64,
            V::Num(n) => n,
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
    fn items(self) -> Option<&'a [V<'a>]> {
        if let V::List(l) = self { Some(l) } else { None }
    }
    fn get(self, key: &str) -> R<V<'a>> {
        Ok(match self {
            V::Undef | V::Null => return Err(Stop::Throw),
            V::Object(o) => o.get(key).unwrap_or(V::Undef),
            V::List(a) if key == "length" || key == "size" => V::Num(a.len() as f64),
            V::List(a) => key.parse::<usize>().ok().and_then(|i| a.get(i).copied()).unwrap_or(V::Undef),
            V::Str(s) if key == "length" => V::Num(units(s) as f64),
            _ => V::Undef,
        })
    }
}
/// A text's length as JavaScript counts it.
fn units(s: &str) -> usize {
    if s.is_ascii() { s.len() } else { s.encode_utf16().count() }
}
fn number(n: f64, arena: &Bump) -> &str {
    let mut b = ryu_js::Buffer::new();
    arena.alloc_str(b.format(n))
}
fn join<'a>(all: &[V<'a>], by: &str, arena: &'a Bump) -> &'a str {
    let mut out = Text::new_in(arena);
    for (i, v) in all.iter().enumerate() {
        if i > 0 {
            out.push_str(by);
        }
        if !v.nullish() {
            out.push_str(v.text(arena));
        }
    }
    out.into_bump_str()
}
fn same(a: V, b: V) -> bool {
    match (a, b) {
        (V::Undef, V::Undef) | (V::Null, V::Null) => true,
        (V::Bool(a), V::Bool(b)) => a == b,
        (V::Num(a), V::Num(b)) => a == b,
        (V::Str(a), V::Str(b)) => a == b,
        (V::List(a), V::List(b)) => std::ptr::eq(a, b),
        (V::Object(a), V::Object(b)) => std::ptr::eq(a, b),
        _ => false,
    }
}
/// Whether two are one value, told without reading them (a text by where it is).
fn is(a: V, b: V) -> bool {
    match (a, b) {
        (V::Str(a), V::Str(b)) => std::ptr::eq(a, b),
        (V::Num(a), V::Num(b)) => a.to_bits() == b.to_bits(),
        _ => same(a, b),
    }
}
fn equal(a: V, b: V) -> bool {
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
/// The times of a server that was told no time zone.
static SERVERS: LazyLock<jiff::tz::TimeZone> = LazyLock::new(jiff::tz::TimeZone::system);
/// What `<html>` says of the page: the places left to the browser, and the time zone of the times in it.
#[derive(Default)]
struct Told {
    at: usize,
    left: Vec<u32>,
    /// where the data the page only shows would be
    data: Vec<(usize, u32)>,
    times: Seen,
}
struct Run<'a> {
    page: &'a Template,
    arena: &'a Bump,
    zone: &'a jiff::tz::TimeZone,
    slot: &'a dyn Fn(u32) -> Option<&'a str>,
    /// what the helpers the server ran gave, by placeholder
    results: &'a [(u32, V<'a>)],
    /// the parts being written, one inside the other
    depth: Cell<usize>,
    /// a row that may be kept is being made
    in_row: Cell<bool>,
    /// of the place being written
    seen: RefCell<Seen>,
    /// a resource without an answer was read
    missing: Cell<bool>,
    /// the comments by which the browser finds rows, branches and texts again are written (not in a component's content)
    marks: Cell<bool>,
    /// a state around it is not known here
    around: Cell<bool>,
    told: RefCell<Told>,
    /// the last helper called with one value, and what it gave
    last: Cell<Option<(usize, V<'a>, V<'a>)>>,
}
/// What was seen of a place, or of a row, while it was written.
#[derive(Default, Clone)]
struct Seen {
    /// something of it is not known here and may be known in the browser before any request: it is drawn there
    left: bool,
    /// its times in the server's time zone: for each offset (minutes), the earliest and the latest (seconds since 1970)
    times: Vec<(i32, i64, i64)>,
}
impl Seen {
    fn time(&mut self, (offset, from, to): (i32, i64, i64)) {
        match self.times.iter_mut().find(|t| t.0 == offset) {
            Some(t) => (t.1, t.2) = (t.1.min(from), t.2.max(to)),
            None => self.times.push((offset, from, to)),
        }
    }
}
/// Deeper content is the browser's (a document inside itself a hundred times is nobody's).
const DEEP: usize = 100;

impl<'a> Run<'a> {
    fn eval(&self, e: &'a Ex, s: &Scope<'_, 'a>) -> R<V<'a>> {
        Ok(match e {
            Ex::Lit(j) => literal(j),
            Ex::Undef => V::Undef,
            Ex::Browser | Ex::Spread(_) | Ex::Fn(..) | Ex::Helper(_) => return Err(Stop::Throw),
            Ex::Name(n) => return self.name(*n, s),
            Ex::Result(id) => self.results.iter().find(|r| r.0 == *id).ok_or(Stop::Throw)?.1,
            Ex::Member(o, k, optional, at) => {
                let v = self.eval(o, s)?;
                if *optional && v.nullish() {
                    return Err(Stop::Short);
                }
                let got = match v {
                    V::Object(o) => match o.members.get(at.load(Ordering::Relaxed)) {
                        Some(m) if m.0 == k && o.sorted.is_empty() => m.1,
                        _ => o.find(k).map_or(V::Undef, |i| {
                            at.store(i, Ordering::Relaxed);
                            o.members[i].1
                        }),
                    },
                    _ => v.get(k)?,
                };
                // a resource the server has no data for, or what only the browser knows of one
                if matches!(got, V::Undef)
                    && (matches!(**o, Ex::Name(0 | 1)) || matches!(&**o, Ex::Member(i, ..) if matches!(**i, Ex::Name(1))))
                {
                    self.missing.set(true);
                    return Err(Stop::Throw);
                }
                got
            }
            Ex::Index(o, k, optional) => {
                let v = self.eval(o, s)?;
                if *optional && v.nullish() {
                    return Err(Stop::Short);
                }
                let k = self.eval(k, s)?;
                if let (V::List(l), V::Num(n)) = (v, k) {
                    // (`-0` is 0; what is no position has no item)
                    let i = n as usize;
                    return Ok(if i as f64 == n { l.get(i).copied().unwrap_or(V::Undef) } else { V::Undef });
                }
                let k = k.text(self.arena);
                if matches!(k, "constructor" | "__proto__" | "prototype") {
                    return Err(Stop::Throw);
                }
                v.get(k)?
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
                let mut t = Text::new_in(self.arena);
                for x in all {
                    t.push_str(self.eval(x, s)?.text(self.arena));
                }
                V::Str(t.into_bump_str())
            }
            Ex::List(all) => self.list(self.args(all, s)?),
            Ex::Object(all) => {
                let mut o = Many::with_capacity_in(all.len(), self.arena);
                for (k, x) in all {
                    o.push((k.as_str(), self.eval(x, s)?));
                }
                Object::value(o.into_bump_slice(), self.arena)
            }
            Ex::Let(n, v, then) => {
                let value = self.eval(v, s)?;
                return self.eval(then, &Scope { name: *n, value, up: Some(s) });
            }
            Ex::Bin(op, a, b) => bin(*op, self.eval(a, s)?, self.eval(b, s)?, self.arena),
            Ex::Call(f, args) => {
                let args = self.args(args, s)?;
                // a helper just called with the same value (a condition, then its list) gives the same
                if let (Ex::Helper(i), [arg]) = (&**f, args) {
                    if let Some((_, _, v)) = self.last.get().filter(|(j, x, _)| j == i && is(*x, *arg)) {
                        return Ok(v);
                    }
                    let v = self.apply(f, s, args)?;
                    self.last.set(Some((*i, *arg, v)));
                    return Ok(v);
                }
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
    fn name(&self, n: Sym, s: &Scope<'_, 'a>) -> R<V<'a>> {
        let mut at = Some(s);
        while let Some(x) = at {
            if x.name == n {
                return Ok(x.value);
            }
            at = x.up;
        }
        Err(Stop::Throw)
    }
    fn list(&self, all: &'a [V<'a>]) -> V<'a> {
        items(all, self.arena)
    }
    fn args(&self, all: &'a [Ex], s: &Scope<'_, 'a>) -> R<&'a [V<'a>]> {
        let mut out = Many::with_capacity_in(all.len(), self.arena);
        for x in all {
            match x {
                Ex::Spread(x) => out.extend_from_slice_copy(self.eval(x, s)?.items().ok_or(Stop::Throw)?),
                x => out.push(self.eval(x, s)?),
            }
        }
        Ok(out.into_bump_slice())
    }
    /// Calls a function written in the template, or one of its helpers (which see their arguments alone).
    fn apply(&self, f: &'a Ex, s: &Scope<'_, 'a>, args: &[V<'a>]) -> R<V<'a>> {
        match f {
            Ex::Helper(i) => self.apply(&self.page.helpers[*i], s, args),
            Ex::Fn(ps, body) => self.bind(ps, body, s, args),
            Ex::Std(Std::Boolean, _) => Ok(V::Bool(args.first().is_some_and(|v| v.truthy()))),
            _ => Err(Stop::Throw),
        }
    }
    fn bind(&self, ps: &[Sym], body: &'a Ex, s: &Scope<'_, 'a>, args: &[V<'a>]) -> R<V<'a>> {
        match ps.split_first() {
            Some((p, rest)) => {
                let value = args.first().copied().unwrap_or(V::Undef);
                self.bind(rest, body, &Scope { name: *p, value, up: Some(s) }, args.get(1..).unwrap_or_default())
            }
            // an optional chain ends in the function it is written in
            None => self.eval(body, s),
        }
    }
    fn method(&self, m: Method, v: V<'a>, args: &'a [Ex], s: &Scope<'_, 'a>) -> R<V<'a>> {
        use Method::*;
        let arena = self.arena;
        if let V::List(all) = v {
            if let Map | Filter | Find | FindIndex | Some | Every | FlatMap = m {
                let f = args.first().ok_or(Stop::Throw)?;
                if let (Find, Option::Some((k, x))) = (m, by_member(f)) {
                    // (the value is the same for every item)
                    let Option::Some(first) = all.first() else { return Ok(V::Undef) };
                    first.get(k)?;
                    let x = self.eval(x, s)?;
                    for v in all {
                        if same(v.get(k)?, x) {
                            return Ok(*v);
                        }
                    }
                    return Ok(V::Undef);
                }
                let mut out = Many::with_capacity_in(if let Map | Filter = m { all.len() } else { 0 }, arena);
                for (i, x) in all.iter().enumerate() {
                    let r = self.apply(f, s, &[*x, V::Num(i as f64)])?;
                    match m {
                        Map => out.push(r),
                        FlatMap => match r.items() {
                            Option::Some(l) => out.extend_from_slice_copy(l),
                            None => out.push(r),
                        },
                        Filter if r.truthy() => out.push(*x),
                        Find if r.truthy() => return Ok(*x),
                        FindIndex if r.truthy() => return Ok(V::Num(i as f64)),
                        Some if r.truthy() => return Ok(V::Bool(true)),
                        Every if !r.truthy() => return Ok(V::Bool(false)),
                        _ => {}
                    }
                }
                return Ok(match m {
                    Find => V::Undef,
                    FindIndex => V::Num(-1.0),
                    Some => V::Bool(false),
                    Every => V::Bool(true),
                    _ => self.list(out.into_bump_slice()),
                });
            }
            let args = self.args(args, s)?;
            let a = |i: usize| args.get(i).copied().unwrap_or(V::Undef);
            return Ok(match m {
                Includes => V::Bool(all.iter().any(|x| same(*x, a(0)))),
                IndexOf => V::Num(all.iter().position(|x| same(*x, a(0))).map_or(-1.0, |i| i as f64)),
                Join => V::Str(join(all, if args.is_empty() { "," } else { a(0).text(arena) }, arena)),
                Slice => {
                    let (from, to) = range(all.len(), a(0), a(1));
                    // (a list of its own)
                    self.list(arena.alloc_slice_copy(&all[from..to]))
                }
                At => {
                    let i = a(0).num() as i64;
                    let i = if i < 0 { i + all.len() as i64 } else { i };
                    usize::try_from(i).ok().and_then(|i| all.get(i).copied()).unwrap_or(V::Undef)
                }
                Concat => {
                    let mut out = Many::with_capacity_in(all.len(), arena);
                    out.extend_from_slice_copy(all);
                    for x in args {
                        match x.items() {
                            Option::Some(l) => out.extend_from_slice_copy(l),
                            None => out.push(*x),
                        }
                    }
                    self.list(out.into_bump_slice())
                }
                _ => return Err(Stop::Throw),
            });
        }
        let args = self.args(args, s)?;
        let a = |i: usize| args.get(i).copied().unwrap_or(V::Undef);
        let V::Str(t) = v else { return Err(Stop::Throw) };
        Ok(match m {
            Trim => V::Str(t.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')),
            Lower => V::Str(arena.alloc_str(&t.to_lowercase())),
            Upper => V::Str(arena.alloc_str(&t.to_uppercase())),
            Includes => V::Bool(t.contains(a(0).text(arena))),
            StartsWith => V::Bool(t.starts_with(a(0).text(arena))),
            EndsWith => V::Bool(t.ends_with(a(0).text(arena))),
            IndexOf => V::Num(t.find(a(0).text(arena)).map_or(-1.0, |i| units(&t[..i]) as f64)),
            Concat => {
                let mut o = Text::from_str_in(t, arena);
                for x in args {
                    o.push_str(x.text(arena));
                }
                V::Str(o.into_bump_str())
            }
            Split => {
                let by = a(0).text(arena);
                if by.is_empty() {
                    return Err(Stop::Throw);
                }
                let mut out = Many::with_capacity_in(8, arena);
                match by.as_bytes() {
                    [b] => out.extend(t.split(*b as char).map(V::Str)),
                    _ => out.extend(t.split(by).map(V::Str)),
                }
                self.list(out.into_bump_slice())
            }
            // positions count UTF-16 units, as in JavaScript
            Slice => {
                let (from, to) = range(units(t), a(0), a(1));
                if t.is_ascii() {
                    V::Str(&t[from..to])
                } else {
                    let u: Vec<u16> = t.encode_utf16().skip(from).take(to - from).collect();
                    V::Str(arena.alloc_str(&String::from_utf16_lossy(&u)))
                }
            }
            PadStart => {
                let n = a(0).num() as usize;
                if n > 1000 {
                    return Err(Stop::Throw);
                }
                let by = if args.len() > 1 { a(1).text(arena) } else { " " };
                let mut o: String = by.chars().cycle().take(n.saturating_sub(units(t))).collect();
                o.push_str(t);
                V::Str(arena.alloc_str(&o))
            }
            _ => return Err(Stop::Throw),
        })
    }
    fn standard(&self, f: Std, args: &'a [Ex], s: &Scope<'_, 'a>) -> R<V<'a>> {
        let (args, arena) = (self.args(args, s)?, self.arena);
        let a = |i: usize| args.get(i).copied().unwrap_or(V::Undef);
        // (JavaScript has the members named by a number first, in their order)
        let entries = || -> R<Vec<(&'a str, V<'a>)>> {
            let V::Object(o) = a(0) else { return Err(Stop::Throw) };
            let mut all = o.members.to_vec();
            all.sort_by_key(|(k, _)| k.parse::<u32>().ok().filter(|n| n.to_string() == *k).map_or(u64::MAX, u64::from));
            Ok(all)
        };
        let made = |all: &mut dyn Iterator<Item = V<'a>>| self.list(Many::from_iter_in(all, arena).into_bump_slice());
        Ok(match f {
            Std::IsArray => V::Bool(a(0).items().is_some()),
            Std::Keys => made(&mut entries()?.into_iter().map(|x| V::Str(x.0))),
            Std::Values => made(&mut entries()?.into_iter().map(|x| x.1)),
            Std::Entries => made(&mut entries()?.into_iter().map(|(k, v)| V::List(arena.alloc_slice_copy(&[V::Str(k), v])))),
            Std::Max => V::Num(
                args.iter().map(|v| v.num()).fold(f64::NEG_INFINITY, |m, x| if m.is_nan() || x.is_nan() { f64::NAN } else { m.max(x) }),
            ),
            Std::Min => {
                V::Num(args.iter().map(|v| v.num()).fold(f64::INFINITY, |m, x| if m.is_nan() || x.is_nan() { f64::NAN } else { m.min(x) }))
            }
            Std::Round => V::Num((a(0).num() + 0.5).floor()),
            Std::Floor => V::Num(a(0).num().floor()),
            Std::Ceil => V::Num(a(0).num().ceil()),
            Std::Abs => V::Num(a(0).num().abs()),
            Std::Number => V::Num(a(0).num()),
            Std::String => V::Str(a(0).text(arena)),
            Std::Boolean => V::Bool(a(0).truthy()),
            Std::Key => {
                let k = a(0);
                if matches!(k.text(arena), "constructor" | "__proto__" | "prototype") {
                    return Err(Stop::Throw);
                }
                k
            }
            Std::Encode => V::Str(encode(a(0).text(arena), arena)),
            Std::PathValue => {
                let t = a(0);
                if t.items().is_some() || (!a(1).truthy() && matches!(t, V::Str("." | ".."))) {
                    return Err(Stop::Throw);
                }
                V::Str(if t.nullish() { "" } else { encode(t.text(arena), arena) })
            }
            Std::Query => {
                let mut o = Text::new_in(arena);
                let mut add = |t: &[&str]| {
                    o.push(if o.is_empty() { '?' } else { '&' });
                    t.iter().for_each(|t| o.push_str(t));
                };
                for p in a(0).items().ok_or(Stop::Throw)? {
                    match p.items() {
                        Some([k, v, ..]) => {
                            for v in v.items().unwrap_or(std::slice::from_ref(v)).iter().filter(|v| !v.nullish()) {
                                add(&[k.text(arena), "=", encode(v.text(arena), arena)]);
                            }
                        }
                        Some(_) => return Err(Stop::Throw),
                        None => add(&[p.text(arena)]),
                    }
                }
                V::Str(o.into_bump_str())
            }
            Std::Set => {
                let mut out: Many<V> = Many::new_in(arena);
                for x in a(0).items().ok_or(Stop::Throw)? {
                    if !out.iter().any(|y| same(*x, *y)) {
                        out.push(*x);
                    }
                }
                self.list(out.into_bump_slice())
            }
            Std::Time => V::Str(self.time(a(0), a(1).text(arena)).ok_or(Stop::Throw)?),
            Std::Format => {
                let v = a(0);
                if matches!(v, V::List(_) | V::Object(_)) {
                    return Err(Stop::Throw);
                }
                let n = v.num();
                if v.nullish() || n.is_nan() || matches!(v, V::Str("")) {
                    return Ok(V::Str(""));
                }
                let f = self.page.numbers.get(a(1).text(arena)).ok_or(Stop::Throw)?;
                V::Str(arena.alloc_str(&grouped(f, n).ok_or(Stop::Throw)?))
            }
            // the empty list `Array.from({ length })` makes
            Std::Range => {
                let n = a(0).num();
                if n > 10_000.0 {
                    return Err(Stop::Throw);
                }
                self.list(arena.alloc_slice_fill_copy(if n > 0.0 { n as usize } else { 0 }, V::Undef))
            }
            Std::Date => V::Str(self.date(a(0), a(1).text(arena)).ok_or(Stop::Throw)?),
        })
    }
    /// A time in the site's time zone, which the page then says.
    fn local(&self, at: jiff::Timestamp) -> jiff::civil::DateTime {
        let (offset, s) = (self.zone.to_offset(at), at.as_second());
        self.seen.borrow_mut().time((offset.seconds().div_euclid(60), s, s));
        offset.to_datetime(at)
    }
    /// A date in one of the build's tables (the browser's `$dates`): the day in the site's time zone.
    fn date(&self, v: V<'a>, style: &str) -> Option<&'a str> {
        let V::Str(t) = v else { return v.nullish().then_some("") };
        if t.is_empty() {
            return Some("");
        }
        let day: jiff::civil::Date = if t.len() == 10 { t.parse().ok()? } else { self.local(t.parse::<jiff::Timestamp>().ok()?).date() };
        days(self.page.dates.get(style)?, day, "", self.arena)
    }
    /// A date with a time, or a time: both in the site's time zone, a calendar date (midnight UTC in JavaScript) included.
    fn time(&self, v: V<'a>, style: &str) -> Option<&'a str> {
        let V::Str(t) = v else { return v.nullish().then_some("") };
        if t.is_empty() {
            return Some("");
        }
        let at = if t.len() == 10 {
            t.parse::<jiff::civil::Date>().ok()?.to_zoned(jiff::tz::TimeZone::UTC).ok()?.timestamp()
        } else {
            t.parse::<jiff::Timestamp>().ok()?
        };
        let at = self.local(at);
        let (table, hours) = self.page.times.get(style)?;
        let mut time = String::new();
        for c in hours.get(at.hour() as usize)?.chars() {
            match c {
                '\u{1}' => write!(time, "{:02}", at.minute()).ok()?,
                '\u{2}' => write!(time, "{:02}", at.second()).ok()?,
                c => time.push(c),
            }
        }
        days(table, at.date(), &time, self.arena)
    }
}
/// `(v) => v.id === x` for an `x` that doesn't read `v`: the name and `x`. How a list is joined with another.
fn by_member(f: &Ex) -> Option<(&str, &Ex)> {
    let Ex::Fn(ps, body) = f else { return None };
    let ([p], Ex::Bin(Op::Same, a, b)) = (&ps[..], &**body) else { return None };
    let Ex::Member(o, k, false, _) = &**a else { return None };
    // (a path from another variable)
    let mut from = &**b;
    while let Ex::Member(o, _, false, _) = from {
        from = o;
    }
    match (&**o, from) {
        (Ex::Name(v), Ex::Name(x)) if v == p && x != p => Some((k, b)),
        _ => None,
    }
}
/// A day by its month's pattern; None for a year the build did not check.
fn days<'a>(table: &[String], day: jiff::civil::Date, time: &str, arena: &'a Bump) -> Option<&'a str> {
    let mut out = Text::with_capacity_in(32, arena);
    for c in table.get(day.month() as usize - 1).filter(|_| day.year() >= 1600)?.chars() {
        match c {
            '\u{1}' => write!(out, "{}", day.day()).ok()?,
            '\u{2}' => write!(out, "{:02}", day.day()).ok()?,
            '\u{3}' => write!(out, "{}", day.year()).ok()?,
            '\u{4}' => write!(out, "{:02}", day.year() % 100).ok()?,
            '\u{5}' => out.push_str(table.get(12 + day.weekday().to_sunday_zero_offset() as usize)?),
            '\u{6}' => out.push_str(time),
            c => out.push(c),
        }
    }
    Some(out.into_bump_str())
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
fn range(len: usize, from: V, to: V) -> (usize, usize) {
    let at = |v: V, none: usize| {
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
fn bin<'a>(op: Op, a: V<'a>, b: V<'a>, arena: &'a Bump) -> V<'a> {
    let strings = |f: fn(std::cmp::Ordering) -> bool, n: fn(&f64, &f64) -> bool| {
        V::Bool(match (a, b) {
            (V::Str(x), V::Str(y)) => f(x.encode_utf16().cmp(y.encode_utf16())),
            _ => n(&a.num(), &b.num()),
        })
    };
    match op {
        Op::Same => V::Bool(same(a, b)),
        Op::NotSame => V::Bool(!same(a, b)),
        Op::Eq => V::Bool(equal(a, b)),
        Op::NotEq => V::Bool(!equal(a, b)),
        Op::Lt => strings(|o| o.is_lt(), f64::lt),
        Op::Le => strings(|o| o.is_le(), f64::le),
        Op::Gt => strings(|o| o.is_gt(), f64::gt),
        Op::Ge => strings(|o| o.is_ge(), f64::ge),
        Op::Add => {
            if let (V::Num(_) | V::Bool(_) | V::Null | V::Undef, V::Num(_) | V::Bool(_) | V::Null | V::Undef) = (a, b) {
                V::Num(a.num() + b.num())
            } else {
                let mut t = Text::from_str_in(a.text(arena), arena);
                t.push_str(b.text(arena));
                V::Str(t.into_bump_str())
            }
        }
        Op::Sub => V::Num(a.num() - b.num()),
        Op::Mul => V::Num(a.num() * b.num()),
        Op::Div => V::Num(a.num() / b.num()),
        Op::Rem => V::Num(a.num() % b.num()),
    }
}
fn encode<'a>(t: &'a str, arena: &'a Bump) -> &'a str {
    let kept = |b: u8| b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b);
    if t.bytes().all(kept) {
        return t;
    }
    let mut out = Text::with_capacity_in(t.len() + 8, arena);
    for b in t.bytes() {
        if kept(b) {
            out.push(b as char)
        } else {
            let _ = write!(out, "%{b:02X}");
        }
    }
    out.into_bump_str()
}

// ---- writing -----------------------------------------------------------------------------------

fn escape(t: &str, out: &mut String) {
    let mut t = t;
    while let Some(i) = t.bytes().position(|b| ESCAPED[b as usize]) {
        out.push_str(&t[..i]);
        out.push_str(match t.as_bytes()[i] {
            b'&' => "&amp;",
            b'<' => "&lt;",
            b'>' => "&gt;",
            _ => "&quot;",
        });
        t = &t[i + 1..];
    }
    out.push_str(t);
}
/// The bytes [`escape`] writes in another way: one look in a table a byte.
static ESCAPED: [bool; 256] = {
    let mut t = [false; 256];
    (t[b'&' as usize], t[b'<' as usize], t[b'>' as usize], t[b'"' as usize]) = (true, true, true, true);
    t
};
/// The scheme rule of the browser's `urlAllowed`, for a page served over http(s).
fn allowed(name: &str, url: &str) -> bool {
    if name.ends_with("srcset") {
        return url.split(',').all(|c| allowed("src", c.split_whitespace().next().unwrap_or("")));
    }
    // a path, a query, a fragment
    if url.starts_with(['/', '?', '#']) {
        return true;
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
    /// A list's rows, those made before as they were.
    fn rows(&self, reads: &Reads, l: &[V<'a>], s: &Scope<'_, 'a>, row: impl Fn(usize, &mut String), out: &mut String) {
        let mut key = Vec::with_capacity(512);
        key.extend_from_slice(&(reads.list as u32).to_le_bytes());
        for n in &reads.names {
            told(self.name(*n, s).unwrap_or(V::Undef), &mut key);
        }
        for r in &reads.resources {
            told(self.name(0, s).and_then(|v| v.get(r)).unwrap_or(V::Undef), &mut key);
        }
        let around = {
            let kept = &mut *self.page.kept.lock().unwrap();
            match kept.around.get(&key[..]) {
                Some(n) => *n,
                None => {
                    kept.room(key.len() + 64);
                    kept.next += 1;
                    kept.around.insert(key[..].into(), kept.next);
                    kept.next
                }
            }
        };
        let keys: Vec<Box<[u8]>> = l
            .iter()
            .enumerate()
            .map(|(i, x)| {
                key.clear();
                key.extend_from_slice(&around.to_le_bytes());
                if reads.index {
                    key.extend_from_slice(&(i as u64).to_le_bytes());
                }
                told(*x, &mut key);
                key[..].into()
            })
            .collect();
        let had: Vec<Option<Row>> = {
            let kept = self.page.kept.lock().unwrap();
            keys.iter().map(|k| kept.rows.get(k).cloned()).collect()
        };
        if had.iter().flatten().count() * 2 >= l.len() {
            reads.missed.store(0, Ordering::Relaxed);
        }
        let mut made: Vec<(Box<[u8]>, Row)> = Vec::new();
        self.in_row.set(true);
        for (i, (key, had)) in keys.into_iter().zip(had).enumerate() {
            self.between(i, out);
            match had {
                Some((t, seen)) => {
                    out.push_str(&t);
                    self.saw(seen);
                }
                None => {
                    let (from, seen) = (out.len(), self.seen.take());
                    row(i, out);
                    made.push((key, (Arc::from(&out[from..]), self.seen.borrow().clone())));
                    self.saw(seen);
                }
            }
        }
        self.in_row.set(false);
        if made.is_empty() {
            return;
        }
        let kept = &mut *self.page.kept.lock().unwrap();
        for (key, t) in made {
            kept.room(key.len() + t.0.len() + 64);
            kept.rows.insert(key, t);
        }
    }
    fn saw(&self, what: Seen) {
        let seen = &mut *self.seen.borrow_mut();
        seen.left |= what.left;
        what.times.into_iter().for_each(|t| seen.time(t));
    }
    fn leave(&self) {
        self.seen.borrow_mut().left = true
    }
    /// The next row begins here: the HTML parser would join the texts of two.
    fn between(&self, i: usize, out: &mut String) {
        if i > 0 && self.marks.get() {
            out.push_str("<!--,-->")
        }
    }
    /// Which branch it is, where it is not the first.
    fn which(&self, i: usize, out: &mut String) {
        if i > 0 && self.marks.get() {
            write!(out, "<!--{}-->", i + 1).unwrap()
        }
    }
    /// The value of a binding. None: its place stays as it is. Unless it needs data that no one has yet, the browser may
    /// know it.
    fn known(&self, e: &'a Ex, s: &Scope<'_, 'a>) -> Result<V<'a>, ()> {
        self.missing.set(false);
        self.eval(e, s).map_err(|_| {
            if !self.missing.get() {
                self.leave()
            }
        })
    }
    fn write(&self, all: &'a [Node], s: &Scope<'_, 'a>, out: &mut String) {
        for n in all {
            match n {
                Node::Html(t) => out.push_str(t),
                Node::Run(e, more) => {
                    let v = self.known(e, s).unwrap_or(V::Undef);
                    let t = if v.nullish() { "" } else { v.text(self.arena) };
                    escape(t, out);
                    // (an empty comment holds its place until there is a text)
                    if self.marks.get() && (t.is_empty() || *more) {
                        out.push_str(if t.is_empty() { "<!---->" } else { "<!--.-->" })
                    }
                }
                Node::Root(id, left, body) => {
                    let seen = self.seen.replace(Seen { left: *left, ..Seen::default() });
                    self.write(body, s, out);
                    let own = self.seen.replace(seen);
                    let mut told = self.told.borrow_mut();
                    if own.left || self.around.get() {
                        told.left.push(*id);
                    }
                    own.times.into_iter().for_each(|t| told.times.time(t));
                }
                Node::Empty(e) => {
                    if self.known(e, s).is_ok_and(|v| v.truthy()) {
                        self.leave()
                    }
                }
                Node::Told => self.told.borrow_mut().at = out.len(),
                Node::Text(e, fixed) => match self.known(e, s) {
                    Ok(v) => {
                        if !v.nullish() {
                            escape(v.text(self.arena), out)
                        }
                    }
                    Err(_) => out.push_str(fixed),
                },
                Node::Attr(name, e, url, fixed) => match self.known(e, s) {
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
                        let t = v.text(self.arena);
                        if !*url || allowed(name, t) {
                            out.push(' ');
                            out.push_str(name);
                            out.push_str("=\"");
                            escape(t, out);
                            out.push('"');
                        }
                    }
                },
                Node::Class(fixed, more) => {
                    let mut all = Many::with_capacity_in(8, self.arena);
                    all.extend(fixed.split_ascii_whitespace());
                    for (name, e) in more {
                        let Ok(v) = self.known(e, s) else { continue };
                        let (name, on) = match name {
                            Some(n) => (n.as_str(), v.truthy()),
                            None => match v.items() {
                                Some([n, on, ..]) if n.truthy() => (n.text(self.arena), on.truthy()),
                                _ => continue,
                            },
                        };
                        all.retain(|x| *x != name);
                        if on {
                            all.push(name);
                        }
                    }
                    for (i, name) in all.iter().enumerate() {
                        out.push_str(if i == 0 { " class=\"" } else { " " });
                        escape(name, out);
                    }
                    if !all.is_empty() {
                        out.push('"');
                    }
                }
                Node::Style(fixed, more) => {
                    let mut t = fixed.clone();
                    for (name, e) in more {
                        let Ok(v) = self.known(e, s) else { continue };
                        if v.nullish() || matches!(v, V::Bool(false)) {
                            continue;
                        }
                        let v = v.text(self.arena);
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
                    let Ok(v) = self.known(e, s) else { continue };
                    let body = if v.truthy() { a } else { b };
                    if !body.is_empty() {
                        self.which(!v.truthy() as usize, out);
                        self.write(body, s, out)
                    }
                }
                Node::For(e, item, index, body, reads) => {
                    let Ok(V::List(l)) = self.known(e, s) else { continue };
                    let row = |i: usize, out: &mut String| {
                        let s = Scope { name: *item, value: l[i], up: Some(s) };
                        match index {
                            Some(n) => self.write(body, &Scope { name: *n, value: V::Num(i as f64), up: Some(&s) }, out),
                            None => self.write(body, &s, out),
                        }
                    };
                    match reads {
                        Some(reads) if !self.in_row.get() && reads.keep() => self.rows(reads, l, s, row, out),
                        _ => (0..l.len()).for_each(|i| {
                            self.between(i, out);
                            row(i, out)
                        }),
                    }
                }
                Node::Choice(e, cases) => {
                    let Ok(v) = self.known(e, s) else { continue };
                    let Some([which, value, ..]) = v.items() else { continue };
                    if let Some((item, body)) = cases.get(which.num() as usize) {
                        self.which(which.num() as usize, out);
                        let own = Scope { name: *item, value: *value, up: Some(s) };
                        self.write(body, &Scope { name: 3, value: *value, up: Some(&own) }, out)
                    }
                }
                Node::State(name, e, body, stored) => {
                    let value = self.known(e, s);
                    let around = self.around.get();
                    // (what reads it may be something else in the browser)
                    if *stored || value.is_err() {
                        self.around.set(true);
                        self.leave();
                    }
                    match value {
                        Ok(value) => self.write(body, &Scope { name: *name, value, up: Some(s) }, out),
                        Err(_) => self.write(body, s, out),
                    }
                    self.around.set(around);
                }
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
                    if let Ok(value) = self.known(e, s) {
                        let marks = self.marks.replace(false);
                        self.write(body, &Scope { name: 0, value, up: Some(s) }, out);
                        self.marks.set(marks);
                    }
                }
                Node::Slot(id) if self.page.shown.0.contains(id) => self.told.borrow_mut().data.push((out.len(), *id)),
                Node::Slot(id) => {
                    if let Some(t) = (self.slot)(*id) {
                        out.push_str(t)
                    }
                }
            }
        }
    }
}

/// The parameters of the page's address, as `$url` has them.
fn url_of<'a>(params: &'a HashMap<String, Param>, arena: &'a Bump) -> V<'a> {
    let value = |v: &'a Param| match v {
        Param::One(s) => V::Str(s),
        Param::List(l) => items(arena.alloc_slice_fill_iter(l.iter().map(|s| V::Str(s))), arena),
    };
    Object::value(arena.alloc_slice_fill_iter(params.iter().map(|(k, v)| (k.as_str(), value(v)))), arena)
}

thread_local! {
    /// a thread's arena, emptied and kept
    static ARENA: Cell<Option<Bump>> = const { Cell::new(None) };
}
/// The largest arena a thread keeps.
const ARENA_MAX: usize = 1 << 20;

impl Template {
    /// The page: `data` the API's answers by resource, `slot` a placeholder's content by its id (`<` escaped).
    pub fn render<'d>(
        &self,
        data: &HashMap<&str, &str>,
        slot: &dyn Fn(u32) -> Option<&'d str>,
        params: &HashMap<String, Param>,
        zone: Option<&jiff::tz::TimeZone>,
    ) -> String {
        let mut arena = ARENA.take().unwrap_or_default();
        let out = self.render_in(&arena, data, &|id| slot(id), params, zone);
        arena.reset();
        if arena.allocated_bytes() <= ARENA_MAX {
            ARENA.set(Some(arena));
        }
        out
    }
    fn render_in<'a>(
        &'a self,
        arena: &'a Bump,
        data: &HashMap<&str, &'a str>,
        slot: &'a dyn Fn(u32) -> Option<&'a str>,
        params: &'a HashMap<String, Param>,
        site: Option<&'a jiff::tz::TimeZone>,
    ) -> String {
        let zone = site.unwrap_or(&SERVERS);
        let (mut r, mut meta) = (Many::new_in(arena), Many::new_in(arena));
        let known = Object::value(arena.alloc([("loading", V::Bool(false)), ("error", V::Null), ("loadedAt", V::Bool(true))]), arena);
        for x in &self.resources {
            // a resource without an answer is not known here
            let Some(v) = data.get(x.name.as_str()).and_then(|t| parse(t, arena)) else { continue };
            let v = x.select.iter().flat_map(|s| s.split('.')).fold(v, |v, k| v.get(k).unwrap_or(V::Null));
            r.push((&*x.name, if v.nullish() { if x.list { items(&[], arena) } else { V::Null } } else { v }));
            meta.push((&*x.name, known));
        }
        let results = Many::from_iter_in(self.results().iter().filter_map(|id| result(parse(slot(*id)?, arena)?).map(|v| (*id, v))), arena);
        debug_assert!(self.names.0[0] == "$r");
        let s = Scope { name: 0, value: Object::value(r.into_bump_slice(), arena), up: None };
        let s = Scope { name: 1, value: Object::value(meta.into_bump_slice(), arena), up: Some(&s) };
        let s = Scope { name: 2, value: url_of(params, arena), up: Some(&s) };
        let mut out = String::with_capacity(16 * 1024 + 3 * data.values().map(|t| t.len()).sum::<usize>());
        let run = Run {
            page: self,
            arena,
            zone,
            slot,
            results: results.into_bump_slice(),
            depth: Cell::new(0),
            in_row: Cell::new(false),
            seen: Default::default(),
            missing: Cell::new(false),
            marks: Cell::new(true),
            around: Cell::new(false),
            told: Default::default(),
            last: Cell::new(None),
        };
        run.write(&self.body, &s, &mut out);
        let told = run.told.into_inner();
        // the page says it all, in the visitors' time zone as far as one can know: once is enough
        let all = told.data.iter().all(|(_, id)| slot(*id).is_some()) && !told.left.iter().any(|x| self.shown.1.contains(x));
        let once = all && (told.times.times.is_empty() || site.is_some());
        for (at, id) in told.data.iter().rev() {
            out.insert_str(*at, if once { "-" } else { slot(*id).unwrap_or("") });
        }
        if told.at > 0 {
            let left: Vec<String> = told.left.iter().map(u32::to_string).collect();
            let mut t = format!(" data-sn-left=\"{}\"", left.join(" "));
            if !told.times.times.is_empty() {
                // (`*`: without the data the times are made of)
                t.push_str(if once && !told.data.is_empty() { " data-sn-zone=\"*" } else { " data-sn-zone=\"" });
                for (i, (offset, from, to)) in told.times.times.iter().enumerate() {
                    let space = if i > 0 || t.ends_with('*') { " " } else { "" };
                    write!(t, "{space}{offset},{from},{to}").unwrap();
                }
                t.push('"');
            }
            out.insert_str(told.at, &t);
        }
        out
    }
}
/// What a helper gave, out of its placeholder's `{ k, v }`.
fn result(v: V) -> Option<V> {
    if let V::Object(o) = v { o.get("v") } else { None }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn written(html: Json, data: Json, name: &str) -> String {
        let t = Template::read(&html).unwrap();
        t.render(&HashMap::from([(name, &*data.to_string())]), &|_| None, &HashMap::new(), Some(&jiff::tz::TimeZone::UTC))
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
                let data = v[0].to_string();
                assert_eq!(
                    t.render(&HashMap::from([("v", &*data)]), &|_| None, &HashMap::new(), Some(&zone)),
                    v[1].as_str().unwrap(),
                    "{}",
                    v[0]
                );
                n += 1;
            }
        }
        assert!(n > 700, "{n}");
    }

    /// Rows made before are written as they would be made now, whatever changes around them.
    #[test]
    fn kept_rows_are_the_rows_made_anew() {
        let (r, item) = (|n: &str| json!([".", ["$", "$r"], n]), |k: &str| json!([".", ["$", "it"], k]));
        let shown = |x: Json| json!(["t", x, "?"]);
        let row = |more: Json| {
            json!([
                shown(item("a")),
                " ",
                ["c", "x", [["on", ["===", item("b"), [".", ["$", "$s"], "open"]]]]],
                " ",
                ["if", item("b"), [shown(item("b"))], ["-"]],
                more,
                ";"
            ])
        };
        let list = |list: Json, more: Json| json!(["for", list, "it", "i", row(more)]);
        let html = json!({ "resources": { "xs": { "list": true }, "ys": {}, "open": {} }, "helpers": [["=>", ["t"], ["+", ["$", "t"], ["#", "!"]]]], "body": [["state", "$s", ["{}", "open", r("open")], [
            list(r("xs"), json!("")), "|",
            list(r("xs"), shown(json!(["$", "i"]))), "|",
            list(r("xs"), shown(json!(["===", ["$", "it"], ["[", r("xs"), ["#", 1]]]))), "|",
            list(r("xs"), shown(json!(["()", "join", r("ys"), ["#", ","]]))), "|",
            list(json!(["()", "filter", r("ys"), ["=>", ["y"], [".", ["$", "y"], "a"]]]), shown(json!(["call", ["h", 0], item("a")]))),
        ]]] });
        use serde_json::json;
        let mut seed = 7u32;
        let mut any = |n: u32| {
            seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
            (seed >> 16) % n
        };
        let kept = Template::read(&html).unwrap();
        for _ in 0..400 {
            let mut some = || {
                (0..any(4))
                    .map(|_| json!({ "a": (["1", "<", ""][any(3) as usize]), "b": ([json!(1), json!("1"), json!(null)][any(3) as usize]) }))
                    .collect::<Vec<_>>()
            };
            let (xs, ys) = (json!(some()).to_string(), json!(some()).to_string());
            let open = ["1", "\"1\"", "null"][any(3) as usize];
            let data = HashMap::from([("xs", &*xs), ("ys", &*ys), ("open", open)]);
            let make = |t: &Template| t.render(&data, &|_| None, &HashMap::new(), Some(&jiff::tz::TimeZone::UTC));
            assert_eq!(make(&kept), make(&Template::read(&html).unwrap()), "{data:?}");
        }
        assert_eq!(kept.names.3, 5);
        assert!(!kept.kept.lock().unwrap().rows.is_empty());
    }

    /// Rows that are new every time are no longer kept each time, and are again once they stay the same.
    #[test]
    fn rows_new_every_time_are_seldom_kept() {
        let t = |k: &str| serde_json::json!(["t", [".", ["$", "it"], k], ""]);
        let html = serde_json::json!({ "resources": { "xs": {} }, "helpers": [], "body": [
            ["for", [".", ["$", "$r"], "xs"], "it", null, [t("a"), t("b"), t("c")]],
        ] });
        let page = Template::read(&html).unwrap();
        let make = |n: usize| {
            let xs = serde_json::json!([{ "a": n, "b": 1, "c": 2 }]).to_string();
            assert_eq!(page.render(&HashMap::from([("xs", &*xs)]), &|_| None, &HashMap::new(), None), format!("{n}12"));
            page.kept.lock().unwrap().rows.len()
        };
        assert_eq!((0..160).map(make).last(), Some(16 + 9 * 2));
        let same: Vec<usize> = (0..40).map(|_| make(1000)).collect();
        assert_eq!(same[39], 16 + 9 * 2 + 1);
        // (known from the second kept page on, so the next new one is kept at once)
        assert_eq!(make(1001), same[39] + 1);
    }

    /// `find` by a member, which is quicker, finds what it finds written the other way round.
    #[test]
    fn finding_by_a_member_is_finding() {
        use serde_json::json;
        let (v, x) = (json!([".", ["$", "v"], "id"]), json!([".", ["$", "it"], "of"]));
        let html = |a: &Json, b: &Json| {
            let found = json!(["()", "find", [".", ["$", "$r"], "vs"], ["=>", ["v"], ["===", a, b]]]);
            json!({ "resources": { "vs": {}, "xs": {} }, "helpers": [], "body": [
                ["for", [".", ["$", "$r"], "xs"], "it", null, [["t", ["~", ["?.", found, "name"]], "?"], ";"]],
            ] })
        };
        let xs = json!([{ "of": 1 }, { "of": "1" }, { "of": null }, {}, null, { "of": 2 }, { "of": 9 }]);
        for vs in [
            json!([]),
            json!([{ "id": 1, "name": "a" }, { "id": "1", "name": "b" }, { "name": "none" }, { "id": null, "name": "null" }, { "id": 1, "name": "z" }]),
            json!([{ "id": 1, "name": "a" }, null, { "id": 2, "name": "after" }]),
            json!([null, { "id": 1, "name": "a" }]),
            json!([[], "text", { "id": 1, "name": "a" }]),
        ] {
            let (vs, xs) = (vs.to_string(), xs.to_string());
            let data = HashMap::from([("vs", &*vs), ("xs", &*xs)]);
            let made = |a, b| Template::read(&html(a, b)).unwrap().render(&data, &|_| None, &HashMap::new(), None);
            assert_eq!(made(&v, &x), made(&x, &v), "{vs}");
        }
    }

    /// The last of a name given twice counts, in a small object and in a large one; a number's name comes first.
    #[test]
    fn objects_are_javascripts() {
        let html = serde_json::json!({ "resources": { "o": {} }, "helpers": [], "body": [
            ["t", [".", [".", ["$", "$r"], "o"], "a"], "?"], " ", ["t", ["f", "Object.keys", [".", ["$", "$r"], "o"]], "?"],
        ] });
        let t = Template::read(&html).unwrap();
        let write = |o: &str| t.render(&HashMap::from([("o", o)]), &|_| None, &HashMap::new(), Some(&jiff::tz::TimeZone::UTC));
        assert_eq!(write(r#"{"b":0,"a":1,"10":0,"a":2,"9":0}"#), "2 9,10,b,a");
        let many: String = (0..30).map(|i| format!("\"k{i}\":{i},")).collect();
        assert!(write(&format!("{{\"a\":1,{many}\"a\":2}}")).starts_with("2 "));
    }

    /// sinter-markdown's documents (tests/fixtures/markdown) as HTML, through its template for servers. `UPDATE=1` writes them
    /// anew; packages/sinter-markdown/test/server.test.ts makes the trees, and holds the HTML against what the browser makes.
    #[test]
    fn markdown_is_written() {
        let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/markdown");
        let part = concat!(env!("CARGO_MANIFEST_DIR"), "/../sinter-markdown/sinter/components/internal/md-view.server.json");
        // (not in the published crate)
        let Ok(part) = std::fs::read_to_string(part) else { return };
        let part: Json = serde_json::from_str(&part).unwrap();
        let html = serde_json::json!({ "resources": { "doc": {} }, "helpers": [], "parts": part["parts"], "body": [["cmp", ["$", "$r"], part["body"]]] });
        for f in std::fs::read_dir(dir).unwrap().map(|e| e.unwrap().path()).filter(|p| p.extension().is_some_and(|x| x == "json")) {
            let tree: Json = serde_json::from_str(&std::fs::read_to_string(&f).unwrap()).unwrap();
            let (out, at) = (written(html.clone(), tree, "doc"), f.with_extension("html"));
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
