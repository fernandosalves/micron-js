/**
 * micron — Context (dependency injection)
 *
 * Tree-scoped values without prop drilling.
 * Works across custom element boundaries using the DOM tree as the scope chain.
 *
 * ```ts
 * // Provider
 * const ThemeCtx = createContext<'light' | 'dark'>('light');
 *
 * component('x-app', {
 *   setup(_, host) {
 *     provideContext(host, ThemeCtx, $('dark'));
 *     return el('slot');
 *   }
 * });
 *
 * // Consumer — anywhere in the subtree
 * component('x-card', {
 *   setup(_, host) {
 *     const theme = useContext(host, ThemeCtx); // ReadonlyXSignal<'light' | 'dark'>
 *     return el('div', { class: theme.map(t => `card card--${t}`) });
 *   }
 * });
 * ```
 */

import type { XSignal, ReadonlyXSignal } from './signal.js';
import { $ } from './signal.js';

// ── Context descriptor ─────────────────────────────────────────────────────────

const CONTEXT_KEY = '__x_ctx__';
let _contextId = 0;

export interface Context<T> {
    readonly id:       number;
    readonly name:     string;
    readonly fallback: T;
}

/**
 * Create a typed context descriptor.
 * `fallback` is returned when no provider is found in the ancestor chain.
 */
export function createContext<T>(fallback: T, name = `ctx_${_contextId}`): Context<T> {
    return { id: _contextId++, name, fallback };
}

// ── Provider ───────────────────────────────────────────────────────────────────

type ContextMap = Map<number, XSignal<unknown>>;

function _getOrCreateMap(el: HTMLElement): ContextMap {
    if (!(el as any)[CONTEXT_KEY]) {
        (el as any)[CONTEXT_KEY] = new Map<number, XSignal<unknown>>();
    }
    return (el as any)[CONTEXT_KEY] as ContextMap;
}

/**
 * Provide a context value on a host element.
 * All descendants that call `useContext(host, ctx)` will receive this signal.
 *
 * @param host     The element that acts as the provider boundary.
 * @param ctx      The context descriptor.
 * @param value    A writable signal (or a plain value — wrapped automatically).
 */
export function provideContext<T>(
    host:  HTMLElement,
    ctx:   Context<T>,
    value: XSignal<T> | T,
): void {
    const map = _getOrCreateMap(host);
    const sig: XSignal<T> =
        typeof (value as any)?.set === 'function'
            ? value as unknown as XSignal<T>
            : $(value as T);
    map.set(ctx.id, sig as unknown as XSignal<unknown>);
}

// ── Consumer ───────────────────────────────────────────────────────────────────

/**
 * Look up a context value by walking the DOM ancestor chain.
 *
 * Returns the closest provider's signal, or a signal wrapping the fallback
 * value when no provider is found.
 */
export function useContext<T>(
    host: HTMLElement,
    ctx:  Context<T>,
): ReadonlyXSignal<T> {
    let node: Element | null = host.parentElement ?? (host.getRootNode() as ShadowRoot).host ?? null;

    while (node) {
        const map: ContextMap | undefined = (node as any)[CONTEXT_KEY];
        if (map?.has(ctx.id)) {
            return map.get(ctx.id) as unknown as ReadonlyXSignal<T>;
        }
        // Cross shadow boundary
        const root = node.getRootNode();
        node = root instanceof ShadowRoot
            ? root.host
            : (node as HTMLElement).parentElement;
    }

    return $(ctx.fallback) as ReadonlyXSignal<T>;
}
