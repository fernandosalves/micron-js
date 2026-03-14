/**
 * micron — Hyperscript element builder
 *
 * Pure TypeScript element descriptors — no JSX transform, no template parser,
 * no string eval. Just function calls that produce a typed AST the RenderWorker
 * evaluates into DOM patch records.
 *
 * ```ts
 * import { el, text, each, when, on, bind } from '@micron/core';
 *
 * el('ul', each(items, (item, i) =>
 *   el('li', { key: i }, text(item))
 * ))
 * ```
 */

import type { ReadonlyXSignal, XSignal } from './signal.js';

// ── EdNode types ───────────────────────────────────────────────────────────────

export type EdKey = string | number;

/** Props accepted by el() */
export type EdProps = Record<string, unknown> & {
    key?: EdKey;
    class?: string | ReadonlyXSignal<string>;
    style?: string | Partial<CSSStyleDeclaration> | ReadonlyXSignal<string>;
    ref?: (el: Element) => void;
};

export type EdChild =
    | EdNode
    | EdTextNode
    | EdEachNode<any>
    | EdWhenNode
    | EdPortalNode
    | string
    | number
    | null
    | undefined
    | ReadonlyXSignal<string | number>;

/** Static element */
export interface EdNode {
    readonly $type: 'el';
    readonly tag: string;
    readonly props: EdProps;
    readonly children: EdChild[];
    readonly key?: EdKey;
}

/** Text node (static or signal-backed) */
export interface EdTextNode {
    readonly $type: 'text';
    readonly value: string | number | ReadonlyXSignal<string | number>;
}

/** Keyed list */
export interface EdEachNode<T> {
    readonly $type: 'each';
    readonly source: ReadonlyXSignal<T[]>;
    readonly render: (item: T, index: number) => EdChild;
    readonly keyFn?: (item: T, index: number) => EdKey;
}

/** Conditional subtree */
export interface EdWhenNode {
    readonly $type: 'when';
    readonly condition: ReadonlyXSignal<boolean> | (() => boolean);
    readonly truthy: EdChild;
    readonly falsy?: EdChild;
}

/** Teleport children into a different DOM container */
export interface EdPortalNode {
    readonly $type: 'portal';
    readonly target: string | Element; // CSS selector or element ref
    readonly children: EdChild[];
}

export type AnyEdNode = EdNode | EdTextNode | EdEachNode<any> | EdWhenNode | EdPortalNode;

// ── Builders ───────────────────────────────────────────────────────────────────

/**
 * Create an element descriptor.
 *
 * ```ts
 * el('div', { class: 'card' }, [
 *   el('h2', text('Title')),
 *   el('p',  text(description)),  // signal-backed text
 * ])
 * ```
 */
export function el(
    tag: string,
    propsOrChild?: EdProps | EdChild | EdChild[],
    children?: EdChild | EdChild[],
): EdNode {
    let props: EdProps = {};
    let kids: EdChild[] = [];

    if (propsOrChild !== null && propsOrChild !== undefined) {
        if (_isEdChild(propsOrChild)) {
            kids = Array.isArray(propsOrChild) ? propsOrChild as EdChild[] : [propsOrChild as EdChild];
        } else if (Array.isArray(propsOrChild)) {
            kids = propsOrChild as EdChild[];
        } else {
            props = propsOrChild as EdProps;
        }
    }

    if (children !== undefined && children !== null) {
        kids = Array.isArray(children) ? children as EdChild[] : [children as EdChild];
    }

    return { $type: 'el', tag, props, children: kids, key: props.key };
}

/**
 * Create a text node descriptor.
 * Accepts a static value or a signal — updates are surgical (no element re-render).
 *
 * ```ts
 * el('p', text(count))          // signal: updates text only
 * el('p', text('Hello world'))  // static string
 * ```
 */
export function text(value: string | number | ReadonlyXSignal<string | number>): EdTextNode {
    return { $type: 'text', value };
}

/**
 * Render a keyed list from a signal array.
 *
 * ```ts
 * el('ul', each(items, (item, i) =>
 *   el('li', { key: item.id }, text(item.name))
 * ))
 * ```
 *
 * The render worker performs keyed diffing — moves, inserts, and removals
 * without re-creating stable nodes.
 */
export function each<T>(
    source: ReadonlyXSignal<T[]>,
    render: (item: T, index: number) => EdChild,
    keyFn?: (item: T, index: number) => EdKey,
): EdEachNode<T> {
    return { $type: 'each', source, render, keyFn };
}

/**
 * Conditionally render one of two subtrees based on a signal or getter.
 *
 * ```ts
 * when($computed(() => count() > 0), el('span', text('Has items')))
 * when(isLoggedIn, dashboard, loginPage)
 * ```
 */
export function when(
    condition: ReadonlyXSignal<boolean> | (() => boolean),
    truthy: EdChild,
    falsy?: EdChild,
): EdWhenNode {
    return { $type: 'when', condition, truthy, falsy };
}

/**
 * Teleport children into a different DOM container.
 *
 * ```ts
 * portal('#modal-root', [
 *   el('div', { class: 'modal' }, text('Dialog'))
 * ])
 * ```
 */
export function portal(target: string | Element, children: EdChild | EdChild[]): EdPortalNode {
    return {
        $type: 'portal',
        target,
        children: Array.isArray(children) ? children : [children],
    };
}

// ── Prop helpers ───────────────────────────────────────────────────────────────

/**
 * Event handler shorthand — returns a props object spread into `el()`.
 *
 * ```ts
 * el('button', { ...on('click', handleClick) }, text('Go'))
 * ```
 */
export function on<K extends keyof HTMLElementEventMap>(
    event: K,
    handler: (e: HTMLElementEventMap[K]) => void,
    options?: AddEventListenerOptions,
): EdProps {
    return { [`@${event}`]: handler, [`@${event}:options`]: options ?? false };
}

/**
 * Two-way binding for form elements.
 * Reads from signal, writes back on `input`/`change` events.
 *
 * ```ts
 * el('input', { ...bind(username), type: 'text' })
 * ```
 */
export function bind<T extends string | number | boolean>(
    signal: XSignal<T>,
): EdProps {
    return {
        value: signal,
        '@input': (e: Event) => signal.set((e.target as HTMLInputElement).value as unknown as T),
        '@change': (e: Event) => signal.set((e.target as HTMLInputElement).value as unknown as T),
    };
}

/**
 * Ref callback — called with the real DOM element when it mounts.
 *
 * ```ts
 * const inputRef = $<HTMLInputElement | null>(null);
 * el('input', { ref: (el) => inputRef.set(el as HTMLInputElement) })
 * ```
 */
export function ref(callback: (el: Element) => void): EdProps {
    return { ref: callback };
}

// ── Helpers ────────────────────────────────────────────────────────────────────

function _isEdChild(v: unknown): boolean {
    if (v === null || v === undefined) return true;
    if (typeof v === 'string' || typeof v === 'number') return true;
    if (typeof v === 'function') return true; // signal
    const t = (v as any).$type;
    return t === 'el' || t === 'text' || t === 'each' || t === 'when' || t === 'portal';
}
