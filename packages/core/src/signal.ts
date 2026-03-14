/**
 * micron — Signal primitive
 *
 * Signals are plain callable functions with methods attached.
 * `count()` reads (tracked), `count.peek()` reads (untracked),
 * `count.set(n)` writes, `count.update(fn)` updates.
 *
 * Two backing modes (same public API):
 *  • SAB mode  — scalar slot in SharedArrayBuffer + Atomics (zero-copy cross-thread).
 *                Complex values: SAB holds a version counter; value stored locally.
 *  • Plain mode — pure JS closure fallback (no COOP/COEP headers required).
 */

import { Scheduler } from './scheduler.js';

// ── SharedArrayBuffer pool ─────────────────────────────────────────────────────
//
// Layout per signal slot (16 bytes):
//   [0..3]  Int32   — version counter  (seqlock: odd = writing, even = committed)
//   [4..7]  Int32   — type flags       (1=complex, 2=boolean, 4=null/undefined)
//   [8..15] Float64 — scalar payload   (number or boolean as 0/1)

const SLOT = 16;                  // bytes per slot
const SLOTS = 1024;                // initial pool capacity

let _sab: SharedArrayBuffer | null = null;
let _i32: Int32Array | null = null;
let _f64: Float64Array | null = null;
let _sabOk = false;
let _nextId = 0;

const _complex = new Map<number, unknown>(); // complex value store

const _forcePlain = typeof globalThis !== 'undefined'
    && Boolean((globalThis as any).__MICRON_FORCE_PLAIN_SIGNALS__);

if (_forcePlain) {
    delete (globalThis as any).__MICRON_FORCE_PLAIN_SIGNALS__;
} else {
    try {
        _sab = new SharedArrayBuffer(SLOT * SLOTS);
        _i32 = new Int32Array(_sab);
        _f64 = new Float64Array(_sab);
        _sabOk = true;
    } catch { /* COOP/COEP not set — plain mode */ }
}

function _alloc(): number { return _nextId++; }

const F_COMPLEX = 1, F_BOOL = 2, F_NULL = 4;

function _sabWrite(slot: number, value: unknown): void {
    const i32 = _i32!;
    const f64 = _f64!;
    const vi = (slot * SLOT) >> 2;   // Int32 index for version
    const fi = vi + 1;               // Int32 index for flags
    const di = (slot * SLOT) >> 3;   // Float64 index for data

    const v = Atomics.load(i32, vi);
    Atomics.store(i32, vi, v + 1);    // mark writing (odd)

    if (value === null || value === undefined) {
        Atomics.store(i32, fi, F_NULL | F_COMPLEX);
        _complex.set(slot, value);
    } else if (typeof value === 'boolean') {
        Atomics.store(i32, fi, F_BOOL);
        f64[di] = value ? 1 : 0;
    } else if (typeof value === 'number') {
        Atomics.store(i32, fi, 0);
        f64[di] = value;
    } else {
        Atomics.store(i32, fi, F_COMPLEX);
        _complex.set(slot, value);
    }

    Atomics.store(i32, vi, v + 2);    // mark committed (even)
}

function _sabRead<T>(slot: number): T {
    const i32 = _i32!;
    const f64 = _f64!;
    const vi = (slot * SLOT) >> 2;
    const fi = vi + 1;
    const di = (slot * SLOT) >> 3;

    // Seqlock read: spin if write in progress
    let v: number;
    do { v = Atomics.load(i32, vi); } while (v & 1);

    const flags = Atomics.load(i32, fi);
    if (flags & F_COMPLEX) return _complex.get(slot) as T;
    if (flags & F_NULL) return null as T;
    if (flags & F_BOOL) return (f64[di] !== 0) as unknown as T;
    return f64[di] as unknown as T;
}

// ── Tracking context ───────────────────────────────────────────────────────────

export interface SignalEffect {
    _deps: Set<XSignal<any>>;
    _run: () => void;
    _dispose: () => void;
}

let _activeEffect: SignalEffect | null = null;
let _batchDepth = 0;
const _batchQueue = new Set<SignalEffect>();

function _track(sig: XSignal<any>): void {
    if (_activeEffect) {
        sig._subscribers.add(_activeEffect);
        _activeEffect._deps.add(sig);
    }
}

function _notify(sig: XSignal<any>): void {
    for (const fx of sig._subscribers) {
        if (_batchDepth > 0) { _batchQueue.add(fx); }
        else { Scheduler.schedule(fx._run); }
    }
}

// ── Signal types ───────────────────────────────────────────────────────────────

export interface ReadonlyXSignal<T> {
    (): T;
    peek(): T;
    map<U>(fn: (v: T) => U): ReadonlyXSignal<U>;
    subscribe(fn: (v: T) => void): () => void;
    _subscribers: Set<SignalEffect>;
    readonly _id: number;
}

export interface XSignal<T> extends ReadonlyXSignal<T> {
    set(value: T): void;
    update(fn: (current: T) => T): void;
}

// ── $() — writable signal ──────────────────────────────────────────────────────

export function $<T>(initialValue: T): XSignal<T> {
    let _local = initialValue;
    const _subscribers = new Set<SignalEffect>();
    const _id = _alloc();
    const _slot = _id; // reuse id as SAB slot index

    if (_sabOk) _sabWrite(_slot, initialValue);

    function _read(): T {
        return _sabOk ? _sabRead<T>(_slot) : _local;
    }

    // The signal IS the getter function
    const sig = function (): T {
        _track(sig as unknown as XSignal<T>);
        return _read();
    } as unknown as XSignal<T>;

    (sig as any)._id = _id;
    (sig as any)._subscribers = _subscribers;

    sig.peek = (): T => _read();

    sig.set = (value: T): void => {
        _local = value;
        if (_sabOk) _sabWrite(_slot, value);
        _notify(sig);
    };

    sig.update = (fn: (v: T) => T): void => sig.set(fn(sig.peek()));

    sig.map = <U>(fn: (v: T) => U): ReadonlyXSignal<U> =>
        $computed(() => fn(sig()));

    sig.subscribe = (fn: (v: T) => void): (() => void) => {
        const fx = createEffect(() => fn(sig()));
        return () => fx._dispose();
    };

    return sig;
}

// ── $computed() — derived signal ──────────────────────────────────────────────

export function $computed<T>(getter: () => T): ReadonlyXSignal<T> {
    let _cache: T;
    let _dirty = true;
    let _cleanupDeps: (() => void) | null = null;
    const _subscribers = new Set<SignalEffect>();
    const _id = _alloc();

    function _invalidate(): void {
        _dirty = true;
        for (const fx of _subscribers) Scheduler.schedule(fx._run);
    }

    function _recompute(): T {
        _cleanupDeps?.();

        const trackerFx: SignalEffect = {
            _deps: new Set(),
            _run: _invalidate,
            _dispose() {
                for (const dep of trackerFx._deps) dep._subscribers.delete(trackerFx);
                trackerFx._deps.clear();
            },
        };

        _cleanupDeps = () => trackerFx._dispose();

        const prev = _activeEffect;
        _activeEffect = trackerFx;
        try {
            _cache = getter();
            _dirty = false;
        } finally {
            _activeEffect = prev;
        }
        return _cache;
    }

    const sig = function (): T {
        _track(sig as unknown as XSignal<T>);
        if (_dirty) _recompute();
        return _cache;
    } as unknown as ReadonlyXSignal<T>;

    (sig as any)._id = _id;
    (sig as any)._subscribers = _subscribers;

    sig.peek = (): T => { if (_dirty) _recompute(); return _cache; };

    sig.map = <U>(fn: (v: T) => U): ReadonlyXSignal<U> =>
        $computed(() => fn(sig()));

    sig.subscribe = (fn: (v: T) => void): (() => void) => {
        const fx = createEffect(() => fn(sig()));
        return () => fx._dispose();
    };

    return sig;
}

// ── createEffect() ─────────────────────────────────────────────────────────────

export function createEffect(fn: () => void): SignalEffect {
    const fx: SignalEffect = {
        _deps: new Set(),
        _run() {
            for (const dep of fx._deps) dep._subscribers.delete(fx);
            fx._deps.clear();
            const prev = _activeEffect;
            _activeEffect = fx;
            try { fn(); } finally { _activeEffect = prev; }
        },
        _dispose() {
            for (const dep of fx._deps) dep._subscribers.delete(fx);
            fx._deps.clear();
        },
    };
    fx._run();
    return fx;
}

// ── batch() ────────────────────────────────────────────────────────────────────

export function batch(fn: () => void): void {
    _batchDepth++;
    try { fn(); } finally {
        if (--_batchDepth === 0) {
            for (const fx of _batchQueue) Scheduler.schedule(fx._run);
            _batchQueue.clear();
        }
    }
}

// ── Utilities ──────────────────────────────────────────────────────────────────

export const sabAvailable = (): boolean => _sabOk;
export const sharedBuffer = (): SharedArrayBuffer | null => _sab;

/** Cross-thread version counter for a signal's SAB slot (-1 if no SAB). */
export function signalVersion(sig: XSignal<any>): number {
    if (!_sabOk || !_i32) return -1;
    const vi = ((sig as any)._id * SLOT) >> 2;
    return Atomics.load(_i32, vi);
}

/** Test-only: force plain JS mode even if SAB is available. */
export function __forcePlainSignalsForTests(): void {
    _sabOk = false;
    _sab = null;
    _i32 = null;
    _f64 = null;
    _complex.clear();
}
