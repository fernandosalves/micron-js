/**
 * micron — WASM Reactive Core TypeScript fallback
 *
 * Pure TypeScript implementation of the same interface as `lib.rs`.
 * Used automatically when the WASM module fails to load (no HTTPS, older env).
 * Semantically identical; performance profile is pure JS (V8 JIT).
 */

export class ReactiveCore {
    private _signals  = new Map<number, { id: number; version: number; subscribers: Set<number>; deps: Set<number> }>();
    private _effects  = new Map<number, { id: number; dirty: boolean; level: number; deps: Set<number>; subs: Set<number> }>();
    private _nextId   = 1;
    private _tracking: number[] = [];
    private _dirty    = new Set<number>();

    create_signal(): number {
        const id = this._nextId++;
        this._signals.set(id, { id, version: 0, subscribers: new Set(), deps: new Set() });
        return id;
    }

    notify(signalId: number): void {
        const sig = this._signals.get(signalId);
        if (!sig) return;
        sig.version++;
        for (const sub of sig.subscribers) this._markDirty(sub);
    }

    track(signalId: number): void {
        const effectId = this._tracking.at(-1);
        if (!effectId) return;
        this._signals.get(signalId)?.subscribers.add(effectId);
        this._effects.get(effectId)?.deps.add(signalId);
    }

    create_effect(): number {
        const id = this._nextId++;
        this._effects.set(id, { id, dirty: true, level: 0, deps: new Set(), subs: new Set() });
        return id;
    }

    push_tracking(effectId: number): void { this._tracking.push(effectId); }
    pop_tracking():                  void { this._tracking.pop(); }

    clear_effect_deps(effectId: number): void {
        const fx = this._effects.get(effectId);
        if (!fx) return;
        for (const dep of fx.deps) this._signals.get(dep)?.subscribers.delete(effectId);
        fx.deps.clear();
        fx.dirty = false;
    }

    next_dirty(): number {
        if (this._dirty.size === 0) return 0;
        const sorted = Array.from(this._dirty).sort(
            (a, b) => (this._effects.get(a)?.level ?? 0) - (this._effects.get(b)?.level ?? 0),
        );
        const id = sorted[0];
        this._dirty.delete(id);
        return id;
    }

    drop_signal(signalId: number): void {
        const sig = this._signals.get(signalId);
        if (!sig) return;
        for (const sub of sig.subscribers) this._effects.get(sub)?.deps.delete(signalId);
        this._signals.delete(signalId);
    }

    drop_effect(effectId: number): void {
        const fx = this._effects.get(effectId);
        if (!fx) return;
        for (const dep of fx.deps) this._signals.get(dep)?.subscribers.delete(effectId);
        this._effects.delete(effectId);
    }

    signal_count(): number { return this._signals.size; }
    effect_count(): number { return this._effects.size; }

    private _markDirty(effectId: number): void {
        const fx = this._effects.get(effectId);
        if (fx && !fx.dirty) { fx.dirty = true; this._dirty.add(effectId); }
    }
}

// ── Snapshot ───────────────────────────────────────────────────────────────────

export function snapshot(core: ReactiveCore): Uint8Array {
    const signals = (core as any)._signals as Map<number, any>;
    const parts: number[] = [];

    // Magic + version + counts
    parts.push(0x58, 0x53, 0x4E, 0x50); // "XSNP"
    const writeU32 = (v: number) => {
        parts.push(v & 0xFF, (v >> 8) & 0xFF, (v >> 16) & 0xFF, (v >> 24) & 0xFF);
    };

    writeU32(1);                    // version
    writeU32(signals.size);         // signal count
    writeU32((core as any)._effects.size); // effect count

    for (const sig of signals.values()) {
        writeU32(sig.id);
        writeU32(sig.version);
        writeU32(sig.subscribers.size);
        for (const sub of sig.subscribers) writeU32(sub);
    }

    return new Uint8Array(parts);
}

export function restore(data: Uint8Array): ReactiveCore {
    const core = new ReactiveCore();
    if (data.length < 16) return core;
    if (String.fromCharCode(...data.slice(0, 4)) !== 'XSNP') return core;

    const readU32 = (o: number) =>
        data[o] | (data[o+1] << 8) | (data[o+2] << 16) | (data[o+3] << 24);

    const sigCount = readU32(8);
    let offset = 16;

    for (let i = 0; i < sigCount; i++) {
        if (offset + 12 > data.length) break;
        const id      = readU32(offset);
        const version = readU32(offset + 4);
        const subCnt  = readU32(offset + 8);
        offset += 12;

        const subs = new Set<number>();
        for (let j = 0; j < subCnt; j++) {
            if (offset + 4 > data.length) break;
            subs.add(readU32(offset));
            offset += 4;
        }

        (core as any)._signals.set(id, { id, version, subscribers: subs, deps: new Set() });
        if (id >= (core as any)._nextId) (core as any)._nextId = id + 1;
    }

    return core;
}
