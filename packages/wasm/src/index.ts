/**
 * micron — WASM module loader
 *
 * Tries to load the compiled WASM reactive core.
 * Falls back to the pure TypeScript implementation transparently.
 */

import { ReactiveCore as FallbackCore, snapshot as fbSnapshot, restore as fbRestore } from './fallback.js';

export type { ReactiveCore } from './fallback.js';

let _WasmCore: typeof FallbackCore | null = null;
let _wasmSnapshot: ((core: any) => Uint8Array) | null = null;
let _wasmRestore: ((data: Uint8Array) => any) | null = null;
let _wasmLoaded = false;
let _usingWasm = false;

/**
 * Load the WASM module. Call once at app startup (before creating any signals).
 * Safe to call multiple times — subsequent calls are no-ops.
 *
 * ```ts
 * import { loadWasm } from '@micron/wasm';
 * await loadWasm('/x-reactive-core_bg.wasm');
 * ```
 */
export async function loadWasm(wasmUrl?: string): Promise<boolean> {
    if (_wasmLoaded) return _usingWasm;

    try {
        const url = wasmUrl ?? new URL('./x_reactive_core_bg.wasm', import.meta.url).href;
        const mod = await import('./x_reactive_core.js' as string).catch(() => null);

        if (mod) {
            await mod.default(url);
            _WasmCore = mod.ReactiveCore;
            _wasmSnapshot = mod.snapshot;
            _wasmRestore = mod.restore;
            _usingWasm = true;
        }
    } catch {
        // WASM load failed — plain TS fallback
    }

    _wasmLoaded = true;
    return _usingWasm;
}

/**
 * Create a ReactiveCore instance.
 * Uses WASM if `loadWasm()` succeeded, otherwise the TS fallback.
 */
export function createReactiveCore(): FallbackCore {
    if (_WasmCore) return new _WasmCore() as unknown as FallbackCore;
    return new FallbackCore();
}

/** Serialize a reactive core to a binary snapshot (for SSR resumability). */
export function snapshot(core: FallbackCore): Uint8Array {
    if (_wasmSnapshot) return _wasmSnapshot(core);
    return fbSnapshot(core);
}

/** Restore a reactive core from a binary snapshot. */
export function restore(data: Uint8Array): FallbackCore {
    if (_wasmRestore) return _wasmRestore(data);
    return fbRestore(data);
}

export const isWasm = (): boolean => _usingWasm;
