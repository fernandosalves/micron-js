/**
 * micron — WASM Reactive Core TypeScript fallback
 *
 * Pure TypeScript implementation of the same interface as `lib.rs`.
 * Used automatically when the WASM module fails to load (no HTTPS, older env).
 * Semantically identical; performance profile is pure JS (V8 JIT).
 */
export declare class ReactiveCore {
    private _signals;
    private _effects;
    private _nextId;
    private _tracking;
    private _dirty;
    create_signal(): number;
    notify(signalId: number): void;
    track(signalId: number): void;
    create_effect(): number;
    push_tracking(effectId: number): void;
    pop_tracking(): void;
    clear_effect_deps(effectId: number): void;
    next_dirty(): number;
    drop_signal(signalId: number): void;
    drop_effect(effectId: number): void;
    signal_count(): number;
    effect_count(): number;
    private _markDirty;
}
export declare function snapshot(core: ReactiveCore): Uint8Array;
export declare function restore(data: Uint8Array): ReactiveCore;
//# sourceMappingURL=fallback.d.ts.map