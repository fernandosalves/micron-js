/**
 * micron — Reactive CSS Custom Properties
 *
 * CSS Custom Properties are the zero-overhead bridge between JS signals and CSS.
 * Writing `--x-bg: #000` on `:root` triggers CSS to recompute dependent rules
 * with zero layout recalculation for non-layout properties — no class toggles,
 * no inline style objects, no JS style mutations per-element.
 *
 * ```ts
 * import { $, cssSignal, cssVar } from '@micron/css';
 *
 * const $theme = $<'light' | 'dark'>('light');
 *
 * cssSignal(document.documentElement, {
 *   '--bg':     $theme.map(t => t === 'dark' ? '#0f172a' : '#ffffff'),
 *   '--fg':     $theme.map(t => t === 'dark' ? '#f1f5f9' : '#0f172a'),
 *   '--radius': $('8px'),
 * });
 *
 * // In CSS:
 * // body { background: var(--bg); color: var(--fg); }
 * ```
 */

import { createEffect, type ReadonlyXSignal } from '../../core/src/signal.js';

// ── Types ──────────────────────────────────────────────────────────────────────

export type CSSVarMap = Record<string, ReadonlyXSignal<string | number> | string | number>;

export interface StyleSignalHandle {
    /** Detach all signal subscriptions and stop updating the target element. */
    dispose: () => void;
    /** Apply current values immediately (called automatically on creation). */
    flush: () => void;
}

// ── cssSignal() ────────────────────────────────────────────────────────────────

/**
 * Bind signals to CSS Custom Properties on a target element.
 *
 * Each key is a CSS custom property name (must start with `--`).
 * Values are signals or static strings/numbers.
 *
 * Updates are applied via `element.style.setProperty()` — the browser
 * propagates the change to all CSS rules referencing that var(), with
 * no framework overhead beyond the single property write.
 *
 * Returns a handle with `dispose()` to clean up subscriptions.
 */
export function cssSignal(
    target: Element | typeof document.documentElement,
    vars: CSSVarMap,
): StyleSignalHandle {
    const cleanups: Array<() => void> = [];

    for (const [prop, value] of Object.entries(vars)) {
        if (typeof value === 'function' && (value as any)._subscribers !== undefined) {
            // It's a signal
            const fx = createEffect(() => {
                const v = String((value as ReadonlyXSignal<any>)());
                (target as HTMLElement).style.setProperty(prop, v);
            });
            cleanups.push(fx._dispose);
        } else {
            // Static value — set once
            (target as HTMLElement).style.setProperty(prop, String(value));
        }
    }

    return {
        dispose: () => { for (const fn of cleanups) fn(); },
        flush: () => {
            for (const [prop, value] of Object.entries(vars)) {
                if (typeof value === 'function') {
                    (target as HTMLElement).style.setProperty(prop, String((value as any)()));
                }
            }
        },
    };
}

// ── cssVar() — typed CSS var() reference ──────────────────────────────────────

/**
 * Create a typed CSS `var()` reference string.
 * Optionally includes a fallback value.
 *
 * ```ts
 * const bg = cssVar('--bg', '#fff');  // → "var(--bg, #fff)"
 * ```
 */
export function cssVar(name: string, fallback?: string | number): string {
    return fallback !== undefined ? `var(${name}, ${fallback})` : `var(${name})`;
}

// ── Theme builder ──────────────────────────────────────────────────────────────

/**
 * Define a typed theme with signal-driven CSS custom properties.
 * Automatically applies the initial values on creation.
 *
 * ```ts
 * const theme = defineTheme(document.documentElement, (tokens) => ({
 *   '--color-bg':       tokens.mode.map(m => m === 'dark' ? '#0f172a' : '#fff'),
 *   '--color-fg':       tokens.mode.map(m => m === 'dark' ? '#f1f5f9' : '#111'),
 *   '--spacing-base':   tokens.density.map(d => d === 'compact' ? '4px' : '8px'),
 * }));
 *
 * theme.tokens.mode.set('dark');  // all dependent CSS properties update instantly
 * ```
 */
export function defineTheme<TTokens extends Record<string, ReadonlyXSignal<any>>>(
    target: Element,
    buildVars: (tokens: TTokens) => CSSVarMap,
    tokens: TTokens,
): { handle: StyleSignalHandle; tokens: TTokens } {
    const vars = buildVars(tokens);
    const handle = cssSignal(target, vars);
    return { handle, tokens };
}

// ── adoptedStyleSheet() ───────────────────────────────────────────────────────

/**
 * Create a signal-driven `CSSStyleSheet` for use with `adoptedStyleSheets`.
 * The sheet is regenerated whenever any signal in `builder` changes.
 *
 * ```ts
 * const sheet = adoptedStyleSheet(shadowRoot, () => `
 *   :host {
 *     background: ${theme()};
 *     padding: ${spacing()}px;
 *   }
 * `);
 * shadowRoot.adoptedStyleSheets = [sheet];
 * ```
 */
export function adoptedStyleSheet(
    target: ShadowRoot | Document,
    builder: () => string,
): CSSStyleSheet {
    const sheet = new CSSStyleSheet();

    const fx = createEffect(() => {
        const css = builder();
        sheet.replaceSync(css);
    });

    // Attach cleanup to a WeakRef so sheet can be GC'd
    const ref = new WeakRef(sheet);
    const original = sheet.replaceSync.bind(sheet);
    (sheet as any)._xDispose = fx._dispose;

    return sheet;
}
