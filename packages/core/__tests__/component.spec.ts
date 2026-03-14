import { describe, it, expect, beforeEach } from 'vitest';
import type { ReadonlyXSignal, XSignal } from '../src/signal.js';
import { el, text, each } from '../src/h.js';
import { $ } from '../src/signal.js';
import { component, __resetComponentRegistry } from '../src/component.js';

const nextTick = () => new Promise<void>(resolve => queueMicrotask(() => resolve()));

type CapturedProps = {
    count?: ReadonlyXSignal<number> | undefined;
    flag?: ReadonlyXSignal<boolean> | undefined;
    data?: ReadonlyXSignal<Record<string, unknown> | null> | undefined;
};

const capturedProps: CapturedProps = {};
let capturedList: XSignal<string[]> | null = null;

function ensurePropComponent(): void {
    if (customElements.get('x-prop-spec')) return;
    component('x-prop-spec', {
        props: { count: Number, flag: Boolean, data: Object },
        shadow: false,
        setup(props) {
            capturedProps.count = props.count;
            capturedProps.flag = props.flag;
            capturedProps.data = props.data;
            return el('div');
        },
    });
}

function ensureEachComponent(): void {
    if (customElements.get('x-each-spec')) return;
    component('x-each-spec', {
        shadow: false,
        setup() {
            const items = $(['alpha', 'beta']);
            capturedList = items;
            return el('ul', each(items, (item, idx) => el('li', { key: idx }, text(item))));
        },
    });
}

describe('component props + lists', () => {
    beforeEach(() => {
        document.body.innerHTML = '';
        __resetComponentRegistry();
        capturedProps.count = undefined;
        capturedProps.flag = undefined;
        capturedProps.data = undefined;
        capturedList = null;
    });

    it('maps attributes onto typed prop signals with coercion', async () => {
        ensurePropComponent();
        const host = document.createElement('x-prop-spec');
        document.body.appendChild(host);

        expect(capturedProps.count?.peek()).toBe(0);
        expect(capturedProps.flag?.peek()).toBe(false);
        expect(capturedProps.data?.peek()).toBeNull();

        host.setAttribute('count', '42');
        host.setAttribute('flag', 'false');
        host.setAttribute('data', '{"kind":"test"}');
        await nextTick();

        expect(capturedProps.count?.peek()).toBe(42);
        expect(capturedProps.flag?.peek()).toBe(false);
        expect(capturedProps.data?.peek()).toEqual({ kind: 'test' });

        host.setAttribute('flag', 'true');
        await nextTick();
        expect(capturedProps.flag?.peek()).toBe(true);
    });

    it('re-renders each() lists when backing signal updates', async () => {
        ensureEachComponent();
        const host = document.createElement('x-each-spec');
        document.body.appendChild(host);

        const liTexts = () => Array.from(host.querySelectorAll('li')).map(li => li.textContent);

        expect(liTexts()).toEqual(['alpha', 'beta']);

        capturedList?.set(['beta', 'gamma']);
        await nextTick();

        expect(liTexts()).toEqual(['beta', 'gamma']);

        capturedList?.set([]);
        await nextTick();

        expect(liTexts()).toEqual([]);
    });
});
