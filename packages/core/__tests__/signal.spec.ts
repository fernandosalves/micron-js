import { describe, it, expect, beforeEach } from 'vitest';
import { $, sabAvailable, __forcePlainSignalsForTests } from '../src/signal.js';

const nextTick = () => new Promise<void>(resolve => queueMicrotask(() => resolve()));

describe('signals — SAB fallback', () => {
    beforeEach(() => {
        __forcePlainSignalsForTests();
    });

    it('disables SAB mode when forced', () => {
        expect(sabAvailable()).toBe(false);
    });

    it('still propagates updates when SAB is unavailable', async () => {
        const count = $(0);
        count.set(5);
        expect(count()).toBe(5);

        count.update(n => n + 1);
        await nextTick();
        expect(count()).toBe(6);
    });
});
