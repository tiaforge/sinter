//! Results of the build's helpers by their exact input, for whatever ran them: a worker ([`crate::Compute`]) or this process.
use bytes::Bytes;
use std::{
    collections::{BTreeMap, HashMap},
    sync::{Arc, Mutex, MutexGuard, PoisonError},
};

/// A job's exact input.
#[derive(PartialEq, Eq, Hash)]
pub(crate) struct Key {
    pub job: u32,
    pub inputs: Vec<Bytes>,
}

/// an entry's own memory beyond its bytes (the key's and result's headers, the map's and order's nodes), an estimate:
/// without it, many tiny entries would take several times the cache's size
const ENTRY: usize = 128;

impl Key {
    fn size(&self) -> usize {
        ENTRY + 4 + self.inputs.iter().map(Bytes::len).sum::<usize>()
    }
}

/// A lock whose holder panicked: none of these guards an invariant a panic could break halfway
pub(crate) fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Results by exact input, the least recently used evicted beyond `cap` bytes (inputs and results).
pub(crate) struct Cache {
    cap: usize,
    used: usize,
    tick: u64,
    map: HashMap<Arc<Key>, (Bytes, u64)>,
    order: BTreeMap<u64, Arc<Key>>,
}

impl Cache {
    pub fn new(cap: usize) -> Self {
        Self { cap, used: 0, tick: 0, map: HashMap::new(), order: BTreeMap::new() }
    }

    pub fn get(&mut self, k: &Key) -> Option<Bytes> {
        self.tick += 1;
        let tick = self.tick;
        let (v, t) = self.map.get_mut(k)?;
        let key = self.order.remove(t).expect("in order");
        *t = tick;
        self.order.insert(tick, key);
        Some(v.clone())
    }

    pub fn put(&mut self, k: Arc<Key>, v: Bytes) {
        let size = k.size() + v.len();
        if size > self.cap {
            return;
        }
        if let Some((old, t)) = self.map.remove(&k) {
            self.order.remove(&t);
            self.used -= k.size() + old.len();
        }
        self.tick += 1;
        self.order.insert(self.tick, k.clone());
        self.map.insert(k, (v, self.tick));
        self.used += size;
        while self.used > self.cap {
            let Some((_, old)) = self.order.pop_first() else { break };
            if let Some((v, _)) = self.map.remove(&old) {
                self.used -= old.size() + v.len();
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key(job: u32, s: &str) -> Arc<Key> {
        Arc::new(Key { job, inputs: vec![Bytes::from(s.to_string())] })
    }

    #[test]
    fn the_cache_evicts_the_least_recently_used() {
        // each entry: 128 of its own, 4 + 10 bytes of key, 10 of value
        let mut c = Cache::new(152 * 3);
        for k in ["aaaaaaaaaa", "bbbbbbbbbb", "cccccccccc"] {
            c.put(key(0, k), Bytes::from_static(b"0123456789"));
        }
        assert_eq!(c.used, 456);
        // `a` used: `b` is the least recent
        assert!(c.get(&key(0, "aaaaaaaaaa")).is_some());
        c.put(key(0, "dddddddddd"), Bytes::from_static(b"0123456789"));
        assert!(c.get(&key(0, "bbbbbbbbbb")).is_none());
        assert!(c.get(&key(0, "aaaaaaaaaa")).is_some() && c.get(&key(0, "cccccccccc")).is_some());
        assert!(c.get(&key(1, "aaaaaaaaaa")).is_none());
        assert_eq!(c.used, 456);
        // larger than the whole cache: not kept, nothing evicted
        c.put(key(0, "e"), Bytes::from(vec![b'x'; 400]));
        assert_eq!((c.map.len(), c.used), (3, 456));
        // the same key again: replaced
        c.put(key(0, "aaaaaaaaaa"), Bytes::from_static(b"01234"));
        assert_eq!((c.map.len(), c.used), (3, 451));
        // tiny entries: their own memory counted
        let mut c = Cache::new(1000);
        for k in 0..100 {
            c.put(key(0, &k.to_string()), Bytes::from_static(b"1"));
        }
        assert!(c.map.len() <= 1000 / ENTRY, "{}", c.map.len());
    }

    #[test]
    fn a_lock_whose_holder_panicked_is_used_again() {
        let m = Mutex::new(Cache::new(1000));
        let _ = std::thread::scope(|s| {
            s.spawn(|| {
                let _g = m.lock().unwrap();
                panic!("a panic with the lock held")
            })
            .join()
        });
        assert!(m.is_poisoned());
        lock(&m).put(key(0, "a"), Bytes::from_static(b"1"));
        assert!(lock(&m).get(&key(0, "a")).is_some());
    }
}
