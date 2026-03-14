import type { Meta, StoryObj } from '@storybook/html';
import { $, $computed, createEffect, batch } from '../packages/core/src/signal.js';
import { el, text, each, when, on, bind } from '../packages/core/src/h.js';

// ── Shared styles ──────────────────────────────────────────────────────────────

const STYLES = `
* { box-sizing: border-box; }
body, :host { font-family: system-ui, sans-serif; margin: 0; }
.demo { max-width: 680px; display: flex; flex-direction: column; gap: 1.5rem; padding: 1.5rem; }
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
/* Todo demo styles */
.todo-wrap { max-width: 420px; }
.todo-row { display: flex; gap: .5rem; margin-bottom: .75rem; }
.todo-row input { flex: 1; border: 1px solid #cbd5e1; border-radius: 6px; padding: .4rem .7rem; font-size: .9rem; }
.todo-row input:focus { outline: 2px solid #4f46e5; border-color: transparent; }
.todo-row button { background: #4f46e5; color: white; border: none; border-radius: 6px; padding: .4rem .9rem; font-size: .85rem; cursor: pointer; }
.todo-row button:hover { background: #4338ca; }
.todo-list { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: .35rem; }
.todo-item { display: flex; align-items: center; gap: .5rem; padding: .5rem .7rem; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; }
.todo-item.done { text-decoration: line-through; color: #94a3b8; background: #f1f5f9; }
.todo-item input[type=checkbox] { cursor: pointer; accent-color: #4f46e5; }
.todo-item .del { margin-left: auto; background: none; border: none; color: #94a3b8; cursor: pointer; font-size: 1rem; padding: 0 .25rem; }
.todo-item .del:hover { color: #dc2626; }
.empty-msg { color: #94a3b8; font-size: .9rem; font-style: italic; padding: .5rem 0; }
.filter-row { display: flex; gap: .35rem; margin-bottom: .75rem; }
.filter-row button { background: #e2e8f0; color: #334155; border: none; border-radius: 6px; padding: .3rem .7rem; font-size: .78rem; cursor: pointer; }
.filter-row button.active { background: #4f46e5; color: white; }
.stats { font-size: .82rem; color: #64748b; margin-top: .5rem; }
`;

// ── Minimal DOM mount from EdNode tree ─────────────────────────────────────────

import { createEffect as eff } from '../packages/core/src/signal.js';

function mountEdChild(child: any, parent: Element, cleanups: (() => void)[], before?: Node): Node | null {
    if (child == null) return null;

    if (typeof child === 'function') {
        const tn = document.createTextNode(String(child()));
        insertNode(parent, tn, before);
        cleanups.push(eff(() => { tn.textContent = String(child()); })._dispose);
        return tn;
    }

    if (typeof child === 'string' || typeof child === 'number') {
        const tn = document.createTextNode(String(child));
        insertNode(parent, tn, before);
        return tn;
    }

    switch (child.$type) {
        case 'text': {
            const tn = document.createTextNode('');
            insertNode(parent, tn, before);
            if (typeof child.value === 'function') {
                cleanups.push(eff(() => { tn.textContent = String(child.value()); })._dispose);
            } else { tn.textContent = String(child.value); }
            return tn;
        }
        case 'el': {
            const dom = document.createElement(child.tag);
            for (const [k, v] of Object.entries(child.props ?? {})) applyProp(dom, k, v as any, cleanups);
            for (const c of child.children ?? []) mountEdChild(c, dom, cleanups);
            insertNode(parent, dom, before);
            if (child.props?.ref) (child.props.ref as any)(dom);
            return dom;
        }
        case 'each': {
            const anchor = document.createComment('each');
            insertNode(parent, anchor, before);
            let nodes: Node[] = [];
            cleanups.push(eff(() => {
                nodes.forEach(n => n.parentNode?.removeChild(n));
                nodes = [];
                const items: any[] = child.source();
                for (let i = 0; i < items.length; i++) {
                    const n = mountEdChild(child.render(items[i], i), parent, cleanups, anchor);
                    if (n) nodes.push(n);
                }
            })._dispose);
            return anchor;
        }
        case 'when': {
            const anchor = document.createComment('when');
            insertNode(parent, anchor, before);
            let cur: Node | null = null;
            cleanups.push(eff(() => {
                cur?.parentNode?.removeChild(cur); cur = null;
                const cond = typeof child.condition === 'function' ? child.condition() : child.condition;
                const target = cond ? child.truthy : child.falsy;
                if (target != null) cur = mountEdChild(target, parent, cleanups, anchor);
            })._dispose);
            return anchor;
        }
    }
    return null;
}

function applyProp(el: Element, k: string, v: any, cleanups: (() => void)[]): void {
    if (k === 'key' || k === 'ref') return;
    if (k.startsWith('@')) {
        const ev = (k.slice(1).split(':')[0]) as string;
        if (typeof v === 'function') {
            el.addEventListener(ev, v);
            cleanups.push(() => el.removeEventListener(ev, v));
        }
        return;
    }
    if (typeof v === 'function' && (v as any)._subscribers !== undefined) {
        cleanups.push(eff(() => setProp(el, k, (v as any)()))._dispose);
        return;
    }
    setProp(el, k, v);
}

function setProp(el: Element, k: string, v: any): void {
    if (k === 'class' || k === 'className') (el as HTMLElement).className = String(v ?? '');
    else if (k in el) (el as any)[k] = v;
    else if (v === false || v == null) el.removeAttribute(k);
    else el.setAttribute(k, String(v));
}

function insertNode(parent: Element, n: Node, before?: Node): void {
    before && before.parentNode === parent ? parent.insertBefore(n, before) : parent.appendChild(n);
}

function mount(tree: any): { root: HTMLElement; dispose: () => void } {
    const root = document.createElement('div');
    const cleanups: (() => void)[] = [];
    mountEdChild(tree, root, cleanups);
    return { root, dispose: () => cleanups.forEach(fn => fn()) };
}

// ── Story 1 — Todo list ────────────────────────────────────────────────────────

interface Todo { id: number; text: string; done: boolean; }
let _id = 0;

export function TodoList(): HTMLElement {
    const wrap = document.createElement('div');
    wrap.innerHTML = `<style>${STYLES}</style>`;
    const demo = document.createElement('div');
    demo.className = 'demo';
    wrap.appendChild(demo);

    const sourceCard = document.createElement('div');
    sourceCard.className = 'card';
    sourceCard.innerHTML = `
        <div class="card-header">
            <h3>el() + each() + when() + bind() — full todo list</h3>
            <span class="badge badge-blue">hyperscript</span>
        </div>
        <div class="card-body">
            <div class="code"><span class="kw">const</span> items  = <span class="fn">$</span>&lt;Todo[]&gt;([]);
<span class="kw">const</span> input  = <span class="fn">$</span>(<span class="str">''</span>);
<span class="kw">const</span> filter = <span class="fn">$</span>&lt;<span class="str">'all'</span>|<span class="str">'open'</span>|<span class="str">'done'</span>&gt;(<span class="str">'all'</span>);

<span class="kw">const</span> filtered = <span class="fn">$computed</span>(() =&gt; {
  <span class="kw">return</span> filter() === <span class="str">'done'</span>  ? items().filter(i =&gt; i.done)
       : filter() === <span class="str">'open'</span>  ? items().filter(i =&gt; !i.done)
       : items();
});

<span class="cm">// No JSX — pure TS function calls</span>
<span class="fn">el</span>(<span class="str">'ul'</span>, <span class="fn">each</span>(filtered, item =&gt;
  <span class="fn">el</span>(<span class="str">'li'</span>, { key: item.id }, <span class="fn">text</span>(item.text))
))</div>
            <div class="label">Live demo</div>
            <div id="mount-root" class="todo-wrap"></div>
        </div>
    `;
    demo.appendChild(sourceCard);

    const items  = $<Todo[]>([]);
    const input  = $('');
    const filter = $<'all' | 'open' | 'done'>('all');

    const filtered = $computed(() =>
        filter() === 'done' ? items().filter(i => i.done)  :
        filter() === 'open' ? items().filter(i => !i.done) :
        items()
    );

    const remaining = $computed(() => items().filter(i => !i.done).length);

    const addItem = () => {
        const t = input().trim();
        if (!t) return;
        items.update(list => [...list, { id: ++_id, text: t, done: false }]);
        input.set('');
    };

    const toggle = (id: number) => items.update(list =>
        list.map(i => i.id === id ? { ...i, done: !i.done } : i)
    );

    const remove = (id: number) => items.update(list => list.filter(i => i.id !== id));

    const tree = el('div', [
        el('div', { class: 'filter-row' }, [
            el('button', { ...on('click', () => filter.set('all')),
                class: $computed(() => filter() === 'all' ? 'active' : '') }, text('All')),
            el('button', { ...on('click', () => filter.set('open')),
                class: $computed(() => filter() === 'open' ? 'active' : '') }, text('Open')),
            el('button', { ...on('click', () => filter.set('done')),
                class: $computed(() => filter() === 'done' ? 'active' : '') }, text('Done')),
        ]),
        el('div', { class: 'todo-row' }, [
            el('input', { ...bind(input), placeholder: 'New todo…',
                ...on('keydown', (e: KeyboardEvent) => e.key === 'Enter' && addItem()) }),
            el('button', { ...on('click', addItem) }, text('Add')),
        ]),
        when(
            $computed(() => filtered().length === 0),
            el('p', { class: 'empty-msg' }, text(
                $computed(() => items().length === 0
                    ? 'Nothing yet — add something above!'
                    : `No ${filter()} items.`)
            )),
            el('ul', { class: 'todo-list' },
                each(filtered, item =>
                    el('li', { class: `todo-item${item.done ? ' done' : ''}`, key: item.id }, [
                        el('input', { type: 'checkbox', checked: item.done,
                            ...on('change', () => toggle(item.id)) }),
                        text(item.text),
                        el('button', { class: 'del', ...on('click', () => remove(item.id)) }, text('✕')),
                    ])
                )
            ),
        ),
        el('p', { class: 'stats' }, text(
            $computed(() => `${remaining()} remaining · ${items().length} total`)
        )),
    ]);

    const { root } = mount(tree);
    sourceCard.querySelector('#mount-root')!.appendChild(root);

    return wrap;
}
TodoList.storyName = '1 · Todo list — el() + each() + when() + bind()';

// ── Story 2 — when() conditional ──────────────────────────────────────────────

export function ConditionalRendering(): HTMLElement {
    const wrap = document.createElement('div');
    wrap.innerHTML = `<style>${STYLES}</style>`;
    const demo = document.createElement('div');
    demo.className = 'demo';
    wrap.appendChild(demo);

    const isLoggedIn = $(false);
    const username   = $('Ada');

    const tree = el('div', { style: 'padding: .5rem' }, [
        el('div', { style: 'display:flex;gap:.75rem;align-items:center;margin-bottom:.75rem' }, [
            el('button', {
                ...on('click', () => isLoggedIn.update(v => !v)),
                style: $computed(() => `background:${isLoggedIn() ? '#dc2626' : '#16a34a'};color:white;border:none;border-radius:6px;padding:.4rem .9rem;cursor:pointer;font-size:.85rem`)
            }, text($computed(() => isLoggedIn() ? 'Log out' : 'Log in'))),
        ]),
        when(
            isLoggedIn,
            el('div', { style: 'padding:1rem;background:#f0fdf4;border:1px solid #86efac;border-radius:8px;color:#166534' }, [
                el('strong', text($computed(() => `Welcome back, ${username()}!`))),
                el('p', { style: 'margin:.5rem 0 0;font-size:.85rem' }, text('Your dashboard is ready.')),
            ]),
            el('div', { style: 'padding:1rem;background:#fef2f2;border:1px solid #fca5a5;border-radius:8px;color:#991b1b' }, [
                el('strong', text('Please log in to continue.')),
                el('p', { style: 'margin:.5rem 0 0;font-size:.85rem' }, text('You are not authenticated.')),
            ]),
        ),
    ]);

    const card = document.createElement('div');
    card.className = 'card';
    card.innerHTML = `
        <div class="card-header">
            <h3>when(signal, truthy, falsy) — conditional subtree</h3>
            <span class="badge badge-violet">structural</span>
        </div>
        <div class="card-body">
            <div class="code"><span class="fn">when</span>(isLoggedIn, dashboard, loginPrompt)</div>
            <div id="root"></div>
        </div>
    `;
    demo.appendChild(card);

    const { root } = mount(tree);
    card.querySelector('#root')!.appendChild(root);

    return wrap;
}
ConditionalRendering.storyName = '2 · when() — conditional subtree';

// ── Meta ───────────────────────────────────────────────────────────────────────

const meta: Meta = {
    title: 'micron/02 · Hyperscript (el)',
    parameters: {
        docs: {
            description: {
                component: `
**\`el(), text(), each(), when(), bind(), on()\`** — typed hyperscript builders.

No JSX, no template strings, no build transform. Components are pure TypeScript
function calls that produce a lightweight EdNode AST. The RenderWorker evaluates
the AST into binary DOM patch records; the DomPatcher on the main thread applies them.
                `,
            },
        },
    },
};

export default meta;
