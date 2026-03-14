/**
 * micron — Component primitive
 *
 * `component(tag, setup)` registers a Custom Element whose shadow DOM is driven
 * by the return value of `setup()` — a typed hyperscript EdNode tree.
 *
 * Props are declared as typed signal descriptors; the framework maps attributes
 * and DOM properties onto signals automatically. TypeScript infers the full
 * props interface from the `props` descriptor — no separate type declaration.
 *
 * ```ts
 * import { $, component, el, text, on } from '@micron/core';
 *
 * export default component('x-counter', {
 *   props: { initial: Number },
 *   setup({ initial }) {
 *     const count = $(initial() ?? 0);
 *     return el('button', { ...on('click', () => count.update(n => n + 1)) },
 *       text(count)
 *     );
 *   },
 * });
 * ```
 */

import { $, $computed, createEffect, type XSignal, type ReadonlyXSignal } from './signal.js';
import type { EdChild, EdNode } from './h.js';
import { Scheduler } from './scheduler.js';

// ── Prop descriptor types ──────────────────────────────────────────────────────

type PropType = typeof String | typeof Number | typeof Boolean | typeof Object | typeof Array;

interface PropDescriptor {
    type?: PropType;
    default?: unknown;
    reflect?: boolean; // write back to attribute on change
    required?: boolean;
}

type PropsShape = Record<string, PropType | PropDescriptor>;

type InferPropType<T extends PropType | PropDescriptor> =
    T extends typeof String ? string :
    T extends typeof Number ? number :
    T extends typeof Boolean ? boolean :
    T extends typeof Object ? Record<string, unknown> :
    T extends typeof Array ? unknown[] :
    T extends PropDescriptor ? (
        T['type'] extends typeof String ? string :
        T['type'] extends typeof Number ? number :
        T['type'] extends typeof Boolean ? boolean :
        unknown
    ) : unknown;

type InferProps<TShape extends PropsShape> = {
    [K in keyof TShape]: ReadonlyXSignal<InferPropType<TShape[K]>>;
};

// ── Lifecycle hooks ────────────────────────────────────────────────────────────

export interface ComponentLifecycle {
    onMount?: () => void | (() => void);
    onUnmount?: () => void;
    onAdopt?: () => void;
}

// ── Component options ──────────────────────────────────────────────────────────

export interface ComponentOptions<TProps extends PropsShape> {
    props?: TProps;
    shadow?: ShadowRootMode | false; // false = no shadow DOM (light DOM)
    css?: string | (() => string);
    setup: (props: InferProps<TProps>, host: HTMLElement) => EdChild;
}

// ── Registry ───────────────────────────────────────────────────────────────────

const _registered = new Map<string, ComponentOptions<any>>();

/**
 * Register a component and define it as a Custom Element.
 *
 * Returns the options object (useful for referencing in unit tests or SSR).
 */
export function component<TProps extends PropsShape>(
    tag: string,
    options: ComponentOptions<TProps>,
): ComponentOptions<TProps> {
    _registered.set(tag, options);

    if (typeof customElements !== 'undefined' && !customElements.get(tag)) {
        customElements.define(tag, _buildClass(tag, options));
    }

    return options;
}

/** Retrieve registered options for a tag (used by SSR and test harness). */
export function getComponentOptions(tag: string): ComponentOptions<any> | undefined {
    return _registered.get(tag);
}

/** Test-only: clear the component registry (used by Vitest). */
export function __resetComponentRegistry(): void {
    _registered.clear();
}

// ── Custom Element class builder ───────────────────────────────────────────────

function _buildClass(tag: string, options: ComponentOptions<any>): typeof HTMLElement {
    const propsShape: PropsShape = options.props ?? {};
    const observedAttrNames = Object.keys(propsShape).map(_toKebab);

    return class XElement extends HTMLElement {
        static get observedAttributes(): string[] { return observedAttrNames; }

        // Per-instance signal map: propName → XSignal
        private _propSignals = new Map<string, XSignal<unknown>>();
        private _shadow: ShadowRoot | null = null;
        private _mounted = false;
        private _cleanups: Array<() => void> = [];
        private _lifecycle: ComponentLifecycle | null = null;

        constructor() {
            super();

            // Build prop signals with defaults
            for (const [key, desc] of Object.entries(propsShape)) {
                const d = typeof desc === 'function' ? { type: desc } : desc as PropDescriptor;
                const def = d.default ?? _defaultForType(d.type);
                const sig = $(def);
                this._propSignals.set(key, sig);
            }

            // Shadow DOM
            const shadowMode = options.shadow ?? 'open';
            if (shadowMode !== false) {
                this._shadow = this.attachShadow({ mode: shadowMode });
            }
        }

        connectedCallback(): void {
            if (!this._mounted) {
                this._mount();
                this._mounted = true;
            }
        }

        disconnectedCallback(): void {
            for (const fn of this._cleanups) fn();
            this._cleanups = [];
            this._lifecycle?.onUnmount?.();
            this._mounted = false;
        }

        adoptedCallback(): void {
            this._lifecycle?.onAdopt?.();
        }

        attributeChangedCallback(attr: string, _old: string | null, newVal: string | null): void {
            const key = _fromKebab(attr);
            const desc = propsShape[key];
            const d = typeof desc === 'function' ? { type: desc } : desc as PropDescriptor;
            const sig = this._propSignals.get(key);
            if (sig) sig.set(_coerce(newVal, d.type));
        }

        private _mount(): void {
            // Build the props object passed to setup()
            const propsArg: Record<string, ReadonlyXSignal<unknown>> = {};
            for (const [key, sig] of this._propSignals) {
                propsArg[key] = sig;
            }

            // Run setup
            const root = this._shadow ?? this;
            const edChild = options.setup(propsArg as any, this);

            // Inject optional scoped CSS
            if (options.css && this._shadow) {
                const sheet = new CSSStyleSheet();
                const cssText = typeof options.css === 'function' ? options.css() : options.css;
                sheet.replaceSync(cssText);
                (this._shadow as any).adoptedStyleSheets = [sheet];
            }

            // Mount the EdNode tree into the shadow root (or light DOM)
            _mountEdChild(edChild, root, this._cleanups);
        }
    };
}

// ── EdNode → DOM mounting (RenderWorker path replaces this in production) ──────
//
// This is the "no worker" synchronous path for development and fallback.
// In production, the RenderWorker handles all template evaluation and
// posts patch records; the DomPatcher applies them on the main thread.

let _nodeId = 0;

function _mountEdChild(
    child: EdChild,
    parent: Element | ShadowRoot,
    cleanups: Array<() => void>,
    before?: Node,
): Node | null {
    if (child === null || child === undefined) return null;

    // Signal text
    if (typeof child === 'function') {
        const node = document.createTextNode(String((child as any)()));
        _insert(parent, node, before);
        cleanups.push(
            createEffect(() => { node.textContent = String((child as any)()); })._dispose,
        );
        return node;
    }

    if (typeof child === 'string' || typeof child === 'number') {
        const node = document.createTextNode(String(child));
        _insert(parent, node, before);
        return node;
    }

    const node = child as EdNode | any;
    if (!node?.$type) return null;

    switch (node.$type) {
        case 'text': return _mountText(node, parent, cleanups, before);
        case 'el': return _mountEl(node, parent, cleanups, before);
        case 'each': return _mountEach(node, parent, cleanups, before);
        case 'when': return _mountWhen(node, parent, cleanups, before);
        default: return null;
    }
}

function _mountText(
    node: any,
    parent: Element | ShadowRoot,
    cleanups: Array<() => void>,
    before?: Node,
): Node {
    const tn = document.createTextNode('');
    _insert(parent, tn, before);
    if (typeof node.value === 'function') {
        cleanups.push(
            createEffect(() => { tn.textContent = String((node.value as any)()); })._dispose,
        );
    } else {
        tn.textContent = String(node.value);
    }
    return tn;
}

function _mountEl(
    node: any,
    parent: Element | ShadowRoot,
    cleanups: Array<() => void>,
    before?: Node,
): Element {
    const el = document.createElement(node.tag);
    (el as any).__xid = ++_nodeId;

    // Apply props
    for (const [k, v] of Object.entries(node.props ?? {})) {
        _applyProp(el, k, v, cleanups);
    }

    // Mount children
    for (const child of (node.children ?? [])) {
        _mountEdChild(child, el, cleanups);
    }

    _insert(parent, el, before);

    // ref callback
    if (node.props?.ref) (node.props.ref as (e: Element) => void)(el);

    return el;
}

function _mountEach(
    node: any,
    parent: Element | ShadowRoot,
    cleanups: Array<() => void>,
    before?: Node,
): Comment {
    const anchor = document.createComment('each');
    _insert(parent, anchor, before);

    let mounted: Node[] = [];

    function render(items: unknown[]): void {
        // Simple reconcile: remove all, re-insert. Real keyed diff in RenderWorker.
        for (const n of mounted) n.parentNode?.removeChild(n);
        mounted = [];

        for (let i = 0; i < items.length; i++) {
            const child = node.render(items[i], i);
            const n = _mountEdChild(child, parent, cleanups, anchor);
            if (n) mounted.push(n);
        }
    }

    cleanups.push(
        createEffect(() => render((node.source as any)()))._dispose,
    );

    return anchor;
}

function _mountWhen(
    node: any,
    parent: Element | ShadowRoot,
    cleanups: Array<() => void>,
    before?: Node,
): Comment {
    const anchor = document.createComment('when');
    _insert(parent, anchor, before);
    let current: Node | null = null;

    function update(val: boolean): void {
        if (current) { current.parentNode?.removeChild(current); current = null; }
        const child = val ? node.truthy : node.falsy;
        if (child != null) current = _mountEdChild(child, parent, cleanups, anchor);
    }

    const cond = node.condition;
    cleanups.push(
        createEffect(() => update(typeof cond === 'function' ? cond() : (cond as any)()))._dispose,
    );

    return anchor;
}

function _applyProp(
    el: Element,
    key: string,
    value: unknown,
    cleanups: Array<() => void>,
): void {
    if (key === 'key' || key === 'ref') return;

    // Event handler: @click, @input, etc.
    if (key.startsWith('@')) {
        const [rawEvent, ...modifiers] = key.slice(1).split(':');
        const event = rawEvent ?? '';
        if (!event) return;

        const options: AddEventListenerOptions | undefined = modifiers.length > 0
            ? {
                once: modifiers.includes('once'),
                passive: modifiers.includes('passive'),
                capture: modifiers.includes('capture'),
            }
            : undefined;

        if (typeof value === 'function') {
            const listener = value as EventListener;
            el.addEventListener(event, listener, options);
            cleanups.push(() => el.removeEventListener(event, listener, options));
        }
        return;
    }

    // Signal prop
    if (typeof value === 'function' && (value as any)._subscribers) {
        cleanups.push(
            createEffect(() => _setProp(el, key, (value as any)()))._dispose,
        );
        return;
    }

    _setProp(el, key, value);
}

function _setProp(el: Element, key: string, value: unknown): void {
    if (key === 'class' || key === 'className') {
        (el as HTMLElement).className = String(value ?? '');
    } else if (key === 'style' && typeof value === 'string') {
        (el as HTMLElement).style.cssText = value;
    } else if (key in el) {
        (el as any)[key] = value;
    } else if (value === false || value === null || value === undefined) {
        el.removeAttribute(key);
    } else {
        el.setAttribute(key, String(value));
    }
}

function _insert(parent: Element | ShadowRoot, node: Node, before?: Node): void {
    if (before && before.parentNode === parent) {
        parent.insertBefore(node, before);
    } else {
        parent.appendChild(node);
    }
}

// ── Utilities ──────────────────────────────────────────────────────────────────

function _toKebab(s: string): string {
    return s.replace(/([A-Z])/g, '-$1').toLowerCase();
}

function _fromKebab(s: string): string {
    return s.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
}

function _defaultForType(t?: PropType): unknown {
    if (t === String) return '';
    if (t === Number) return 0;
    if (t === Boolean) return false;
    if (t === Object) return null;
    if (t === Array) return [];
    return undefined;
}

function _coerce(val: string | null, type?: PropType): unknown {
    if (val === null) return _defaultForType(type);
    if (type === Number) return Number(val);
    if (type === Boolean) return val !== 'false' && val !== '0';
    if (type === Object) { try { return JSON.parse(val); } catch { return null; } }
    if (type === Array) { try { return JSON.parse(val); } catch { return []; } }
    return val;
}
