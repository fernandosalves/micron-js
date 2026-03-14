import type { Meta } from '@storybook/html';
import { $, $computed, createEffect } from '../packages/core/src/signal.js';
import { stream, infer as xInfer } from '../packages/ai/src/stream.js';

const BASE = `
* { box-sizing: border-box; }
body, :host { font-family: system-ui, sans-serif; margin: 0; }
.demo { max-width: 720px; display: flex; flex-direction: column; gap: 1.5rem; padding: 1.5rem; }
.card { border: 1px solid #e2e8f0; border-radius: 10px; overflow: hidden; background: white; }
.card-header { background: linear-gradient(135deg,#0f172a,#1e293b); color: white; padding: .7rem 1rem; display: flex; align-items: center; justify-content: space-between; }
.card-header h3 { margin: 0; font-size: .95rem; }
.badge { font-size: .68rem; font-weight: 700; padding: .15rem .55rem; border-radius: 4px; text-transform: uppercase; letter-spacing: .06em; }
.badge-blue   { background: #2563eb; }
.badge-violet { background: #7c3aed; }
.badge-green  { background: #16a34a; }
.badge-orange { background: #ea580c; }
.card-body { padding: 1rem 1.2rem; }
.code { background: #0f172a; color: #94a3b8; font-family: monospace; font-size: .78rem; border-radius: 8px; padding: .75rem 1rem; line-height: 1.65; margin-bottom: .75rem; white-space: pre; overflow-x: auto; }
.code .kw { color: #c084fc; } .code .fn { color: #86efac; } .code .str { color: #f9a8d4; } .code .cm { color: #475569; }
.divider { border-top: 1px solid #f1f5f9; margin: .75rem 0; }
.label { font-size: .78rem; font-weight: 600; color: #64748b; text-transform: uppercase; letter-spacing: .05em; margin-bottom: .35rem; }
.row { display: flex; gap: .75rem; align-items: center; flex-wrap: wrap; }
button { border: none; border-radius: 6px; padding: .4rem .9rem; font-size: .85rem; cursor: pointer; font-weight: 500; }
button.primary { background: #4f46e5; color: white; }
button.primary:hover { background: #4338ca; }
button.danger  { background: #dc2626; color: white; }
button.danger:hover  { background: #b91c1c; }
button.secondary { background: #e2e8f0; color: #334155; }
button.secondary:hover { background: #cbd5e1; }
/* Stream bubble */
.bubble { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: .85rem 1rem; min-height: 3.5rem; font-size: .92rem; line-height: 1.65; color: #0f172a; position: relative; }
.bubble.loading::after { content: '▌'; color: #4f46e5; animation: blink .7s step-start infinite; }
@keyframes blink { 50% { opacity: 0; } }
.bubble.error { border-color: #fca5a5; background: #fef2f2; color: #991b1b; }
.meta-row { display: flex; gap: 1rem; font-size: .78rem; color: #64748b; margin-top: .5rem; flex-wrap: wrap; }
.meta-row span { display: flex; align-items: center; gap: .3rem; }
.pill { background: #f1f5f9; border: 1px solid #e2e8f0; border-radius: 99px; padding: .1rem .5rem; font-family: monospace; font-size: .75rem; }
/* infer demo */
.json-box { background: #0f172a; color: #86efac; font-family: monospace; font-size: .78rem; border-radius: 8px; padding: .75rem 1rem; min-height: 60px; white-space: pre; line-height: 1.65; overflow-x: auto; }
`;

// ── Mock stream factory ────────────────────────────────────────────────────────

const POEM_TOKENS = `The quick brown fox jumps over the lazy dog.
A signal flows through wires of light,
Each atom stored in shared memory's night.
No garbage collects what the WASM holds tight —
Binary state, resumable, bright.`.split(/(\s+)/);

const JSON_TOKENS = `{"items":[{"id":1,"title":"Build micron"},{"id":2,"title":"Write stories"},{"id":3,"title":"Profit"}],"total":3,"status":"ok"}`.split('');

function mockStream(tokens: string[], delayMs = 40): Response {
    let i = 0;
    const encoder = new TextEncoder();
    const rs = new ReadableStream<Uint8Array>({
        async pull(controller) {
            if (i >= tokens.length) { controller.close(); return; }
            await new Promise(r => setTimeout(r, delayMs + Math.random() * 20));
            const token = tokens[i++];
            controller.enqueue(encoder.encode(token));
        },
    });
    return new Response(rs, { headers: { 'content-type': 'text/plain' } });
}

// ── Story 1 — Basic stream() ───────────────────────────────────────────────────

export function BasicStream(): HTMLElement {
    const wrap = document.createElement('div');
    wrap.innerHTML = `<style>${BASE}</style>`;
    const demo = document.createElement('div');
    demo.className = 'demo';
    wrap.appendChild(demo);

    const card = document.createElement('div');
    card.className = 'card';
    card.innerHTML = `
        <div class="card-header">
            <h3>stream() — signal-backed token accumulation</h3>
            <span class="badge badge-blue">ai primitive</span>
        </div>
        <div class="card-body">
            <div class="code"><span class="kw">const</span> reply = <span class="fn">stream</span>(fetch(<span class="str">'/api/chat'</span>, { method: <span class="str">'POST'</span> }));

<span class="fn">el</span>(<span class="str">'p'</span>, <span class="fn">text</span>(reply.text)),    <span class="cm">// updates per-token, zero re-render</span>
<span class="fn">when</span>(reply.loading, cursor),  <span class="cm">// shows ▌ while streaming</span>
<span class="fn">when</span>(reply.error, errMsg),   <span class="cm">// shows error if stream fails</span></div>
            <div class="label">Output (mock stream · ~40ms/token)</div>
            <div class="bubble" id="bubble"></div>
            <div class="meta-row">
                <span>Tokens: <span class="pill" id="token-count">0</span></span>
                <span>Status: <span class="pill" id="status">idle</span></span>
                <span>Length: <span class="pill" id="char-count">0</span> chars</span>
            </div>
            <div class="divider"></div>
            <div class="row">
                <button class="primary" id="btn-start">▶ Stream</button>
                <button class="secondary" id="btn-fast">⚡ Fast (5ms)</button>
                <button class="danger" id="btn-abort" disabled>✕ Abort</button>
                <button class="secondary" id="btn-reset">Reset</button>
            </div>
        </div>
    `;
    demo.appendChild(card);

    const bubbleEl = card.querySelector<HTMLElement>('#bubble')!;
    const tokenEl  = card.querySelector('#token-count')!;
    const statusEl = card.querySelector('#status')!;
    const charEl   = card.querySelector('#char-count')!;
    const startBtn = card.querySelector<HTMLButtonElement>('#btn-start')!;
    const fastBtn  = card.querySelector<HTMLButtonElement>('#btn-fast')!;
    const abortBtn = card.querySelector<HTMLButtonElement>('#btn-abort')!;

    let currentAbort: (() => void) | null = null;

    function startStream(delay: number): void {
        currentAbort?.();
        bubbleEl.textContent = '';
        bubbleEl.className = 'bubble loading';
        statusEl.textContent = 'streaming';
        tokenEl.textContent  = '0';
        charEl.textContent   = '0';
        startBtn.disabled = fastBtn.disabled = true;
        abortBtn.disabled = false;

        const handle = stream(mockStream([...POEM_TOKENS], delay));
        currentAbort = () => handle.abort();

        createEffect(() => {
            bubbleEl.textContent  = handle.text();
            tokenEl.textContent   = String(handle.tokens());
            charEl.textContent    = String(handle.text().length);
        });

        createEffect(() => {
            if (!handle.loading()) {
                bubbleEl.classList.remove('loading');
                statusEl.textContent = handle.error() ? 'error' : 'done';
                bubbleEl.classList.toggle('error', handle.error() !== null);
                startBtn.disabled = fastBtn.disabled = false;
                abortBtn.disabled = true;
            }
        });
    }

    startBtn.addEventListener('click', () => startStream(40));
    fastBtn.addEventListener('click',  () => startStream(5));

    abortBtn.addEventListener('click', () => {
        currentAbort?.();
        bubbleEl.classList.remove('loading');
        bubbleEl.textContent += ' [aborted]';
        statusEl.textContent = 'aborted';
        startBtn.disabled = fastBtn.disabled = false;
        abortBtn.disabled = true;
    });

    card.querySelector('#btn-reset')!.addEventListener('click', () => {
        currentAbort?.();
        bubbleEl.textContent = '';
        bubbleEl.className = 'bubble';
        statusEl.textContent = 'idle';
        tokenEl.textContent  = '0';
        charEl.textContent   = '0';
        startBtn.disabled = fastBtn.disabled = false;
        abortBtn.disabled = true;
    });

    return wrap;
}
BasicStream.storyName = '1 · stream() — per-token signal updates';

// ── Story 2 — infer<T>() — typed streaming JSON ───────────────────────────────

interface ParsedList {
    items: Array<{ id: number; title: string }>;
    total: number;
    status: string;
}

export function TypedInfer(): HTMLElement {
    const wrap = document.createElement('div');
    wrap.innerHTML = `<style>${BASE}</style>`;
    const demo = document.createElement('div');
    demo.className = 'demo';
    wrap.appendChild(demo);

    const card = document.createElement('div');
    card.className = 'card';
    card.innerHTML = `
        <div class="card-header">
            <h3>infer&lt;T&gt;() — typed streaming JSON parsing</h3>
            <span class="badge badge-violet">typed ai</span>
        </div>
        <div class="card-body">
            <div class="code"><span class="kw">const</span> result = <span class="fn">infer</span>&lt;ParsedList&gt;(fetch(<span class="str">'/api/json'</span>), {
  parse:    text =&gt; { <span class="kw">try</span> { <span class="kw">return</span> JSON.parse(text) } <span class="kw">catch</span> { <span class="kw">return null</span> } },
  fallback: { items: [], total: 0, status: <span class="str">'loading'</span> },
});

<span class="cm">// result.value is ReadonlyXSignal&lt;ParsedList&gt; — auto-updates as JSON accumulates</span></div>
            <div class="label">Raw stream</div>
            <div class="bubble" id="raw-bubble" style="font-family:monospace;font-size:.78rem;word-break:break-all"></div>
            <div class="divider"></div>
            <div class="label">Parsed value (updates when valid JSON is available)</div>
            <div class="json-box" id="json-box">{ items: [], total: 0, status: "loading" }</div>
            <div class="divider"></div>
            <div class="row">
                <button class="primary" id="btn-start">▶ Stream JSON</button>
                <button class="secondary" id="btn-reset">Reset</button>
            </div>
        </div>
    `;
    demo.appendChild(card);

    const rawEl  = card.querySelector<HTMLElement>('#raw-bubble')!;
    const jsonEl = card.querySelector<HTMLElement>('#json-box')!;
    const startBtn = card.querySelector<HTMLButtonElement>('#btn-start')!;

    let cleanups: (() => void)[] = [];

    function startInfer(): void {
        cleanups.forEach(fn => fn());
        cleanups = [];

        rawEl.textContent = '';
        rawEl.className   = 'bubble loading';
        jsonEl.textContent = '{ items: [], total: 0, status: "loading" }';
        startBtn.disabled = true;

        const handle = xInfer<ParsedList>(
            mockStream([...JSON_TOKENS], 15),
            {
                parse: text => { try { return JSON.parse(text); } catch { return null; } },
                fallback: { items: [], total: 0, status: 'loading' },
            },
        );

        cleanups.push(
            createEffect(() => { rawEl.textContent = handle.text(); })._dispose,
        );

        cleanups.push(
            createEffect(() => {
                const v = handle.value();
                jsonEl.textContent = JSON.stringify(v, null, 2);
            })._dispose,
        );

        cleanups.push(
            createEffect(() => {
                if (!handle.loading()) {
                    rawEl.classList.remove('loading');
                    startBtn.disabled = false;
                }
            })._dispose,
        );
    }

    startBtn.addEventListener('click', startInfer);
    card.querySelector('#btn-reset')!.addEventListener('click', () => {
        cleanups.forEach(fn => fn()); cleanups = [];
        rawEl.textContent  = '';
        rawEl.className    = 'bubble';
        jsonEl.textContent = '{}';
        startBtn.disabled  = false;
    });

    return wrap;
}
TypedInfer.storyName = '2 · infer<T>() — typed streaming JSON';

// ── Meta ───────────────────────────────────────────────────────────────────────

const meta: Meta = {
    title: 'micron/05 · AI Streaming',
    parameters: {
        docs: {
            description: {
                component: `
**\`stream(), infer(), reactiveStream()\`** — AI streaming as a first-class framework primitive.

Accepts \`fetch()\` Response, \`ReadableStream\`, \`EventSource\`, \`WebSocket\`, or
\`AsyncIterable<string>\`. Parses OpenAI SSE format automatically. Returns
\`{ text, loading, error, tokens }\` as signals — DOM text nodes update per-token
with zero component re-render. No addon, no plugin — core primitive.
                `,
            },
        },
    },
};

export default meta;
