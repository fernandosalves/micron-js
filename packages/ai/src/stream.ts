/**
 * micron — First-class AI streaming primitives
 *
 * `stream()` and `infer()` are core primitives, not bolt-on directives.
 * They integrate with the signal graph so token updates are surgical DOM writes —
 * no component re-render, no VDOM diff.
 *
 * ```ts
 * import { $, el, text } from '@micron/core';
 * import { stream, infer } from '@micron/ai';
 *
 * component('x-chat-reply', {
 *   props: { prompt: String },
 *   async setup({ prompt }) {
 *     // stream() creates a signal that fills incrementally as tokens arrive
 *     const reply = stream(fetch('/api/chat', {
 *       method: 'POST',
 *       body: JSON.stringify({ prompt: prompt() }),
 *     }));
 *
 *     return el('div', { class: 'reply' }, [
 *       text(reply.text),           // updates per-token
 *       when(reply.loading, el('span', { class: 'cursor' }, text('▌'))),
 *       when(reply.error,   el('span', { class: 'error' }, text(reply.error))),
 *     ]);
 *   }
 * });
 * ```
 */

import { $, createEffect, type XSignal, type ReadonlyXSignal } from '../../core/src/signal.js';

// ── StreamHandle ───────────────────────────────────────────────────────────────

export interface StreamHandle {
    /** Accumulated text so far (signal — updates per token). */
    readonly text: ReadonlyXSignal<string>;
    /** True while tokens are still arriving. */
    readonly loading: ReadonlyXSignal<boolean>;
    /** Non-null if the stream errored. */
    readonly error: ReadonlyXSignal<string | null>;
    /** Number of tokens received. */
    readonly tokens: ReadonlyXSignal<number>;
    /** Abort the stream. */
    abort(): void;
    /** Promise that resolves with the full text when the stream completes. */
    readonly done: Promise<string>;
}

// ── Source types ───────────────────────────────────────────────────────────────

export type StreamSource =
    | Response
    | Promise<Response>
    | ReadableStream<Uint8Array>
    | ReadableStream<string>
    | EventSource
    | WebSocket
    | AsyncIterable<string>
    | (() => AsyncIterable<string>);

// ── stream() ───────────────────────────────────────────────────────────────────

/**
 * Create a streaming signal from any async text source.
 *
 * Accepts:
 *  - `fetch()` Response (reads the body stream as SSE or plain text)
 *  - `Promise<Response>` (awaits then streams)
 *  - `ReadableStream<Uint8Array | string>`
 *  - `EventSource` (subscribes to `message` events)
 *  - `WebSocket` (subscribes to `message` events)
 *  - `AsyncIterable<string>` or a factory `() => AsyncIterable<string>`
 *
 * The returned `StreamHandle.text` signal updates on every token, making
 * DOM text nodes update surgically without any component re-render.
 */
export function stream(source: StreamSource): StreamHandle {
    const _text = $('');
    const _loading = $(true);
    const _error = $<string | null>(null);
    const _tokens = $(0);

    const controller = new AbortController();
    let _resolve!: (text: string) => void;
    let _reject!: (err: unknown) => void;

    const done = new Promise<string>((res, rej) => {
        _resolve = res;
        _reject = rej;
    });

    async function _pump(iter: AsyncIterable<string>): Promise<void> {
        try {
            for await (const chunk of iter) {
                if (controller.signal.aborted) break;
                _text.update(t => t + chunk);
                _tokens.update(n => n + 1);
            }
            _resolve(_text.peek());
        } catch (err: unknown) {
            if (!controller.signal.aborted) {
                _error.set(err instanceof Error ? err.message : String(err));
                _reject(err);
            }
        } finally {
            _loading.set(false);
        }
    }

    async function _start(): Promise<void> {
        const src = typeof source === 'function' ? source() : source;

        if (src instanceof EventSource) {
            src.addEventListener('message', (e: MessageEvent) => {
                if (e.data === '[DONE]') { _loading.set(false); _resolve(_text.peek()); return; }
                _text.update(t => t + _extractToken(e.data));
                _tokens.update(n => n + 1);
            });
            src.addEventListener('error', () => {
                _error.set('EventSource error');
                _loading.set(false);
            });
            controller.signal.addEventListener('abort', () => src.close());
            return;
        }

        if (src instanceof WebSocket) {
            src.addEventListener('message', (e: MessageEvent) => {
                const token = typeof e.data === 'string' ? _extractToken(e.data) : '';
                _text.update(t => t + token);
                _tokens.update(n => n + 1);
            });
            src.addEventListener('close', () => { _loading.set(false); _resolve(_text.peek()); });
            src.addEventListener('error', () => { _error.set('WebSocket error'); _loading.set(false); });
            return;
        }

        if (src instanceof ReadableStream) {
            await _pump(_readableStreamToIterable(src as ReadableStream<any>));
            return;
        }

        // fetch() Response or Promise<Response>
        const response = src instanceof Promise ? await src : (src as Response);

        if (!response.ok) {
            _error.set(`HTTP ${response.status}: ${response.statusText}`);
            _loading.set(false);
            return;
        }

        if (!response.body) {
            _loading.set(false);
            return;
        }

        // Detect SSE content type
        const ct = response.headers.get('content-type') ?? '';
        if (ct.includes('text/event-stream')) {
            await _pump(_sseStream(response.body));
        } else {
            await _pump(_readableStreamToIterable(response.body));
        }
    }

    _start();

    return {
        text: _text,
        loading: _loading,
        error: _error,
        tokens: _tokens,
        done,
        abort: () => controller.abort(),
    };
}

// ── infer() ────────────────────────────────────────────────────────────────────

export interface InferOptions<T> {
    /** Parse each token/chunk into the target type. Called for every update. */
    parse: (text: string) => T | null;
    /** Default value while streaming or on parse failure. */
    fallback: T;
}

/**
 * Like `stream()` but typed — parses the accumulated text into a value `T`
 * on every update. Useful for streaming JSON, structured completions, etc.
 *
 * ```ts
 * const result = infer(fetch('/api/complete'), {
 *   parse: text => {
 *     try { return JSON.parse(text) as MySchema; } catch { return null; }
 *   },
 *   fallback: { items: [] },
 * });
 *
 * // result.value is ReadonlyXSignal<MySchema> — updates as JSON accumulates
 * ```
 */
export interface InferHandle<T> extends StreamHandle {
    readonly value: ReadonlyXSignal<T>;
}

export function infer<T>(source: StreamSource, options: InferOptions<T>): InferHandle<T> {
    const handle = stream(source);
    const _value = $<T>(options.fallback);

    // Reparse on every token
    createEffect(() => {
        const text = handle.text();
        const parsed = options.parse(text);
        if (parsed !== null) _value.set(parsed);
    });

    return { ...handle, value: _value };
}

// ── Reactive fetch ─────────────────────────────────────────────────────────────

/**
 * Signal-driven `fetch`. Re-fetches whenever the URL or options signal changes.
 * Returns a StreamHandle that updates as the response body arrives.
 *
 * ```ts
 * const $url = $('/api/complete?prompt=hello');
 * const response = reactiveStream($url);
 * // Change the URL → automatic re-fetch and new stream
 * $url.set('/api/complete?prompt=world');
 * ```
 */
export function reactiveStream(
    url: ReadonlyXSignal<string> | string,
    options?: RequestInit | ReadonlyXSignal<RequestInit>,
): StreamHandle {
    const _handle = $<StreamHandle | null>(null);
    const _text = $('');
    const _loading = $(false);
    const _error = $<string | null>(null);
    const _tokens = $(0);

    let _done!: Promise<string>;
    let _abortPrev: (() => void) | null = null;

    createEffect(() => {
        const currentUrl = typeof url === 'function' ? (url as ReadonlyXSignal<string>)() : url;
        const currentOpts = typeof options === 'function'
            ? (options as ReadonlyXSignal<RequestInit>)()
            : options;

        _abortPrev?.();

        _text.set('');
        _tokens.set(0);
        _error.set(null);
        _loading.set(true);

        const handle = stream(fetch(currentUrl, currentOpts));
        _abortPrev = () => handle.abort();
        _done = handle.done;

        createEffect(() => { _text.set(handle.text()); });
        createEffect(() => { _loading.set(handle.loading()); });
        createEffect(() => { _error.set(handle.error()); });
        createEffect(() => { _tokens.set(handle.tokens()); });
    });

    return {
        text: _text,
        loading: _loading,
        error: _error,
        tokens: _tokens,
        get done() { return _done; },
        abort: () => _abortPrev?.(),
    };
}

// ── Helpers ────────────────────────────────────────────────────────────────────

async function* _readableStreamToIterable(
    rs: ReadableStream<Uint8Array | string>,
): AsyncIterable<string> {
    const decoder = new TextDecoder();
    const reader = rs.getReader();
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            yield typeof value === 'string' ? value : decoder.decode(value, { stream: true });
        }
    } finally {
        reader.releaseLock();
    }
}

async function* _sseStream(body: ReadableStream<Uint8Array>): AsyncIterable<string> {
    let buffer = '';
    for await (const chunk of _readableStreamToIterable(body)) {
        buffer += chunk;
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) {
            if (line.startsWith('data: ')) {
                const data = line.slice(6).trim();
                if (data === '[DONE]') return;
                yield _extractToken(data);
            }
        }
    }
}

function _extractToken(data: string): string {
    try {
        const json = JSON.parse(data);
        // OpenAI chat format
        return json?.choices?.[0]?.delta?.content
            ?? json?.choices?.[0]?.text
            ?? json?.content
            ?? json?.token
            ?? data;
    } catch {
        return data;
    }
}
