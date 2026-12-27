//! The pages' own gzip ([`crate::Embed::gzip`]): a page's fixed parts are deflated once, when the layer is built, and
//! only the data is deflated per request.
//!
//! Each fixed part is deflated on its own and ends in a full flush: its deflate data ends on a byte boundary and
//! refers to nothing before it, so it can follow any deflate data that ends the same way. A response is the gzip
//! header, then the parts' stored deflate with each placeholder's data deflated between them (and flushed the same
//! way), then the last block and the trailer: the CRC-32 and the length of the whole page.
use bytes::Bytes;
use flate2::{Compress, Compression, FlushCompress, Status};
use std::cell::RefCell;

/// gzip's header: deflate, no name, no time, unknown OS
const HEADER: [u8; 10] = [0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 0xff];

/// A fixed part of a page: its bytes and their deflate, at the best level, ending in a full flush.
pub(crate) struct Part {
    raw: Bytes,
    gz: Bytes,
}

/// A page's parts (the HTML between its placeholders), deflated.
pub(crate) struct Page {
    /// the gzip header and the first part: the response's first chunk
    pub first: Bytes,
    parts: Vec<Part>,
}

impl Page {
    pub fn new(parts: &[Bytes]) -> Self {
        let parts: Vec<Part> = parts
            .iter()
            .map(|raw| {
                let mut c = Compress::new(Compression::best(), false);
                let mut gz = Vec::with_capacity(raw.len() / 3 + 64);
                deflate(&mut c, raw, &mut gz, FlushCompress::Full);
                Part { raw: raw.clone(), gz: gz.into() }
            })
            .collect();
        let mut first = HEADER.to_vec();
        first.extend_from_slice(&parts[0].gz);
        Page { first: first.into(), parts }
    }

    /// the number of parts (one more than the page's placeholders)
    pub fn len(&self) -> usize {
        self.parts.len()
    }
}

thread_local! {
    /// compressors, reset and kept: a new one allocates and clears a few hundred kB
    static POOL: RefCell<Vec<Compress>> = const { RefCell::new(Vec::new()) };
}
/// the compressors a thread keeps
const POOL_MAX: usize = 16;

/// The level for a response's own data, deflated per request: level 2 costs a few percent more bytes than the default
/// (6) and leaves the CPU for more pages; the fixed parts, deflated once, keep the best level.
const DATA_LEVEL: u32 = 2;

fn compressor() -> Compress {
    POOL.with(|p| p.borrow_mut().pop()).unwrap_or_else(|| Compress::new(Compression::new(DATA_LEVEL), false))
}
fn keep(mut c: Compress) {
    c.reset();
    POOL.with(|p| {
        let mut p = p.borrow_mut();
        if p.len() < POOL_MAX {
            p.push(c);
        }
    });
}

/// One response's deflate after its first chunk ([`Page::first`]).
pub(crate) struct Writer {
    c: Option<Compress>,
    out: Vec<u8>,
    crc: crc32fast::Hasher,
    len: u32,
    /// data deflated since the last flush
    dirty: bool,
}

impl Writer {
    pub fn new(page: &Page) -> Self {
        let c = compressor();
        let mut crc = crc32fast::Hasher::new();
        crc.update(&page.parts[0].raw);
        Writer { c: Some(c), out: Vec::new(), crc, len: page.parts[0].raw.len() as u32, dirty: false }
    }

    /// bytes of this response only (a placeholder's data, the error text)
    pub fn data(&mut self, b: &[u8]) {
        if b.is_empty() {
            return;
        }
        self.crc.update(b);
        self.len = self.len.wrapping_add(b.len() as u32);
        deflate(self.c.as_mut().unwrap(), b, &mut self.out, FlushCompress::None);
        self.dirty = true;
    }

    /// the page's part `k`, deflated already
    pub fn part(&mut self, page: &Page, k: usize) {
        self.flush();
        let p = &page.parts[k];
        self.out.extend_from_slice(&p.gz);
        self.crc.update(&p.raw);
        self.len = self.len.wrapping_add(p.raw.len() as u32);
    }

    /// what is ready to send: everything written so far, byte-aligned
    pub fn take(&mut self) -> Bytes {
        self.flush();
        std::mem::take(&mut self.out).into()
    }

    /// the rest of the response: the last block and the trailer
    pub fn finish(mut self) -> Bytes {
        let mut c = self.c.take().unwrap();
        deflate(&mut c, &[], &mut self.out, FlushCompress::Finish);
        self.out.extend_from_slice(&self.crc.clone().finalize().to_le_bytes());
        self.out.extend_from_slice(&self.len.to_le_bytes());
        keep(c);
        std::mem::take(&mut self.out).into()
    }

    fn flush(&mut self) {
        if self.dirty {
            deflate(self.c.as_mut().unwrap(), &[], &mut self.out, FlushCompress::Full);
            self.dirty = false;
        }
    }
}

/// Deflates all of `input` into `out`, then `flush`.
fn deflate(c: &mut Compress, input: &[u8], out: &mut Vec<u8>, flush: FlushCompress) {
    let mut at = 0;
    loop {
        out.reserve(input.len() - at + 64);
        let before = c.total_in();
        let status = c.compress_vec(&input[at..], out, flush).expect("deflate");
        at += (c.total_in() - before) as usize;
        let done = match flush {
            FlushCompress::Finish => status == Status::StreamEnd,
            // all the input taken, and room left in the output: nothing more to write
            _ => at == input.len() && out.len() < out.capacity(),
        };
        if done {
            return;
        }
    }
}

/// A whole page, at the level of a response's own data.
#[cfg(feature = "compute")]
pub(crate) fn whole(html: &[u8]) -> Bytes {
    let mut c = compressor();
    let mut out = Vec::with_capacity(html.len() / 6 + 64);
    out.extend_from_slice(&HEADER);
    deflate(&mut c, html, &mut out, FlushCompress::Finish);
    out.extend_from_slice(&crc32fast::hash(html).to_le_bytes());
    out.extend_from_slice(&(html.len() as u32).to_le_bytes());
    keep(c);
    out.into()
}

/// Whether `Accept-Encoding` accepts gzip: `gzip` (or `x-gzip`), else `*`, with a weight above zero.
pub(crate) fn accepted(h: &http::HeaderMap) -> bool {
    let mut star = None;
    for v in h.get_all(http::header::ACCEPT_ENCODING).iter().filter_map(|v| v.to_str().ok()) {
        for item in v.split(',') {
            let mut it = item.split(';');
            let name = it.next().unwrap_or("").trim().to_ascii_lowercase();
            let q = it
                .filter_map(|p| p.trim().strip_prefix("q=").or_else(|| p.trim().strip_prefix("Q=")))
                .find_map(|q| q.trim().parse::<f32>().ok())
                .unwrap_or(1.0);
            match name.as_str() {
                "gzip" | "x-gzip" => return q > 0.0,
                "*" => star = Some(q > 0.0),
                _ => {}
            }
        }
    }
    star.unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    fn gunzip(b: &[u8]) -> Vec<u8> {
        let mut out = Vec::new();
        flate2::read::GzDecoder::new(b).read_to_end(&mut out).unwrap();
        out
    }

    #[test]
    fn parts_and_data_make_one_gzip_stream() {
        let parts: Vec<Bytes> = ["<html><head>", "</script><script>", "</script></head><body>rest</body></html>"]
            .iter()
            .map(|s| Bytes::from(s.repeat(50)))
            .collect();
        let page = Page::new(&parts);
        let data = ["{\"a\":1}", ""];
        let mut w = Writer::new(&page);
        let mut out = page.first.to_vec();
        for (k, d) in data.iter().enumerate() {
            w.data(d.as_bytes());
            w.part(&page, k + 1);
            out.extend_from_slice(&w.take());
        }
        out.extend_from_slice(&w.finish());
        let want: Vec<u8> = [&parts[0][..], data[0].as_bytes(), &parts[1][..], &parts[2][..]].concat();
        assert_eq!(gunzip(&out), want);
        // a compressor from the pool, for a page without placeholders
        let one = Page::new(&parts[..1]);
        let out = [&one.first[..], &Writer::new(&one).finish()[..]].concat();
        assert_eq!(gunzip(&out), &parts[0][..]);
    }

    #[test]
    fn data_larger_than_any_buffer() {
        let parts = [Bytes::from_static(b"<a>"), Bytes::from_static(b"<b>")];
        let page = Page::new(&parts);
        let big: Vec<u8> = (0..3_000_000u32).map(|i| (i.wrapping_mul(2_654_435_761) >> 24) as u8).collect();
        let mut w = Writer::new(&page);
        w.data(&big);
        w.part(&page, 1);
        let out = [&page.first[..], &w.take()[..], &w.finish()[..]].concat();
        assert_eq!(gunzip(&out), [&b"<a>"[..], &big, b"<b>"].concat());
    }

    #[test]
    fn accept_encoding() {
        let h = |v: &str| {
            let mut h = http::HeaderMap::new();
            h.insert(http::header::ACCEPT_ENCODING, v.parse().unwrap());
            h
        };
        for (v, want) in [
            ("gzip, deflate, br, zstd", true),
            ("br;q=1.0, GZIP;q=0.5", true),
            ("x-gzip", true),
            ("gzip;q=0", false),
            ("gzip; q=0.0, *", false),
            ("identity", false),
            ("br", false),
            ("*", true),
            ("*;q=0", false),
            ("", false),
        ] {
            assert_eq!(accepted(&h(v)), want, "{v}");
        }
        assert!(!accepted(&http::HeaderMap::new()));
    }
}
