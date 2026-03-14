import type { Meta, StoryObj } from '@storybook/html';
import { $, $computed, createEffect, batch, sabAvailable, signalVersion } from '../packages/core/src/signal.js';
import { Scheduler } from '../packages/core/src/scheduler.js';

const STYLES = `
* { box-sizing: border-box; }
body, :host { font-family: system-ui, sans-serif; margin: 0; }
.demo { max-width: 700px; display: flex; flex-direction: column; gap: 1.5rem; padding: 1.5rem; }
.card { border: 1px solid #e2e8f0; border-radius: 10px; overflow: hidden; background: white; }
.card-header { background: linear-gradient(135deg,#0f172a,#1e293b); color: white; padding: .7rem 1rem; display: flex; align-items: center; justify-content: space-between; }
.card-header h3 { margin: 0; font-size: .95rem; letter-spacing: .01em; }
.badge { font-size: .68rem; font-weight: 700; padding: .15rem .55rem; border-radius: 4px; text-transform: uppercase; letter-spacing: .06em; }
.badge-green  { background: #16a34a; }
.badge-orange { background: #ea580c; }
.badge-blue   { background: #2563eb; }
.badge-violet { background: #7c3aed; }
.card-body { padding: 1rem 1.2rem; }
.row { display: flex; align-items: center; gap: .75rem; flex-wrap: wrap; margin-bottom: .75rem; }
.val { font-family: monospace; font-size: 1.6rem; font-weight: 700; color: #4f46e5; min-width: 3.5rem; text-align: center; }
.small-val { font-family: monospace; font-size: .85rem; color: #64748b; padding: .2rem .5rem; background: #f1f5f9; border-radius: 4px; }
button { background: #4f46e5; color: white; border: none; border-radius: 6px; padding: .4rem .9rem; font-size: .85rem; cursor: pointer; font-weight: 500; transition: background .15s; }
button:hover { background: #4338ca; }
button.danger { background: #dc2626; }
button.danger:hover { background: #b91c1c; }
button.secondary { background: #e2e8f0; color: #334155; }
button.secondary:hover { background: #cbd5e1; }
.log { background: #0f172a; color: #94a3b8; font-family: monospace; font-size: .78rem; border-radius: 8px; padding: .75rem 1rem; min-height: 60px; max-height: 160px; overflow-y: auto; line-height: 1.7; }
.log .ts   { color: #475569; margin-right: .5rem; }
.log .ev   { color: #86efac; }
.log .num  { color: #fbbf24; }
.divider { border-top: 1px solid #f1f5f9; margin: .75rem 0; }
.label { font-size: .78rem; font-weight: 600; color: #64748b; text-transform: uppercase; letter-spacing: .05em; margin-bottom: .35rem; }
.grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 1rem; }
`;

function log(el: HTMLElement, event: string, value: unknown): void {
    const ts = new Date().toLocaleTimeString('en', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const line = document.createElement('div');
    line.innerHTML = `<span class="ts">${ts}</span><span class="ev">${event}</span> → <span class="num">${JSON.stringify(value)}</span>`;
    el.appendChild(line);
    el.scrollTop = el.scrollHeight;
}

// ── Story 1 — Basic counter ────────────────────────────────────────────────────

export function BasicSignal(): HTMLElement {
    const wrap = document.createElement('div');
    wrap.innerHTML = `<style>${STYLES}</style>`;
    const demo = document.createElement('div');
    demo.className = 'demo';
    wrap.appendChild(demo);

    // SAB status card
    const sabCard = document.createElement('div');
    sabCard.className = 'card';
    const sabOk = sabAvailable();
    sabCard.innerHTML = `
        <div class="card-header">
            <h3>SharedArrayBuffer availability</h3>
            <span class="badge ${sabOk ? 'badge-green' : 'badge-orange'}">${sabOk ? 'SAB active' : 'JS fallback'}</span>
        </div>
        <div class="card-body">
            <p style="margin:0;font-size:.85rem;color:#475569">
                ${sabOk
                    ? '✅ <code>SharedArrayBuffer</code> is available. Scalar signal values are stored with <code>Atomics.store()</code> — zero-copy, readable by workers without <code>postMessage</code>.'
                    : '⚠️ <code>SharedArrayBuffer</code> unavailable (COOP/COEP headers not set). Using pure JS closure fallback — same API, same semantics, V8 GC backing.'}
            </p>
        </div>
    `;
    demo.appendChild(sabCard);

    // Counter card
    const count = $(0);
    const doubled = $computed(() => count() * 2);
    const isEven  = $computed(() => count() % 2 === 0);

    const card = document.createElement('div');
    card.className = 'card';
    card.innerHTML = `
        <div class="card-header">
            <h3>$() — Writable signal &nbsp;·&nbsp; $computed() — Derived signal</h3>
            <span class="badge badge-blue">live</span>
        </div>
        <div class="card-body">
            <div class="label">count</div>
            <div class="row">
                <div class="val" id="val-count">0</div>
                <button id="dec">−</button>
                <button id="inc">+</button>
                <button class="danger" id="reset">Reset</button>
            </div>
            <div class="divider"></div>
            <div class="grid2">
                <div>
                    <div class="label">$computed(() =&gt; count × 2)</div>
                    <div class="val" id="val-doubled" style="font-size:1.2rem">0</div>
                </div>
                <div>
                    <div class="label">$computed(() =&gt; count % 2 === 0)</div>
                    <div class="val" id="val-even" style="font-size:1.2rem">true</div>
                </div>
            </div>
            ${sabOk ? '<div class="divider"></div><div class="label">SAB version counter (advances on every write)</div><div class="small-val" id="val-version">v0</div>' : ''}
        </div>
    `;
    demo.appendChild(card);

    createEffect(() => {
        card.querySelector('#val-count')!.textContent = String(count());
        card.querySelector('#val-doubled')!.textContent = String(doubled());
        card.querySelector('#val-even')!.textContent = String(isEven());
        if (sabOk) {
            card.querySelector('#val-version')!.textContent = `v${signalVersion(count)}`;
        }
    });

    card.querySelector('#dec')!.addEventListener('click', () => count.update(n => n - 1));
    card.querySelector('#inc')!.addEventListener('click', () => count.update(n => n + 1));
    card.querySelector('#reset')!.addEventListener('click', () => count.set(0));

    return wrap;
}
BasicSignal.storyName = '1 · $() signal + $computed()';

// ── Story 2 — Batch updates ────────────────────────────────────────────────────

export function BatchUpdates(): HTMLElement {
    const wrap = document.createElement('div');
    wrap.innerHTML = `<style>${STYLES}</style>`;
    const demo = document.createElement('div');
    demo.className = 'demo';
    wrap.appendChild(demo);

    const x = $(0);
    const y = $(0);
    const z = $(0);
    const sum = $computed(() => x() + y() + z());

    let renderCount = 0;

    const card = document.createElement('div');
    card.className = 'card';
    card.innerHTML = `
        <div class="card-header">
            <h3>batch() — Single flush for multiple writes</h3>
            <span class="badge badge-violet">scheduler</span>
        </div>
        <div class="card-body">
            <p style="margin:0 0 .75rem;font-size:.85rem;color:#475569">
                <strong>Without batch</strong>: each <code>.set()</code> schedules a separate microtask flush —
                effects may see intermediate states.<br>
                <strong>With batch</strong>: all three writes flush together — effects see only the final state.
            </p>
            <div class="grid2" style="margin-bottom:.75rem">
                <div>
                    <div class="label">Signals</div>
                    <div class="row" style="gap:.5rem;flex-direction:column;align-items:flex-start">
                        <span>x = <span class="small-val" id="v-x">0</span></span>
                        <span>y = <span class="small-val" id="v-y">0</span></span>
                        <span>z = <span class="small-val" id="v-z">0</span></span>
                    </div>
                </div>
                <div>
                    <div class="label">sum = x + y + z</div>
                    <div class="val" id="v-sum">0</div>
                    <div class="label" style="margin-top:.5rem">Effect runs</div>
                    <div class="small-val" id="v-renders">0</div>
                </div>
            </div>
            <div class="row">
                <button id="btn-no-batch">Set x=1, y=2, z=3 (no batch)</button>
                <button id="btn-batch" style="background:#16a34a">batch({ x=1, y=2, z=3 })</button>
                <button class="secondary" id="btn-reset">Reset</button>
            </div>
            <div class="divider"></div>
            <div class="label">Effect log</div>
            <div class="log" id="log"></div>
        </div>
    `;
    demo.appendChild(card);

    const logEl = card.querySelector<HTMLElement>('#log')!;

    createEffect(() => {
        renderCount++;
        const s = sum();
        card.querySelector('#v-x')!.textContent = String(x());
        card.querySelector('#v-y')!.textContent = String(y());
        card.querySelector('#v-z')!.textContent = String(z());
        card.querySelector('#v-sum')!.textContent = String(s);
        card.querySelector('#v-renders')!.textContent = String(renderCount);
        log(logEl, 'effect ran', { x: x.peek(), y: y.peek(), z: z.peek(), sum: s, run: renderCount });
    });

    card.querySelector('#btn-no-batch')!.addEventListener('click', () => {
        x.set(1); y.set(2); z.set(3); // 3 separate microtask flushes
    });

    card.querySelector('#btn-batch')!.addEventListener('click', () => {
        batch(() => { x.set(1); y.set(2); z.set(3); }); // 1 flush
    });

    card.querySelector('#btn-reset')!.addEventListener('click', () => {
        batch(() => { x.set(0); y.set(0); z.set(0); });
        renderCount = 0;
    });

    return wrap;
}
BatchUpdates.storyName = '2 · batch() — single-flush writes';

// ── Story 3 — subscribe / cleanup ─────────────────────────────────────────────

export function SubscribeAndDispose(): HTMLElement {
    const wrap = document.createElement('div');
    wrap.innerHTML = `<style>${STYLES}</style>`;
    const demo = document.createElement('div');
    demo.className = 'demo';
    wrap.appendChild(demo);

    const ticker = $(0);
    let interval: ReturnType<typeof setInterval>;

    const card = document.createElement('div');
    card.className = 'card';
    card.innerHTML = `
        <div class="card-header">
            <h3>signal.subscribe() → unsubscribe</h3>
            <span class="badge badge-green">reactive</span>
        </div>
        <div class="card-body">
            <p style="margin:0 0 .75rem;font-size:.85rem;color:#475569">
                <code>subscribe(fn)</code> wraps a <code>createEffect</code> and returns a cleanup function.
                Press <strong>Start</strong> to tick every 300ms. <strong>Unsubscribe</strong> detaches the
                listener — the ticker keeps running but the display freezes.
            </p>
            <div class="row">
                <div class="label">Ticker</div>
                <div class="val" id="v-tick">0</div>
                <div class="label">Last received</div>
                <div class="val" id="v-recv" style="color:#16a34a">0</div>
            </div>
            <div class="row">
                <button id="btn-start">Start ticker</button>
                <button id="btn-sub" style="background:#16a34a">Subscribe</button>
                <button id="btn-unsub" style="background:#dc2626" disabled>Unsubscribe</button>
                <button class="secondary" id="btn-stop">Stop</button>
            </div>
            <div class="divider"></div>
            <div class="log" id="log"></div>
        </div>
    `;
    demo.appendChild(card);

    const logEl = card.querySelector<HTMLElement>('#log')!;
    let unsub: (() => void) | null = null;

    card.querySelector('#btn-start')!.addEventListener('click', () => {
        clearInterval(interval);
        interval = setInterval(() => {
            ticker.update(n => n + 1);
            card.querySelector('#v-tick')!.textContent = String(ticker.peek());
        }, 300);
        log(logEl, 'ticker started', {});
    });

    card.querySelector('#btn-sub')!.addEventListener('click', () => {
        if (unsub) { unsub(); }
        unsub = ticker.subscribe(val => {
            card.querySelector('#v-recv')!.textContent = String(val);
            log(logEl, 'subscriber received', val);
        });
        (card.querySelector('#btn-unsub') as HTMLButtonElement).disabled = false;
        log(logEl, 'subscribed', {});
    });

    card.querySelector('#btn-unsub')!.addEventListener('click', () => {
        unsub?.();
        unsub = null;
        (card.querySelector('#btn-unsub') as HTMLButtonElement).disabled = true;
        log(logEl, 'unsubscribed — display frozen', {});
    });

    card.querySelector('#btn-stop')!.addEventListener('click', () => {
        clearInterval(interval);
        log(logEl, 'ticker stopped', {});
    });

    return wrap;
}
SubscribeAndDispose.storyName = '3 · subscribe() + unsubscribe cleanup';

// ── Meta ───────────────────────────────────────────────────────────────────────

const meta: Meta = {
    title: 'micron/01 · Signals',
    parameters: {
        docs: {
            description: {
                component: `
**\`$(), $computed(), createEffect(), batch()\`** — the reactive primitive layer.

Signals are plain callable functions (\`count()\` reads, \`count.set(n)\` writes).
For scalar values the backing store is a \`SharedArrayBuffer\` slot — \`Atomics.store/load\` —
visible to Workers without \`postMessage\`. Falls back to pure JS closures transparently.
                `,
            },
        },
    },
};

export default meta;
