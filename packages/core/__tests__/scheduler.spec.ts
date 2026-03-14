import { describe, it, expect, beforeEach } from 'vitest';
import { Scheduler } from '../src/scheduler.js';

const flushMicrotask = () => new Promise<void>(resolve => queueMicrotask(() => resolve()));

describe('Scheduler', () => {
    beforeEach(() => {
        Scheduler.flushSync();
    });

    it('batches tasks into a single microtask flush', async () => {
        const order: string[] = [];

        Scheduler.schedule(() => order.push('a'));
        Scheduler.schedule(() => order.push('b'));

        expect(order).toEqual([]);

        await flushMicrotask();

        expect(order).toEqual(['a', 'b']);
    });

    it('flushes immediately via flushSync()', () => {
        const order: string[] = [];

        Scheduler.schedule(() => order.push('immediate'));
        Scheduler.flushSync();

        expect(order).toEqual(['immediate']);
    });
});
