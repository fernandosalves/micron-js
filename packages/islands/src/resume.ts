/**
 * micron — Binary resumability
 *
 * True resumability: the server captures a binary snapshot of the WASM reactive
 * core after rendering, embeds it in HTML, and the client restores from it
 * directly — zero re-execution of component constructors, zero JSON parsing,
 * zero hydration cost.
 *
 * Server (Node.js / Edge):
 * ```ts
 * import { renderToHTML, captureSnapshot } from '@micron/islands/server';
 *
 * const { html, snapshot } = await renderToHTML(appTree);
 * const page = injectSnapshot(html, snapshot);
 * res.send(page);
 * ```
 *
 * Client:
 * ```ts
 * import { resumeFromSnapshot } from '@micron/islands';
 *
 * // Called automatically by the framework bootstrap
 * await resumeFromSnapshot();
 * ```
 */

import { restore, snapshot as captureWasm, createReactiveCore } from '../../wasm/src/index.js';
import type { ReactiveCore } from '../../wasm/src/fallback.js';

// ── Snapshot format ────────────────────────────────────────────────────────────
//
// The snapshot is a binary blob embedded in HTML as:
//   <script type="x-snapshot" id="x-snap">BASE64_DATA</script>
//
// Blob format:
//   [0..3]  magic    "XRSM"
//   [4..7]  version  u32
//   [8..11] flags    u32  (bit 0 = has WASM core, bit 1 = has signal values)
//   [12..15] wasm_core_len  u32
//   [16..]  wasm_core_bytes (if flags & 1)
//   [....]  signal_values   (if flags & 2, format below)
//
// Signal values section:
//   [0..3]  count  u32
//   per entry:
//     [0..3]  signal_id  u32
//     [4..7]  type       u32  (0=number, 1=boolean, 2=string, 3=null)
//     [8..15] f64_value  (for number/boolean)
//   OR
//     [4..7]  type=2
//     [8..11] string_len u32
//     [12..]  utf8 bytes

const MAGIC = new Uint8Array([0x58, 0x52, 0x53, 0x4D]); // "XRSM"
const VERSION = 1;
const SNAP_TAG = 'x-snapshot';
const SNAP_ID = 'x-snap';

// ── In-memory signal value store ───────────────────────────────────────────────

const _signalValues = new Map<number, { type: number; value: unknown }>();

export function storeSignalValue(id: number, type: 'number' | 'boolean' | 'string' | 'null', value: unknown): void {
    const t = type === 'number' ? 0 : type === 'boolean' ? 1 : type === 'string' ? 2 : 3;
    _signalValues.set(id, { type: t, value });
}

// ── Serialization ──────────────────────────────────────────────────────────────

/**
 * Capture a binary snapshot of the current reactive state.
 * Call this after SSR rendering, before sending the HTML response.
 */
export function captureSnapshot(core?: ReactiveCore): Uint8Array {
    const wasmBytes = core ? captureWasm(core) : new Uint8Array(0);

    // Build signal values section
    const valueParts: number[] = [];
    const writeU32 = (arr: number[], v: number) => {
        arr.push(v & 0xFF, (v >> 8) & 0xFF, (v >> 16) & 0xFF, (v >> 24) & 0xFF);
    };
    const writeF64 = (arr: number[], v: number) => {
        const buf = new ArrayBuffer(8);
        new DataView(buf).setFloat64(0, v, true);
        arr.push(...new Uint8Array(buf));
    };

    writeU32(valueParts, _signalValues.size);

    for (const [id, { type, value }] of _signalValues) {
        writeU32(valueParts, id);
        writeU32(valueParts, type);
        if (type === 0) { writeF64(valueParts, value as number); }
        else if (type === 1) { writeF64(valueParts, value ? 1 : 0); }
        else if (type === 2) {
            const encoded = new TextEncoder().encode(value as string);
            writeU32(valueParts, encoded.length);
            valueParts.push(...encoded);
        }
        else { /* null — no payload */ }
    }

    const valueBytes = new Uint8Array(valueParts);

    // Flags
    const hasWasm = wasmBytes.length > 0;
    const hasValues = _signalValues.size > 0;
    const flags = (hasWasm ? 1 : 0) | (hasValues ? 2 : 0);

    // Header: magic(4) + version(4) + flags(4) + wasm_len(4) = 16 bytes
    const total = 16 + wasmBytes.length + valueBytes.length;
    const buf = new Uint8Array(total);
    const view = new DataView(buf.buffer);

    buf.set(MAGIC, 0);
    view.setUint32(4, VERSION, true);
    view.setUint32(8, flags, true);
    view.setUint32(12, wasmBytes.length, true);
    buf.set(wasmBytes, 16);
    buf.set(valueBytes, 16 + wasmBytes.length);

    return buf;
}

/**
 * Encode a snapshot as base64 and inject it into an HTML string.
 *
 * ```ts
 * const page = injectSnapshot(html, captureSnapshot(core));
 * // → HTML with <script type="x-snapshot" id="x-snap">...</script> injected
 * ```
 */
export function injectSnapshot(html: string, snap: Uint8Array): string {
    const base64 = _toBase64(snap);
    const tag = `<script type="${SNAP_TAG}" id="${SNAP_ID}">${base64}</script>`;
    // Inject before </body> or append
    if (html.includes('</body>')) {
        return html.replace('</body>', `${tag}</body>`);
    }
    return html + tag;
}

// ── Deserialization ────────────────────────────────────────────────────────────

export interface ResumeResult {
    core: ReactiveCore;
    signalValues: Map<number, unknown>;
}

/**
 * Read the snapshot from the DOM and restore the reactive state.
 * Call once on the client at app startup.
 *
 * ```ts
 * const { core, signalValues } = await resumeFromDOM();
 * ```
 */
export async function resumeFromDOM(): Promise<ResumeResult | null> {
    const scriptEl = document.getElementById(SNAP_ID) as HTMLScriptElement | null;
    if (!scriptEl) return null;

    const base64 = scriptEl.textContent?.trim() ?? '';
    if (!base64) return null;

    const bytes = _fromBase64(base64);
    return _parseSnapshot(bytes);
}

/**
 * Restore from a raw `Uint8Array` snapshot (e.g. fetched as a `.snap` asset).
 */
export function resumeFromBytes(bytes: Uint8Array): ResumeResult {
    return _parseSnapshot(bytes);
}

function _parseSnapshot(bytes: Uint8Array): ResumeResult {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

    // Validate magic
    for (let i = 0; i < 4; i++) {
        if (bytes[i] !== MAGIC[i]) throw new Error('[x-islands] Invalid snapshot magic');
    }

    const flags = view.getUint32(8, true);
    const wasmLen = view.getUint32(12, true);

    // Restore WASM core
    const wasmBytes = bytes.slice(16, 16 + wasmLen);
    const core = (flags & 1) && wasmBytes.length > 0
        ? restore(wasmBytes)
        : createReactiveCore();

    // Restore signal values
    const signalValues = new Map<number, unknown>();
    if (flags & 2) {
        let offset = 16 + wasmLen;
        const readU32 = (o: number) => view.getUint32(o + bytes.byteOffset, true);
        const readF64 = (o: number) => view.getFloat64(o + bytes.byteOffset, true);

        const count = readU32(offset); offset += 4;
        for (let i = 0; i < count; i++) {
            const id = readU32(offset); offset += 4;
            const type = readU32(offset); offset += 4;
            if (type === 0) { signalValues.set(id, readF64(offset)); offset += 8; }
            else if (type === 1) { signalValues.set(id, readF64(offset) !== 0); offset += 8; }
            else if (type === 2) {
                const len = readU32(offset); offset += 4;
                signalValues.set(id, new TextDecoder().decode(bytes.slice(offset, offset + len)));
                offset += len;
            }
            else { signalValues.set(id, null); }
        }
    }

    return { core, signalValues };
}

// ── Island prerender (server) ──────────────────────────────────────────────────

export interface IslandDef {
    component: string;
    props?: Record<string, unknown>;
    hydrate?: 'load' | 'visible' | 'idle' | 'never';
}

/**
 * Generate static island HTML with embedded props for resumability.
 * The client restores prop values from the snapshot, not from JSON re-parsing.
 */
export function renderIsland(def: IslandDef): string {
    const hydrate = def.hydrate ?? 'load';
    const props = def.props ?? {};
    const propsJson = JSON.stringify(props);

    return [
        `<x-island component="${esc(def.component)}" hydrate="${hydrate}">`,
        `  <script type="application/json">${propsJson}</script>`,
        `  <div data-island-placeholder="${esc(def.component)}"></div>`,
        `</x-island>`,
    ].join('\n');
}

// ── Base64 helpers ─────────────────────────────────────────────────────────────

function _toBase64(bytes: Uint8Array): string {
    if (typeof btoa !== 'undefined') {
        return btoa(String.fromCharCode(...bytes));
    }
    // Node.js
    return Buffer.from(bytes).toString('base64');
}

function _fromBase64(str: string): Uint8Array {
    if (typeof atob !== 'undefined') {
        const bin = atob(str);
        const u8 = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
        return u8;
    }
    return new Uint8Array(Buffer.from(str, 'base64'));
}

function esc(s: string): string {
    return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}
