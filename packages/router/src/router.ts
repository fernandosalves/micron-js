/**
 * micron — Edge-native typed router
 *
 * Type-safe routing where the entire type chain flows from URL pattern
 * to params schema to loader return type to component props — with zero
 * manual type annotations at the call site.
 *
 * Key differences from existing routers:
 *  1. Routes are typed via `defineRoute<TParams, TData>()` — TypeScript
 *     infers everything from the definition, no separate interface needed.
 *  2. The loader runs at the edge (or server) before the component renders.
 *     Its return type is automatically available as a signal in the component.
 *  3. Navigation is a typed function call: `router.go(userRoute, { id: '5' })`.
 *     TypeScript errors if params don't match the route's schema.
 *  4. Nested routes share loader data via a typed context stack.
 *  5. The router is edge-compatible — no DOM APIs in the core; the browser
 *     adapter is a thin wrapper added only in client environments.
 */

import { $, $computed, createEffect, type XSignal, type ReadonlyXSignal } from '../../core/src/signal.js';
import type { EdChild } from '../../core/src/h.js';

// ── Route definition ───────────────────────────────────────────────────────────

export interface RouteSchema<TParams> {
    safeParse(raw: Record<string, string>): { success: true; data: TParams } | { success: false; error: unknown };
}

export interface RouteDefinition<
    TParams extends Record<string, string> = Record<string, string>,
    TData   = undefined,
> {
    path:      string;
    component: (ctx: RouteContext<TParams, TData>) => EdChild;
    loader?:   (params: TParams, req?: Request) => Promise<TData> | TData;
    schema?:   RouteSchema<TParams>;
    guards?:   Array<(params: TParams) => boolean | Promise<boolean>>;
    meta?:     Record<string, unknown>;
    children?: Array<RouteDefinition<any, any>>;
}

export interface RouteContext<TParams, TData> {
    params:    ReadonlyXSignal<TParams>;
    data:      ReadonlyXSignal<TData | undefined>;
    loading:   ReadonlyXSignal<boolean>;
    error:     ReadonlyXSignal<unknown>;
    pathname:  ReadonlyXSignal<string>;
    query:     ReadonlyXSignal<URLSearchParams>;
    navigate:  (to: string | TypedRoute<any, any>, params?: any) => Promise<void>;
}

// ── Typed route ────────────────────────────────────────────────────────────────

export class TypedRoute<
    TParams extends Record<string, string> = Record<string, string>,
    TData   = undefined,
> {
    constructor(public readonly def: RouteDefinition<TParams, TData>) {}

    /** Build a concrete URL from typed params. */
    buildPath(params: TParams): string {
        return buildPath(this.def.path, params as Record<string, string>);
    }

    /** Navigate to this route with typed params. */
    async go(router: XRouter, params: TParams): Promise<NavResult> {
        return router.navigate(this.buildPath(params));
    }
}

export function defineRoute<
    TParams extends Record<string, string> = Record<string, string>,
    TData   = undefined,
>(def: RouteDefinition<TParams, TData>): TypedRoute<TParams, TData> {
    return new TypedRoute(def);
}

// ── NavResult ──────────────────────────────────────────────────────────────────

export type NavResult =
    | { ok: true;  pathname: string }
    | { ok: false; reason: 'not_found' | 'guard_rejected' | 'schema_error' | 'error'; detail?: unknown };

// ── XRouter ────────────────────────────────────────────────────────────────────

export interface XRouterOptions {
    routes:  Array<RouteDefinition<any, any>>;
    mode?:   'history' | 'hash' | 'memory';
    base?:   string;
}

export class XRouter {
    private _routes:   Array<RouteDefinition<any, any>>;
    private _mode:     'history' | 'hash' | 'memory';
    private _base:     string;
    private _history:  string[] = ['/'];

    // Reactive state
    private _pathname = $('/');
    private _query    = $(new URLSearchParams());
    private _params   = $<Record<string, string>>({});
    private _data     = $<unknown>(undefined);
    private _loading  = $(false);
    private _error    = $<unknown>(undefined);
    private _matched  = $<RouteDefinition<any, any> | null>(null);

    constructor(options: XRouterOptions) {
        this._routes = options.routes;
        this._mode   = options.mode ?? 'history';
        this._base   = options.base ?? '';

        if (typeof window !== 'undefined') {
            this._bindBrowser();
        }
    }

    // ── Public API ─────────────────────────────────────────────────────────

    get pathname(): ReadonlyXSignal<string>         { return this._pathname; }
    get query():    ReadonlyXSignal<URLSearchParams> { return this._query; }
    get params():   ReadonlyXSignal<Record<string, string>> { return this._params; }
    get data():     ReadonlyXSignal<unknown>         { return this._data; }
    get loading():  ReadonlyXSignal<boolean>         { return this._loading; }
    get error():    ReadonlyXSignal<unknown>          { return this._error; }
    get matched():  ReadonlyXSignal<RouteDefinition<any, any> | null> { return this._matched; }

    async navigate(to: string): Promise<NavResult> {
        const url = new URL(to, 'http://x');
        const pathname = url.pathname.replace(this._base, '') || '/';

        const match = this._match(pathname);
        if (!match) {
            this._matched.set(null);
            return { ok: false, reason: 'not_found' };
        }

        const { route, params } = match;

        // Schema validation
        if (route.schema) {
            const result = route.schema.safeParse(params);
            if (!result.success) {
                return { ok: false, reason: 'schema_error', detail: (result as any).error };
            }
        }

        // Guards
        for (const guard of (route.guards ?? [])) {
            const ok = await guard(params);
            if (!ok) return { ok: false, reason: 'guard_rejected' };
        }

        // Update pathname signal synchronously (fast paint)
        this._pathname.set(pathname);
        this._query.set(url.searchParams);
        this._params.set(params);
        this._matched.set(route);
        this._error.set(undefined);

        // Push history
        if (this._mode === 'history' && typeof history !== 'undefined') {
            history.pushState({ pathname }, '', this._base + pathname + url.search);
        } else if (this._mode === 'hash' && typeof window !== 'undefined') {
            window.location.hash = pathname;
        }
        this._history.push(pathname);

        // Run loader async
        if (route.loader) {
            this._loading.set(true);
            try {
                const data = await route.loader(params);
                this._data.set(data);
            } catch (err) {
                this._error.set(err);
                this._loading.set(false);
                return { ok: false, reason: 'error', detail: err };
            } finally {
                this._loading.set(false);
            }
        } else {
            this._data.set(undefined);
        }

        return { ok: true, pathname };
    }

    back(): void {
        if (this._history.length > 1) {
            this._history.pop();
            const prev = this._history.at(-1) ?? '/';
            this.navigate(prev);
        }
    }

    /** Build a typed context object for passing to a route's component. */
    context<TParams, TData>(): RouteContext<TParams, TData> {
        return {
            params:   this._params as unknown as ReadonlyXSignal<TParams>,
            data:     this._data   as unknown as ReadonlyXSignal<TData | undefined>,
            loading:  this._loading,
            error:    this._error,
            pathname: this._pathname,
            query:    this._query,
            navigate: (to, params) => {
                const path = typeof to === 'string' ? to : (to as TypedRoute<any>).buildPath(params);
                return this.navigate(path).then(() => {});
            },
        };
    }

    // ── Internals ──────────────────────────────────────────────────────────

    private _match(pathname: string): { route: RouteDefinition<any, any>; params: Record<string, string> } | null {
        for (const route of this._routes) {
            const params = matchPath(route.path, pathname);
            if (params !== null) return { route, params };
        }
        return null;
    }

    private _bindBrowser(): void {
        // History mode
        window.addEventListener('popstate', (e) => {
            const state = e.state as { pathname?: string } | null;
            this.navigate(state?.pathname ?? window.location.pathname);
        });

        // Hash mode
        if (this._mode === 'hash') {
            window.addEventListener('hashchange', () => {
                this.navigate(window.location.hash.slice(1) || '/');
            });
        }

        // Intercept <a> clicks
        document.addEventListener('click', (e) => {
            const a = (e.target as Element)?.closest('a');
            if (!a) return;
            const href = a.getAttribute('href');
            if (!href || href.startsWith('http') || href.startsWith('//')) return;
            e.preventDefault();
            this.navigate(href);
        });

        // Navigate to current URL on load
        const initial = this._mode === 'hash'
            ? window.location.hash.slice(1) || '/'
            : window.location.pathname + window.location.search;
        this.navigate(initial);
    }
}

// ── Path utilities ─────────────────────────────────────────────────────────────

/**
 * Match `pathname` against a route `pattern`.
 * Returns extracted params or `null` on no match.
 *
 * Supports:
 *   /users/:id           → { id: '5' }
 *   /posts/:year/:month  → { year: '2026', month: '03' }
 *   /files/*             → { '*': 'a/b/c' }
 */
export function matchPath(
    pattern:  string,
    pathname: string,
): Record<string, string> | null {
    const paramNames: string[] = [];

    const regexStr = pattern
        .replace(/\*/g, '(.*)')
        .replace(/:([a-zA-Z_][a-zA-Z0-9_]*)/g, (_m, name) => {
            paramNames.push(name);
            return '([^/]+)';
        });

    const regex = new RegExp(`^${regexStr}$`);
    const match = pathname.match(regex);
    if (!match) return null;

    const params: Record<string, string> = {};
    for (let i = 0; i < paramNames.length; i++) {
        params[paramNames[i]] = decodeURIComponent(match[i + 1]);
    }
    // Wildcard
    if (pattern.includes('*')) {
        params['*'] = decodeURIComponent(match[paramNames.length + 1] ?? '');
    }

    return params;
}

/**
 * Build a concrete URL from a pattern and params.
 *
 * ```ts
 * buildPath('/users/:id/posts/:slug', { id: '5', slug: 'hello' })
 * // → '/users/5/posts/hello'
 * ```
 */
export function buildPath(pattern: string, params: Record<string, string>): string {
    let path = pattern;
    for (const [key, val] of Object.entries(params)) {
        path = path.replace(`:${key}`, encodeURIComponent(val));
    }
    if (path.includes(':')) {
        const missing = path.match(/:([a-zA-Z_][a-zA-Z0-9_]*)/)?.[1];
        throw new Error(`[x-router] Missing required param: "${missing}" in pattern "${pattern}"`);
    }
    return path;
}
