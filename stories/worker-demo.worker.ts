import { PatchRingBuffer, PatchType } from '../packages/worker/src/patch-protocol.js';

interface InitMsg {
    type: 'init';
    ringBuffer: SharedArrayBuffer;
    port: MessagePort;
}

interface MountMsg {
    type: 'mount';
    hostId: string;
    props: Record<string, unknown>;
}

interface PropMsg {
    type: 'prop';
    hostId: string;
    key: string;
    value: unknown;
}

type WorkerMsg = InitMsg | MountMsg | PropMsg | { type: 'unmount'; hostId: string };

interface WorkerMount {
    hostId: string;
    containerId: number;
    labelTextId: number;
    valueTextId: number;
    value: number;
}

let _ring: PatchRingBuffer;
let _port: MessagePort;
let _nextId = 1;
const _mounts = new Map<string, WorkerMount>();

function _emit(rec: Parameters<PatchRingBuffer['write']>[1]): void {
    _ring.write(rec.type!, rec as any);
}

function _mount(hostId: string, props: Record<string, unknown>): void {
    const containerId = _nextId++;
    const labelWrapId = _nextId++;
    const labelTextId = _nextId++;
    const valueWrapId = _nextId++;
    const valueTextId = _nextId++;

    const label = typeof props.label === 'string' ? props.label : 'Worker Counter';
    const value = typeof props.value === 'number' ? props.value : 0;

    _ring.write(PatchType.INSERT, { nodeId: containerId, parentId: 0, strA: 'div' });
    _ring.write(PatchType.CLASS_ADD, { nodeId: containerId, strA: 'worker-card' });

    _ring.write(PatchType.INSERT, { nodeId: labelWrapId, parentId: containerId, strA: 'div' });
    _ring.write(PatchType.CLASS_ADD, { nodeId: labelWrapId, strA: 'worker-card__label' });
    _ring.write(PatchType.INSERT_TEXT, { nodeId: labelTextId, parentId: labelWrapId, strB: label });

    _ring.write(PatchType.INSERT, { nodeId: valueWrapId, parentId: containerId, strA: 'div' });
    _ring.write(PatchType.CLASS_ADD, { nodeId: valueWrapId, strA: 'worker-card__value' });
    _ring.write(PatchType.INSERT_TEXT, { nodeId: valueTextId, parentId: valueWrapId, strB: String(value) });

    _ring.commit();
    _port.postMessage(null);

    _mounts.set(hostId, { hostId, containerId, labelTextId, valueTextId, value });
}

function _setProp(hostId: string, key: string, value: unknown): void {
    const mount = _mounts.get(hostId);
    if (!mount) return;

    if (key === 'value') {
        const num = typeof value === 'number' ? value : Number(value ?? 0);
        mount.value = num;
        _ring.write(PatchType.SET_TEXT, { nodeId: mount.valueTextId, strB: String(num) });
    } else if (key === 'label') {
        const label = typeof value === 'string' ? value : String(value ?? 'Worker Counter');
        _ring.write(PatchType.SET_TEXT, { nodeId: mount.labelTextId, strB: label });
    }

    _ring.commit();
    _port.postMessage(null);
}

self.addEventListener('message', (event: MessageEvent<WorkerMsg>) => {
    const msg = event.data;
    switch (msg.type) {
        case 'init': {
            _ring = PatchRingBuffer.fromSAB(msg.ringBuffer);
            _port = msg.port;
            (self as any).postMessage({ type: 'ready' });
            break;
        }
        case 'mount':
            _mount(msg.hostId, msg.props);
            break;
        case 'prop':
            _setProp(msg.hostId, msg.key, msg.value);
            break;
        case 'unmount':
            _mounts.delete(msg.hostId);
            break;
    }
});
