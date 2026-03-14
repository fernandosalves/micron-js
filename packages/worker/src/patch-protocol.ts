/**
 * micron — DOM Patch Protocol
 *
 * A typed binary protocol for communicating DOM mutations from the RenderWorker
 * to the main thread DomPatcher. Patches are fixed-size records in a
 * SharedArrayBuffer ring buffer — zero serialization, zero allocation in the
 * hot path.
 *
 * Ring buffer layout:
 *   [0..3]   Int32  — write head (render worker advances)
 *   [4..7]   Int32  — read head  (main thread advances)
 *   [8..]    bytes  — patch records (RECORD_BYTES each)
 *
 * Patch record layout (32 bytes):
 *   [0]      u8     — PatchType
 *   [1]      u8     — flags
 *   [2..3]   u16    — string table index A (attr name / tag / property key)
 *   [4..7]   u32    — node ID
 *   [8..11]  u32    — parent node ID (for INSERT / MOVE)
 *   [12..15] u32    — ref node ID   (insertBefore anchor)
 *   [16..23] f64    — numeric payload (for SET_PROP with number / boolean)
 *   [24..27] u32    — string table index B (value / class name / style value)
 *   [28..31] u32    — reserved
 */

// ── Patch types ────────────────────────────────────────────────────────────────

export const enum PatchType {
    SET_TEXT   = 0x01,  // node.textContent = strings[strB]
    SET_ATTR   = 0x02,  // node.setAttribute(strings[strA], strings[strB])
    REMOVE_ATTR = 0x03, // node.removeAttribute(strings[strA])
    SET_PROP   = 0x04,  // node[strings[strA]] = payload | strings[strB]
    INSERT     = 0x05,  // parent.insertBefore(createElement(strings[strA]), ref)
    INSERT_TEXT = 0x06, // parent.insertBefore(createTextNode(strings[strB]), ref)
    REMOVE     = 0x07,  // node.remove()
    MOVE       = 0x08,  // parent.insertBefore(node, ref)
    SET_STYLE  = 0x09,  // node.style.setProperty(strings[strA], strings[strB])
    CLASS_ADD  = 0x0A,  // node.classList.add(strings[strA])
    CLASS_REM  = 0x0B,  // node.classList.remove(strings[strA])
    COMMIT     = 0x0C,  // flush marker — main thread reads up to here
    SET_STEXT  = 0x0D,  // SET_TEXT with signal-formatted numeric payload
    REF        = 0x0E,  // call ref callback for nodeId
}

// ── Record layout constants ────────────────────────────────────────────────────

export const RECORD_BYTES   = 32;
export const RING_HEADER    = 8;   // 2 × Int32 for heads
export const RING_CAPACITY  = 4096; // max pending records
export const RING_BYTES     = RING_HEADER + RING_CAPACITY * RECORD_BYTES;

// Field byte offsets within a record
export const OFF_TYPE     = 0;
export const OFF_FLAGS    = 1;
export const OFF_STR_A    = 2;   // u16 → string table index A
export const OFF_NODE_ID  = 4;   // u32
export const OFF_PARENT   = 8;   // u32
export const OFF_REF      = 12;  // u32
export const OFF_PAYLOAD  = 16;  // f64
export const OFF_STR_B    = 24;  // u32 → string table index B

// ── String table ───────────────────────────────────────────────────────────────
//
// Strings (attr names, tag names, text values) are stored in a separate
// SharedArrayBuffer segment. The table grows monotonically; both sides share
// the same SAB so index lookups are instant.
//
// Layout:
//   [0..3]   u32  — next free byte offset in string data
//   [4..7]   u32  — number of entries
//   [8..]    packed data:
//     per entry: [4-byte length u32][UTF-8 bytes...]

const STRING_TABLE_BYTES = 256 * 1024; // 256 KB

let _strSAB:  SharedArrayBuffer | null = null;
let _strMeta: Int32Array | null        = null;
let _strData: Uint8Array | null        = null;
const _strCache = new Map<string, number>(); // JS-side cache
const _idxCache = new Map<number, string>();  // reverse lookup

try {
    _strSAB  = new SharedArrayBuffer(STRING_TABLE_BYTES);
    _strMeta = new Int32Array(_strSAB, 0, 2);
    _strData = new Uint8Array(_strSAB, 8);
    // Reserve index 0 = empty string
    _internString('');
} catch { /* plain mode — use index map */ }

const _fallbackStrings: string[] = [''];
const _fallbackIndex = new Map<string, number>([['', 0]]);

export function internString(str: string): number {
    if (_strCache.has(str)) return _strCache.get(str)!;

    if (_strMeta && _strData) {
        const encoded = new TextEncoder().encode(str);
        const offset  = Atomics.add(_strMeta, 0, 4 + encoded.length);
        const idx     = Atomics.add(_strMeta, 1, 1);
        const view    = new DataView(_strSAB!, 8 + offset);
        view.setUint32(0, encoded.length, true);
        _strData.set(encoded, offset + 4);
        _strCache.set(str, idx);
        _idxCache.set(idx, str);
        return idx;
    }

    if (_fallbackIndex.has(str)) return _fallbackIndex.get(str)!;
    const idx = _fallbackStrings.length;
    _fallbackStrings.push(str);
    _fallbackIndex.set(str, idx);
    return idx;
}

export function lookupString(idx: number): string {
    if (_idxCache.has(idx)) return _idxCache.get(idx)!;

    if (_strData) {
        let offset = 0;
        let i      = 0;
        while (i < idx) {
            const len = new DataView(_strSAB!, 8 + offset).getUint32(0, true);
            offset += 4 + len;
            i++;
        }
        const len     = new DataView(_strSAB!, 8 + offset).getUint32(0, true);
        const decoded = new TextDecoder().decode(_strData.subarray(offset + 4, offset + 4 + len));
        _idxCache.set(idx, decoded);
        return decoded;
    }

    return _fallbackStrings[idx] ?? '';
}

function _internString(str: string): number { return internString(str); }

// ── Ring buffer ────────────────────────────────────────────────────────────────

export class PatchRingBuffer {
    private _sab:   SharedArrayBuffer;
    private _heads: Int32Array;
    private _data:  DataView;

    static create(): PatchRingBuffer {
        const sab = new SharedArrayBuffer(RING_BYTES);
        return new PatchRingBuffer(sab);
    }

    static fromSAB(sab: SharedArrayBuffer): PatchRingBuffer {
        return new PatchRingBuffer(sab);
    }

    constructor(sab: SharedArrayBuffer) {
        this._sab   = sab;
        this._heads = new Int32Array(sab, 0, 2);
        this._data  = new DataView(sab, RING_HEADER);
    }

    get sab(): SharedArrayBuffer { return this._sab; }

    // ── Writer (RenderWorker) ────────────────────────────────────────────────

    write(type: PatchType, opts: {
        nodeId?:   number;
        parentId?: number;
        refId?:    number;
        strA?:     string;
        strB?:     string;
        payload?:  number;
        flags?:    number;
    }): void {
        const write = Atomics.load(this._heads, 0);
        const read  = Atomics.load(this._heads, 1);

        // Spin if ring is full (write would lap read)
        while ((write - read + RING_CAPACITY) % RING_CAPACITY === RING_CAPACITY - 1) {
            // In a real implementation: yield to microtask or use Atomics.wait()
        }

        const base   = (write % RING_CAPACITY) * RECORD_BYTES;
        const d      = this._data;

        d.setUint8(base + OFF_TYPE,   type);
        d.setUint8(base + OFF_FLAGS,  opts.flags   ?? 0);
        d.setUint16(base + OFF_STR_A, opts.strA != null ? internString(opts.strA) : 0, true);
        d.setUint32(base + OFF_NODE_ID, opts.nodeId  ?? 0, true);
        d.setUint32(base + OFF_PARENT,  opts.parentId ?? 0, true);
        d.setUint32(base + OFF_REF,     opts.refId    ?? 0, true);
        d.setFloat64(base + OFF_PAYLOAD, opts.payload ?? 0, true);
        d.setUint32(base + OFF_STR_B,   opts.strB != null ? internString(opts.strB) : 0, true);

        Atomics.store(this._heads, 0, write + 1);
    }

    commit(): void {
        this.write(PatchType.COMMIT, {});
    }

    // ── Reader (Main Thread) ─────────────────────────────────────────────────

    hasData(): boolean {
        return Atomics.load(this._heads, 0) !== Atomics.load(this._heads, 1);
    }

    read(callback: (record: PatchRecord) => void): void {
        const write = Atomics.load(this._heads, 0);
        let   head  = Atomics.load(this._heads, 1);

        while (head !== write) {
            const base = (head % RING_CAPACITY) * RECORD_BYTES;
            const d    = this._data;

            const rec: PatchRecord = {
                type:     d.getUint8(base + OFF_TYPE),
                flags:    d.getUint8(base + OFF_FLAGS),
                strA:     lookupString(d.getUint16(base + OFF_STR_A, true)),
                nodeId:   d.getUint32(base + OFF_NODE_ID, true),
                parentId: d.getUint32(base + OFF_PARENT, true),
                refId:    d.getUint32(base + OFF_REF, true),
                payload:  d.getFloat64(base + OFF_PAYLOAD, true),
                strB:     lookupString(d.getUint32(base + OFF_STR_B, true)),
            };

            callback(rec);
            head++;

            if (rec.type === PatchType.COMMIT) break;
        }

        Atomics.store(this._heads, 1, head);
    }
}

// ── PatchRecord (for main-thread consumption) ──────────────────────────────────

export interface PatchRecord {
    type:     number;
    flags:    number;
    strA:     string;
    nodeId:   number;
    parentId: number;
    refId:    number;
    payload:  number;
    strB:     string;
}
