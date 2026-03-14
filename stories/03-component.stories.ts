import type { Meta, StoryObj } from '@storybook/html';
import { $, $computed, createEffect } from '../packages/core/src/signal.js';
import { el, text, each, when, on, bind } from '../packages/core/src/h.js';
import { component } from '../packages/core/src/component.js';
import { createContext, provideContext, useContext } from '../packages/core/src/context.js';

const STYLES = `
* { box-sizing: border-box; }
body, :host { font-family: system-ui, sans-serif; margin: 0; }
.demo { max-width: 700px; display: flex; flex-direction: column; gap: 1.5rem; padding: 1.5rem; }
.card { border: 1px solid #e2e8f0; border-radius: 10px; overflow: hidden; background: white; }
.card-header { background: linear-gradient(135deg,#0f172a,#1e293b); color: white; padding: .7rem 1rem; display: flex; align-items: center; justify-content: space-between; }
.card-header h3 { margin: 0; font-size: .95rem; }
.badge { font-size: .68rem; font-weight: 700; padding: .15rem .55rem; border-radius: 4px; text-transform: uppercase; letter-spacing: .06em; }
.badge-blue   { background: #2563eb; }
.badge-violet { background: #7c3aed; }
.badge-green  { background: #16a34a; }
.card-body { padding: 1rem 1.2rem; }
.code { background: #0f172a; color: #94a3b8; font-family: monospace; font-size: .78rem; border-radius: 8px; padding: .75rem 1rem; line-height: 1.65; margin-bottom: .75rem; white-space: pre; overflow-x: auto; }
.code .kw { color: #c084fc; } .code .fn { color: #86efac; } .code .str { color: #f9a8d4; } .code .cm { color: #475569; font-style: italic; }
.divider { border-top: 1px solid #f1f5f9; margin: .75rem 0; }
.label { font-size: .78rem; font-weight: 600; color: #64748b; text-transform: uppercase; letter-spacing: .05em; margin-bottom: .35rem; }
.row { display: flex; gap: .75rem; align-items: center; flex-wrap: wrap; margin-bottom: .75rem; }
button { background: #4f46e5; color: white; border: none; border-radius: 6px; padding: .4rem .9rem; font-size: .85rem; cursor: pointer; }
button:hover { background: #4338ca; }
/* x-counter styles */
x-counter, x-profile-card, x-theme-provider { display: block; }
`;

// ── Register components once ───────────────────────────────────────────────────

let _registered = false;

function registerComponents(): void {
    if (_registered || typeof customElements === 'undefined') return;
    _registered = true;

    // ── x-counter ───────────────────────────────────────────────────────────
    component('x-counter', {
        props: { initial: Number, step: Number },
        css: `
            :host { display: inline-block; }
            .counter { display: flex; align-items: center; gap: .5rem; padding: .5rem .75rem;
                background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; }
            .val { font-family: monospace; font-size: 1.5rem; font-weight: 700; color: #4f46e5;
                min-width: 3rem; text-align: center; }
            button { background: #4f46e5; color: white; border: none; border-radius: 5px;
                width: 2rem; height: 2rem; font-size: 1.1rem; cursor: pointer; line-height: 1; }
            button:hover { background: #4338ca; }
            .pos { color: #16a34a; }
            .neg { color: #dc2626; }
        `,
        setup({ initial, step }) {
            const count    = $(initial() ?? 0);
            const stepVal  = $computed(() => step() ?? 1);
            const cssClass = $computed(() => count() > 0 ? 'pos' : count() < 0 ? 'neg' : '');

            return el('div', { class: 'counter' }, [
                el('button', { ...on('click', () => count.update(n => n - stepVal())) }, text('−')),
                el('span', { class: $computed(() => `val ${cssClass()}`) }, text(count)),
                el('button', { ...on('click', () => count.update(n => n + stepVal())) }, text('+')),
            ]);
        },
    });

    // ── x-profile-card ───────────────────────────────────────────────────────
    component('x-profile-card', {
        props: { name: String, role: String, avatar: String },
        css: `
            :host { display: block; }
            .card { display: flex; align-items: center; gap: .75rem; padding: .75rem 1rem;
                border: 1px solid #e2e8f0; border-radius: 10px; background: white; max-width: 320px; }
            .avatar { width: 44px; height: 44px; border-radius: 50%; background: #818cf8;
                display: flex; align-items: center; justify-content: center;
                color: white; font-size: 1.2rem; font-weight: 700; flex-shrink: 0; }
            .name { font-weight: 600; font-size: .95rem; color: #0f172a; }
            .role { font-size: .8rem; color: #64748b; margin-top: .1rem; }
        `,
        setup({ name, role, avatar }) {
            const initials = $computed(() => {
                const n = name();
                return n ? n.split(' ').map((w: string) => w[0]).join('').toUpperCase().slice(0, 2) : '?';
            });

            return el('div', { class: 'card' }, [
                el('div', { class: 'avatar' }, text(initials)),
                el('div', [
                    el('div', { class: 'name' }, text(name)),
                    el('div', { class: 'role' }, text(role)),
                ]),
            ]);
        },
    });
}

// ── Story 1 — x-counter custom element ────────────────────────────────────────

export function CounterComponent(): HTMLElement {
    registerComponents();

    const wrap = document.createElement('div');
    wrap.innerHTML = `<style>${STYLES}</style>`;
    const demo = document.createElement('div');
    demo.className = 'demo';
    wrap.appendChild(demo);

    const card = document.createElement('div');
    card.className = 'card';
    card.innerHTML = `
        <div class="card-header">
            <h3>component() — registers a Custom Element</h3>
            <span class="badge badge-blue">web component</span>
        </div>
        <div class="card-body">
            <div class="code"><span class="fn">component</span>(<span class="str">'x-counter'</span>, {
  props: { initial: Number, step: Number },
  setup({ initial, step }) {
    <span class="kw">const</span> count = <span class="fn">$</span>(initial() ?? 0);
    <span class="kw">return</span> <span class="fn">el</span>(<span class="str">'div'</span>, [
      <span class="fn">el</span>(<span class="str">'button'</span>, { ...<span class="fn">on</span>(<span class="str">'click'</span>, () =&gt; count.update(n =&gt; n - step())) }),
      <span class="fn">el</span>(<span class="str">'span'</span>, <span class="fn">text</span>(count)),
      <span class="fn">el</span>(<span class="str">'button'</span>, { ...<span class="fn">on</span>(<span class="str">'click'</span>, () =&gt; count.update(n =&gt; n + step())) }),
    ]);
  },
});</div>
            <div class="divider"></div>
            <div class="label">Rendered custom elements (shadow DOM)</div>
            <div class="row">
                <x-counter initial="0"  step="1"></x-counter>
                <x-counter initial="10" step="5"></x-counter>
                <x-counter initial="-3" step="2"></x-counter>
            </div>
            <div class="divider"></div>
            <div class="label">Dynamic attribute update (via JS)</div>
            <div class="row" style="align-items:flex-start;gap:1rem">
                <x-counter id="dynamic-counter" initial="0" step="1"></x-counter>
                <div style="display:flex;flex-direction:column;gap:.4rem">
                    <button id="set-step-1" class="secondary" style="background:#e2e8f0;color:#334155">Set step=1</button>
                    <button id="set-step-5" class="secondary" style="background:#e2e8f0;color:#334155">Set step=5</button>
                    <button id="set-step-10" class="secondary" style="background:#e2e8f0;color:#334155">Set step=10</button>
                </div>
            </div>
        </div>
    `;
    demo.appendChild(card);

    // Prop update via setAttribute
    card.querySelector('#set-step-1')!.addEventListener('click', () => {
        card.querySelector<Element>('#dynamic-counter')!.setAttribute('step', '1');
    });
    card.querySelector('#set-step-5')!.addEventListener('click', () => {
        card.querySelector<Element>('#dynamic-counter')!.setAttribute('step', '5');
    });
    card.querySelector('#set-step-10')!.addEventListener('click', () => {
        card.querySelector<Element>('#dynamic-counter')!.setAttribute('step', '10');
    });

    return wrap;
}
CounterComponent.storyName = '1 · component() — Custom Element + Shadow DOM';

// ── Story 2 — Props as signals ─────────────────────────────────────────────────

export function ProfileCard(): HTMLElement {
    registerComponents();

    const wrap = document.createElement('div');
    wrap.innerHTML = `<style>${STYLES}</style>`;
    const demo = document.createElement('div');
    demo.className = 'demo';
    wrap.appendChild(demo);

    const card = document.createElement('div');
    card.className = 'card';
    card.innerHTML = `
        <div class="card-header">
            <h3>Props are ReadonlyXSignals — computed + reactive updates</h3>
            <span class="badge badge-violet">props as signals</span>
        </div>
        <div class="card-body">
            <p style="margin:0 0 .75rem;font-size:.85rem;color:#475569">
                Every prop is a <code>ReadonlyXSignal&lt;T&gt;</code>. The component reads
                <code>name()</code> inside <code>$computed()</code>, so it re-renders only when
                that specific attribute changes. No top-down re-render.
            </p>
            <div class="row">
                <x-profile-card id="profile" name="Ada Lovelace" role="Software Engineer"></x-profile-card>
            </div>
            <div class="divider"></div>
            <div class="row">
                <label style="font-size:.85rem;color:#475569">Name:</label>
                <input id="name-input" type="text" value="Ada Lovelace"
                    style="border:1px solid #cbd5e1;border-radius:6px;padding:.35rem .6rem;font-size:.85rem">
                <label style="font-size:.85rem;color:#475569">Role:</label>
                <input id="role-input" type="text" value="Software Engineer"
                    style="border:1px solid #cbd5e1;border-radius:6px;padding:.35rem .6rem;font-size:.85rem">
            </div>
        </div>
    `;
    demo.appendChild(card);

    const profileEl = card.querySelector<Element>('#profile')!;

    card.querySelector('#name-input')!.addEventListener('input', (e: Event) => {
        profileEl.setAttribute('name', (e.target as HTMLInputElement).value);
    });
    card.querySelector('#role-input')!.addEventListener('input', (e: Event) => {
        profileEl.setAttribute('role', (e.target as HTMLInputElement).value);
    });

    return wrap;
}
ProfileCard.storyName = '2 · Props as ReadonlyXSignal — attribute → signal bridge';

// ── Meta ───────────────────────────────────────────────────────────────────────

const meta: Meta = {
    title: 'micron/03 · component()',
    parameters: {
        docs: {
            description: {
                component: `
**\`component(tag, options)\`** registers a Custom Element whose shadow DOM is
driven by an \`el()\` hyperscript tree. Props declared in the \`props\` descriptor
are automatically mapped from HTML attributes into \`ReadonlyXSignal<T>\` values
that components consume with \`propName()\`. No lifecycle boilerplate needed.
                `,
            },
        },
    },
};

export default meta;
