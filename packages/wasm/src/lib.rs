/*!
 * micron — WASM Reactive Core
 *
 * Compiled to WebAssembly via `wasm-pack build --target web`.
 * This module owns the signal graph, topological scheduler, and subscription
 * tracking. The TypeScript layer calls into WASM for all hot-path reactive work.
 *
 * Build:
 *   cargo install wasm-pack
 *   wasm-pack build --target web --out-dir ../pkg
 */

use wasm_bindgen::prelude::*;
use std::collections::{HashMap, HashSet, VecDeque};

// ── Signal graph ───────────────────────────────────────────────────────────────

/// A node in the reactive graph.
#[derive(Debug, Clone)]
struct SignalNode {
    id:          u32,
    version:     u32,
    subscribers: HashSet<u32>, // effect / computed IDs
    deps:        HashSet<u32>, // upstream signal IDs (for computed)
}

/// An effect or computed node.
#[derive(Debug, Clone)]
struct EffectNode {
    id:       u32,
    dirty:    bool,
    level:    u32, // topological level for sorted flush
    deps:     HashSet<u32>,
    subs:     HashSet<u32>, // downstream effects
}

#[wasm_bindgen]
pub struct ReactiveCore {
    signals:      HashMap<u32, SignalNode>,
    effects:      HashMap<u32, EffectNode>,
    next_id:      u32,
    tracking:     Vec<u32>,    // stack of active effect IDs
    dirty_queue:  VecDeque<u32>,
    flush_gen:    u32,
}

#[wasm_bindgen]
impl ReactiveCore {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self {
            signals:     HashMap::new(),
            effects:     HashMap::new(),
            next_id:     1,
            tracking:    Vec::new(),
            dirty_queue: VecDeque::new(),
            flush_gen:   0,
        }
    }

    // ── Signal ops ─────────────────────────────────────────────────────────

    /// Allocate a new signal slot. Returns the signal ID.
    pub fn create_signal(&mut self) -> u32 {
        let id = self.next_id;
        self.next_id += 1;
        self.signals.insert(id, SignalNode {
            id,
            version:     0,
            subscribers: HashSet::new(),
            deps:        HashSet::new(),
        });
        id
    }

    /// Notify the graph that signal `id` has been written.
    /// Marks all downstream effects dirty and queues them for flush.
    pub fn notify(&mut self, signal_id: u32) {
        let subs: Vec<u32> = self.signals
            .get_mut(&signal_id)
            .map(|s| { s.version += 1; s.subscribers.iter().copied().collect() })
            .unwrap_or_default();

        for sub_id in subs {
            self._mark_dirty(sub_id);
        }
    }

    /// Track that the currently-active effect reads signal `id`.
    pub fn track(&mut self, signal_id: u32) {
        if let Some(&effect_id) = self.tracking.last() {
            if let Some(sig) = self.signals.get_mut(&signal_id) {
                sig.subscribers.insert(effect_id);
            }
            if let Some(fx) = self.effects.get_mut(&effect_id) {
                fx.deps.insert(signal_id);
            }
        }
    }

    // ── Effect ops ──────────────────────────────────────────────────────────

    /// Allocate a new effect node. Returns the effect ID.
    pub fn create_effect(&mut self) -> u32 {
        let id = self.next_id;
        self.next_id += 1;
        self.effects.insert(id, EffectNode {
            id,
            dirty: true,
            level: 0,
            deps:  HashSet::new(),
            subs:  HashSet::new(),
        });
        id
    }

    /// Push `effect_id` onto the tracking stack (before running the effect).
    pub fn push_tracking(&mut self, effect_id: u32) {
        self.tracking.push(effect_id);
    }

    /// Pop the tracking stack (after running the effect).
    pub fn pop_tracking(&mut self) {
        self.tracking.pop();
    }

    /// Remove all subscriptions for an effect (before re-running to avoid stale deps).
    pub fn clear_effect_deps(&mut self, effect_id: u32) {
        if let Some(fx) = self.effects.get(&effect_id).cloned() {
            for dep_id in &fx.deps {
                if let Some(sig) = self.signals.get_mut(dep_id) {
                    sig.subscribers.remove(&effect_id);
                }
            }
        }
        if let Some(fx) = self.effects.get_mut(&effect_id) {
            fx.deps.clear();
            fx.dirty = false;
        }
    }

    // ── Scheduler ───────────────────────────────────────────────────────────

    /// Returns the next dirty effect ID to run, or 0 if the queue is empty.
    /// Effects are returned in topological order (lowest level first).
    pub fn next_dirty(&mut self) -> u32 {
        // Topological sort: sort by level then dequeue
        let mut queue: Vec<u32> = self.dirty_queue.drain(..).collect();
        queue.sort_by_key(|id| self.effects.get(id).map(|fx| fx.level).unwrap_or(0));

        if queue.is_empty() { return 0; }

        let next = queue.remove(0);
        for id in queue { self.dirty_queue.push_back(id); }
        next
    }

    /// Drop a signal and remove all its subscriptions.
    pub fn drop_signal(&mut self, signal_id: u32) {
        if let Some(sig) = self.signals.remove(&signal_id) {
            for sub_id in &sig.subscribers {
                if let Some(fx) = self.effects.get_mut(sub_id) {
                    fx.deps.remove(&signal_id);
                }
            }
        }
    }

    /// Drop an effect and remove it from all signal subscriber sets.
    pub fn drop_effect(&mut self, effect_id: u32) {
        if let Some(fx) = self.effects.remove(&effect_id) {
            for dep_id in &fx.deps {
                if let Some(sig) = self.signals.get_mut(dep_id) {
                    sig.subscribers.remove(&effect_id);
                }
            }
        }
    }

    /// Signal count (for diagnostics).
    pub fn signal_count(&self) -> u32 { self.signals.len() as u32 }

    /// Effect count (for diagnostics).
    pub fn effect_count(&self) -> u32 { self.effects.len() as u32 }

    // ── Private ─────────────────────────────────────────────────────────────

    fn _mark_dirty(&mut self, effect_id: u32) {
        if let Some(fx) = self.effects.get_mut(&effect_id) {
            if !fx.dirty {
                fx.dirty = true;
                self.dirty_queue.push_back(effect_id);
            }
        }
    }
}

// ── Memory snapshot (resumability) ────────────────────────────────────────────

/// Serialize the full reactive state to a byte buffer for server→client handoff.
#[wasm_bindgen]
pub fn snapshot(core: &ReactiveCore) -> Vec<u8> {
    let mut buf = Vec::new();

    // Header: [magic u32][version u32][signal_count u32][effect_count u32]
    buf.extend_from_slice(b"XSNP");
    buf.extend_from_slice(&1u32.to_le_bytes());
    buf.extend_from_slice(&(core.signals.len() as u32).to_le_bytes());
    buf.extend_from_slice(&(core.effects.len() as u32).to_le_bytes());

    // Signal records: [id u32][version u32][subscriber_count u32][sub_ids...]
    for sig in core.signals.values() {
        buf.extend_from_slice(&sig.id.to_le_bytes());
        buf.extend_from_slice(&sig.version.to_le_bytes());
        buf.extend_from_slice(&(sig.subscribers.len() as u32).to_le_bytes());
        for &sub in &sig.subscribers {
            buf.extend_from_slice(&sub.to_le_bytes());
        }
    }

    buf
}

/// Restore the reactive graph from a snapshot produced by `snapshot()`.
#[wasm_bindgen]
pub fn restore(data: &[u8]) -> ReactiveCore {
    let mut core = ReactiveCore::new();
    if data.len() < 16 { return core; }
    if &data[0..4] != b"XSNP" { return core; }

    let signal_count = u32::from_le_bytes(data[8..12].try_into().unwrap_or_default()) as usize;
    let mut offset   = 16usize;

    for _ in 0..signal_count {
        if offset + 12 > data.len() { break; }
        let id      = u32::from_le_bytes(data[offset..offset+4].try_into().unwrap_or_default());
        let version = u32::from_le_bytes(data[offset+4..offset+8].try_into().unwrap_or_default());
        let sub_cnt = u32::from_le_bytes(data[offset+8..offset+12].try_into().unwrap_or_default()) as usize;
        offset += 12;

        let mut subs = HashSet::new();
        for _ in 0..sub_cnt {
            if offset + 4 > data.len() { break; }
            subs.insert(u32::from_le_bytes(data[offset..offset+4].try_into().unwrap_or_default()));
            offset += 4;
        }

        core.signals.insert(id, SignalNode { id, version, subscribers: subs, deps: HashSet::new() });
        if id >= core.next_id { core.next_id = id + 1; }
    }

    core
}
