/**
 * micron — RenderWorker
 *
 * Runs inside a dedicated Web Worker. Owns the entire reactive runtime:
 * signal graph, effect scheduler, component tree evaluation, list reconciliation.
 *
 * Communicates with the main thread via:
 *  1. A SharedArrayBuffer PatchRingBuffer — zero-copy DOM patch records.
 *  2. A MessageChannel port — signals the main thread to drain the ring buffer
 *     (lower latency than waiting for rAF).
 *
 * Usage (main thread):
 * ```ts
 * const worker = new RenderWorker('/x-render-worker.js');
 * const patcher = new DomPatcher(worker.ringBuffer);
 * patcher.start();
 * worker.mount('x-counter', document.getElementById('app')!.id, { initial: 5 });
 * ```
 *
 * Usage (worker entry point — x-render-worker.ts):
 * ```ts
 * import { RenderWorkerRuntime } from '@micron/worker';
 * RenderWorkerRuntime.init();
 * ```
 */

import { PatchRingBuffer, PatchType, RING_BYTES } from './patch-protocol.js';

// ── Messages ───────────────────────────────────────────────────────────────────

export type MainToWorkerMsg =
    | { type: 'init'; ringBuffer: SharedArrayBuffer; port: MessagePort }
    | { type: 'mount'; componentTag: string; hostId: string; props: Record<string, unknown> }
    | { type: 'unmount'; hostId: string }
    | { type: 'prop'; hostId: string; key: string; value: unknown };

export type WorkerToMainMsg =
    | { type: 'ready' }
    | { type: 'error'; message: string; stack?: string };

// ── Main-thread-side handle ────────────────────────────────────────────────────

export class RenderWorker {
    private _worker: Worker;
    private _ring: SharedArrayBuffer;
    private _channel: MessageChannel;
    private _ready: Promise<void>;
    private _resolveReady!: () => void;

    constructor(workerUrl: string | URL) {
        this._ring = new SharedArrayBuffer(RING_BYTES);
        this._channel = new MessageChannel();

        this._ready = new Promise(res => { this._resolveReady = res; });

        this._worker = new Worker(workerUrl, { type: 'module' });
        this._worker.onmessage = (e: MessageEvent<WorkerToMainMsg>) => {
            if (e.data.type === 'ready') this._resolveReady();
        };

        // Transfer port2 to the worker so it can signal us to drain
        this._worker.postMessage(
            { type: 'init', ringBuffer: this._ring, port: this._channel.port2 } satisfies MainToWorkerMsg,
            [this._channel.port2],
        );
    }

    get ringBuffer(): SharedArrayBuffer { return this._ring; }
    get notifyPort(): MessagePort { return this._channel.port1; }
    get ready(): Promise<void> { return this._ready; }

    async mount(componentTag: string, hostId: string, props: Record<string, unknown> = {}): Promise<void> {
        await this._ready;
        this._worker.postMessage({ type: 'mount', componentTag, hostId, props } satisfies MainToWorkerMsg);
    }

    unmount(hostId: string): void {
        this._worker.postMessage({ type: 'unmount', hostId } satisfies MainToWorkerMsg);
    }

    setProp(hostId: string, key: string, value: unknown): void {
        this._worker.postMessage({ type: 'prop', hostId, key, value } satisfies MainToWorkerMsg);
    }

    terminate(): void { this._worker.terminate(); }
}

// ── Worker-side runtime ────────────────────────────────────────────────────────

export class RenderWorkerRuntime {
    private static _ring: PatchRingBuffer;
    private static _port: MessagePort;
    private static _mounts = new Map<string, MountedComponent>();
    private static _nodeId = 1;

    static init(): void {
        self.addEventListener('message', (e: MessageEvent<MainToWorkerMsg>) => {
            const msg = e.data;
            switch (msg.type) {
                case 'init':
                    this._ring = PatchRingBuffer.fromSAB(msg.ringBuffer);
                    this._port = msg.port;
                    (self as any).postMessage({ type: 'ready' } satisfies WorkerToMainMsg);
                    break;

                case 'mount':
                    this._mount(msg.componentTag, msg.hostId, msg.props);
                    break;

                case 'unmount':
                    this._unmount(msg.hostId);
                    break;

                case 'prop':
                    this._setProp(msg.hostId, msg.key, msg.value);
                    break;
            }
        });
    }

    private static _mount(tag: string, hostId: string, initialProps: Record<string, unknown>): void {
        const rootId = this._nodeId++;

        // Placeholder: emit INSERT patch for the root element
        this._ring.write(PatchType.INSERT, {
            nodeId: rootId,
            parentId: 0, // 0 = host (looked up by hostId on main thread)
            strA: tag,
        });

        // For each initial prop, emit SET_PROP patches
        for (const [key, value] of Object.entries(initialProps)) {
            if (typeof value === 'number') {
                this._ring.write(PatchType.SET_PROP, {
                    nodeId: rootId,
                    strA: key,
                    payload: value,
                    flags: 1,
                });
            } else if (typeof value === 'string') {
                this._ring.write(PatchType.SET_ATTR, {
                    nodeId: rootId,
                    strA: key,
                    strB: value,
                });
            }
        }

        this._ring.commit();
        this._port.postMessage(null); // wake main thread

        this._mounts.set(hostId, { tag, rootId, props: { ...initialProps } });
    }

    private static _unmount(hostId: string): void {
        const mount = this._mounts.get(hostId);
        if (!mount) return;
        this._ring.write(PatchType.REMOVE, { nodeId: mount.rootId });
        this._ring.commit();
        this._port.postMessage(null);
        this._mounts.delete(hostId);
    }

    private static _setProp(hostId: string, key: string, value: unknown): void {
        const mount = this._mounts.get(hostId);
        if (!mount) return;

        if (typeof value === 'number') {
            this._ring.write(PatchType.SET_PROP, {
                nodeId: mount.rootId,
                strA: key,
                payload: value,
                flags: 1,
            });
        } else if (typeof value === 'string') {
            this._ring.write(PatchType.SET_ATTR, {
                nodeId: mount.rootId,
                strA: key,
                strB: value,
            });
        }

        this._ring.commit();
        this._port.postMessage(null);
    }
}

interface MountedComponent {
    tag: string;
    rootId: number;
    props: Record<string, unknown>;
}
