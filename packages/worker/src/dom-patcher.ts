/**
 * micron — DomPatcher (main thread)
 *
 * Reads PatchRecords from the ring buffer and applies them to the real DOM.
 * This is the ONLY thing the main thread does for framework work — everything
 * else (template eval, signal tracking, effect scheduling) runs in the
 * RenderWorker.
 *
 * The patcher runs on a `requestAnimationFrame` loop and drains the ring
 * buffer each frame. For high-frequency updates, it can also be driven by
 * a `MessageChannel` postMessage from the worker (lower latency than rAF).
 */

import { PatchRingBuffer, PatchType, type PatchRecord } from './patch-protocol.js';

// ── Node registry ──────────────────────────────────────────────────────────────
// Maps stable numeric IDs (assigned by the RenderWorker) to real DOM nodes.

const _nodes = new Map<number, Node>();
const _refs  = new Map<number, (el: Element) => void>();

export function registerNode(id: number, node: Node): void {
    _nodes.set(id, node);
}

export function registerRef(id: number, callback: (el: Element) => void): void {
    _refs.set(id, callback);
}

function _node(id: number): Node | undefined { return _nodes.get(id); }

// ── Patcher ────────────────────────────────────────────────────────────────────

export class DomPatcher {
    private _ring:     PatchRingBuffer;
    private _rafId:    number = 0;
    private _running:  boolean = false;
    private _channel:  MessageChannel;

    constructor(ringBuffer: SharedArrayBuffer) {
        this._ring    = PatchRingBuffer.fromSAB(ringBuffer);
        this._channel = new MessageChannel();

        // Low-latency path: worker posts to port1 → port2 triggers drain
        this._channel.port2.onmessage = () => this._drain();
    }

    get workerPort(): MessagePort { return this._channel.port1; }

    start(): void {
        if (this._running) return;
        this._running = true;
        this._scheduleRaf();
    }

    stop(): void {
        this._running = false;
        if (this._rafId) cancelAnimationFrame(this._rafId);
        this._rafId = 0;
    }

    /** Drain synchronously — used in tests and SSR reconciliation. */
    drainSync(): void {
        this._drain();
    }

    private _scheduleRaf(): void {
        if (!this._running) return;
        this._rafId = requestAnimationFrame(() => {
            this._drain();
            this._scheduleRaf();
        });
    }

    private _drain(): void {
        this._ring.read(rec => this._apply(rec));
    }

    private _apply(rec: PatchRecord): void {
        switch (rec.type) {
            case PatchType.SET_TEXT: {
                const n = _node(rec.nodeId);
                if (n) n.textContent = rec.strB;
                break;
            }
            case PatchType.SET_STEXT: {
                const n = _node(rec.nodeId);
                if (n) n.textContent = String(rec.payload);
                break;
            }
            case PatchType.SET_ATTR: {
                const el = _node(rec.nodeId) as Element;
                if (el?.setAttribute) el.setAttribute(rec.strA, rec.strB);
                break;
            }
            case PatchType.REMOVE_ATTR: {
                const el = _node(rec.nodeId) as Element;
                if (el?.removeAttribute) el.removeAttribute(rec.strA);
                break;
            }
            case PatchType.SET_PROP: {
                const el = _node(rec.nodeId) as any;
                if (!el) break;
                // flags bit 0 = numeric payload, bit 1 = boolean
                const value = rec.flags & 1 ? rec.payload
                            : rec.flags & 2 ? rec.payload !== 0
                            : rec.strB;
                el[rec.strA] = value;
                break;
            }
            case PatchType.INSERT: {
                const parent = _node(rec.parentId) as Element;
                const ref    = rec.refId ? _node(rec.refId) ?? null : null;
                if (!parent) break;
                const child = document.createElement(rec.strA);
                (child as any).__xid = rec.nodeId;
                registerNode(rec.nodeId, child);
                parent.insertBefore(child, ref);
                break;
            }
            case PatchType.INSERT_TEXT: {
                const parent = _node(rec.parentId) as Element;
                const ref    = rec.refId ? _node(rec.refId) ?? null : null;
                if (!parent) break;
                const tn = document.createTextNode(rec.strB);
                registerNode(rec.nodeId, tn);
                parent.insertBefore(tn, ref);
                break;
            }
            case PatchType.REMOVE: {
                const n = _node(rec.nodeId);
                n?.parentNode?.removeChild(n);
                _nodes.delete(rec.nodeId);
                break;
            }
            case PatchType.MOVE: {
                const n      = _node(rec.nodeId);
                const parent = _node(rec.parentId) as Element;
                const ref    = rec.refId ? _node(rec.refId) ?? null : null;
                if (n && parent) parent.insertBefore(n, ref);
                break;
            }
            case PatchType.SET_STYLE: {
                const el = _node(rec.nodeId) as HTMLElement;
                if (el?.style) el.style.setProperty(rec.strA, rec.strB);
                break;
            }
            case PatchType.CLASS_ADD: {
                const el = _node(rec.nodeId) as Element;
                if (el?.classList) el.classList.add(rec.strA);
                break;
            }
            case PatchType.CLASS_REM: {
                const el = _node(rec.nodeId) as Element;
                if (el?.classList) el.classList.remove(rec.strA);
                break;
            }
            case PatchType.REF: {
                const el = _node(rec.nodeId) as Element;
                const cb = _refs.get(rec.nodeId);
                if (el && cb) cb(el);
                break;
            }
            case PatchType.COMMIT:
                // Flush marker — nothing to do; ring.read() already stopped here
                break;
        }
    }
}
