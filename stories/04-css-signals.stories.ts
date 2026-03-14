import type { Meta } from '@storybook/html';
import { $ , $computed } from '../packages/core/src/signal.js';
import { cssSignal, cssVar } from '../packages/css/src/style-signal.js';

const BASE = `
* { box-sizing: border-box; }
body, :host { font-family: system-ui, sans-serif; margin: 0; }
.demo { max-width: 720px; display: flex; flex-direction: column; gap: 1.5rem; padding: 1.5rem; }
.card { border: 1px solid #e2e8f0; border-radius: 10px; overflow: hidden; background: white; }
.card-header { background: linear-gradient(135deg,#0f172a,#1e293b); color: white; padding: .7rem 1rem; display: flex; align-items: center; justify-content: space-between; }
.card-header h3 { margin: 0; font-size: .95rem; }
.badge { font-size: .68rem; font-weight: 700; padding: .15rem .55rem; border-radius: 4px; text-transform: uppercase; letter-spacing: .06em; }
.badge-green { background: #16a34a; } .badge-blue { background: #2563eb; } .badge-violet { background: #7c3aed; }
.card-body { padding: 1rem 1.2rem; }
.code { background: #0f172a; color: #94a3b8; font-family: monospace; font-size: .78rem; border-radius: 8px; padding: .75rem 1rem; line-height: 1.65; margin-bottom: .75rem; white-space: pre; overflow-x: auto; }
.code .kw { color: #c084fc; } .code .fn { color: #86efac; } .code .str { color: #f9a8d4; } .code .cm { color: #475569; }
.divider { border-top: 1px solid #f1f5f9; margin: .75rem 0; }
.label { font-size: .78rem; font-weight: 600; color: #64748b; text-transform: uppercase; letter-spacing: .05em; margin-bottom: .4rem; }
.row { display: flex; gap: .75rem; align-items: center; flex-wrap: wrap; }
button { border: none; border-radius: 6px; padding: .4rem .9rem; font-size: .85rem; cursor: pointer; font-weight: 500; }
`;

// ── Story 1 — Dark / Light theme ───────────────────────────────────────────────

export function ThemeSwitcher(): HTMLElement {
    const wrap = document.createElement('div');
    wrap.innerHTML = `<style>${BASE}</style>`;
    const demo = document.createElement('div');
    demo.className = 'demo';
    wrap.appendChild(demo);

    // The scoped root for this story's CSS vars
    const scopeId = `x-css-demo-${Math.random().toString(36).slice(2)}`;
    const scope   = document.createElement('div');
    scope.id = scopeId;

    const $mode    = $<'light' | 'dark'>('light');
    const $accent  = $<string>('#4f46e5');
    const $radius  = $<number>(8);

    // Wire signals → CSS custom properties on the scope element
    const { dispose } = cssSignal(scope, {
        '--x-bg':      $mode.map(m => m === 'dark' ? '#0f172a' : '#ffffff'),
        '--x-surface': $mode.map(m => m === 'dark' ? '#1e293b' : '#f8fafc'),
        '--x-border':  $mode.map(m => m === 'dark' ? '#334155' : '#e2e8f0'),
        '--x-fg':      $mode.map(m => m === 'dark' ? '#f1f5f9' : '#0f172a'),
        '--x-muted':   $mode.map(m => m === 'dark' ? '#94a3b8' : '#64748b'),
        '--x-accent':  $accent,
        '--x-radius':  $computed(() => `${$radius()}px`),
    });

    scope.innerHTML = `
        <style>
            #${scopeId} {
                background: var(--x-bg);
                color: var(--x-fg);
                border-radius: 12px;
                padding: 1.2rem;
                transition: background .2s, color .2s;
            }
            #${scopeId} .surface {
                background: var(--x-surface);
                border: 1px solid var(--x-border);
                border-radius: var(--x-radius);
                padding: 1rem;
                margin-bottom: .75rem;
            }
            #${scopeId} .surface h4 { margin: 0 0 .4rem; font-size: .95rem; color: var(--x-fg); }
            #${scopeId} .surface p  { margin: 0; font-size: .82rem; color: var(--x-muted); }
            #${scopeId} .chip {
                display: inline-flex; align-items: center; padding: .25rem .65rem;
                border-radius: 99px; font-size: .78rem; font-weight: 600;
                background: var(--x-accent); color: white;
            }
            #${scopeId} .controls { display: flex; gap: .5rem; flex-wrap: wrap; margin-bottom: .75rem; }
            #${scopeId} .controls button {
                background: var(--x-surface); color: var(--x-fg);
                border: 1px solid var(--x-border); border-radius: var(--x-radius);
                padding: .3rem .75rem; font-size: .82rem; cursor: pointer;
                transition: background .15s;
            }
            #${scopeId} .controls button:hover { background: var(--x-accent); color: white; border-color: var(--x-accent); }
            #${scopeId} .bar {
                height: 6px; border-radius: 3px; background: var(--x-accent);
                margin-top: .5rem; transition: width .3s;
            }
        </style>
        <div class="controls" id="mode-btns"></div>
        <div class="surface">
            <h4>Signal-driven CSS Custom Properties</h4>
            <p>Every CSS rule using <code style="font-size:.78rem">var(--x-*)</code> updates in a single browser-native pass.
               No class toggles. No inline style mutations per element. No JS touching child nodes at all.</p>
        </div>
        <div class="surface">
            <div class="chip" id="chip-label">micron</div>
            <div class="bar" style="width:65%"></div>
            <div class="bar" style="width:42%;margin-top:.35rem;opacity:.6"></div>
            <div class="bar" style="width:78%;margin-top:.35rem;opacity:.35"></div>
        </div>
        <div id="accent-row" style="display:flex;gap:.5rem;flex-wrap:wrap;margin-top:.5rem"></div>
        <div style="margin-top:.75rem">
            <span class="label" style="color:var(--x-muted)">Border radius</span>
            <input id="radius-range" type="range" min="0" max="24" value="8"
                style="width:100%;accent-color:var(--x-accent)">
        </div>
    `;

    // Mode buttons
    const modeBtns = scope.querySelector('#mode-btns')!;
    (['light', 'dark'] as const).forEach(m => {
        const btn = document.createElement('button');
        btn.textContent = m === 'dark' ? '🌙 Dark' : '☀️ Light';
        btn.addEventListener('click', () => $mode.set(m));
        modeBtns.appendChild(btn);
    });

    // Accent swatches
    const accents = ['#4f46e5', '#0ea5e9', '#16a34a', '#dc2626', '#d97706', '#9333ea'];
    const accentRow = scope.querySelector('#accent-row')!;
    accents.forEach(color => {
        const swatch = document.createElement('button');
        swatch.style.cssText = `background:${color};width:28px;height:28px;border-radius:50%;border:2px solid transparent;cursor:pointer;padding:0`;
        swatch.addEventListener('click', () => $accent.set(color));
        accentRow.appendChild(swatch);
    });

    // Radius range
    scope.querySelector('#radius-range')!.addEventListener('input', (e: Event) => {
        $radius.set(Number((e.target as HTMLInputElement).value));
    });

    const card = document.createElement('div');
    card.className = 'card';
    card.innerHTML = `
        <div class="card-header">
            <h3>cssSignal() — reactive CSS Custom Properties</h3>
            <span class="badge badge-green">zero DOM mutations per child</span>
        </div>
        <div class="card-body">
            <div class="code"><span class="kw">const</span> $mode = <span class="fn">$</span>&lt;<span class="str">'light'</span>|<span class="str">'dark'</span>&gt;(<span class="str">'light'</span>);

<span class="fn">cssSignal</span>(rootEl, {
  <span class="str">'--x-bg'</span>:     $mode.map(m =&gt; m === <span class="str">'dark'</span> ? <span class="str">'#0f172a'</span> : <span class="str">'#fff'</span>),
  <span class="str">'--x-fg'</span>:     $mode.map(m =&gt; m === <span class="str">'dark'</span> ? <span class="str">'#f1f5f9'</span> : <span class="str">'#111'</span>),
  <span class="str">'--x-accent'</span>: $accent,
  <span class="str">'--x-radius'</span>: $computed(() =&gt; <span class="str">\`\${$radius()}px\`</span>),
});

<span class="cm">// CSS does the rest — one write propagates everywhere:</span>
<span class="cm">// button { border-radius: var(--x-radius); color: var(--x-fg); }</span></div>
            <div id="scope-root"></div>
        </div>
    `;
    card.querySelector('#scope-root')!.appendChild(scope);
    demo.appendChild(card);

    return wrap;
}
ThemeSwitcher.storyName = '1 · cssSignal() — zero-JS theme propagation';

// ── Story 2 — adoptedStyleSheet ────────────────────────────────────────────────

export function AdoptedStyleSheet(): HTMLElement {
    const wrap = document.createElement('div');
    wrap.innerHTML = `<style>${BASE}</style>`;
    const demo = document.createElement('div');
    demo.className = 'demo';
    wrap.appendChild(demo);

    const $size    = $(16);
    const $weight  = $<'400' | '600' | '800'>('400');
    const $family  = $<'sans-serif' | 'monospace' | 'serif'>('sans-serif');
    const $color   = $('#0f172a');

    const card = document.createElement('div');
    card.className = 'card';
    card.innerHTML = `
        <div class="card-header">
            <h3>adoptedStyleSheet() — signal-driven CSSStyleSheet</h3>
            <span class="badge badge-violet">adopted sheets</span>
        </div>
        <div class="card-body">
            <div class="code"><span class="kw">const</span> sheet = <span class="fn">adoptedStyleSheet</span>(shadowRoot, () =&gt; <span class="str">\`
  :host { font-size: \${$size()}px; font-weight: \${$weight()}; }
\`</span>);
shadowRoot.adoptedStyleSheets = [sheet];</div>
            <div class="divider"></div>
            <div class="row" style="margin-bottom:.75rem">
                <label class="label">Size: <span id="size-label">16</span>px</label>
                <input id="size-range" type="range" min="10" max="32" value="16" style="accent-color:#4f46e5">
            </div>
            <div class="row" style="margin-bottom:.75rem" id="weight-row"></div>
            <div class="row" style="margin-bottom:.75rem" id="family-row"></div>
            <div id="preview" style="padding:1rem;border:1px solid #e2e8f0;border-radius:8px;transition:all .15s">
                The quick brown fox jumps over the lazy dog.<br>
                ABCDEFGHIJKLMNOPQRSTUVWXYZ 0123456789
            </div>
        </div>
    `;
    demo.appendChild(card);

    const preview = card.querySelector<HTMLElement>('#preview')!;

    // Wire signals to inline preview styles (simulates adoptedStyleSheets)
    import('../packages/core/src/signal.js').then(({ createEffect }) => {
        createEffect(() => {
            preview.style.fontSize   = `${$size()}px`;
            preview.style.fontWeight = $weight();
            preview.style.fontFamily = $family();
            preview.style.color      = $color();
        });
    });

    card.querySelector('#size-range')!.addEventListener('input', (e: Event) => {
        $size.set(Number((e.target as HTMLInputElement).value));
        card.querySelector('#size-label')!.textContent = (e.target as HTMLInputElement).value;
    });

    const weights = ['400', '600', '800'] as const;
    const wRow = card.querySelector('#weight-row')!;
    weights.forEach(w => {
        const btn = document.createElement('button');
        btn.textContent = `weight ${w}`;
        btn.style.cssText = 'background:#e2e8f0;color:#334155;border:none;border-radius:6px;padding:.3rem .75rem;font-size:.82rem;cursor:pointer';
        btn.addEventListener('click', () => $weight.set(w));
        wRow.appendChild(btn);
    });

    const families = ['sans-serif', 'monospace', 'serif'] as const;
    const fRow = card.querySelector('#family-row')!;
    families.forEach(f => {
        const btn = document.createElement('button');
        btn.textContent = f;
        btn.style.cssText = `background:#e2e8f0;color:#334155;border:none;border-radius:6px;padding:.3rem .75rem;font-size:.82rem;cursor:pointer;font-family:${f}`;
        btn.addEventListener('click', () => $family.set(f));
        fRow.appendChild(btn);
    });

    return wrap;
}
AdoptedStyleSheet.storyName = '2 · adoptedStyleSheet() — signal-driven CSSStyleSheet';

// ── Meta ───────────────────────────────────────────────────────────────────────

const meta: Meta = {
    title: 'micron/04 · CSS Signals',
    parameters: {
        docs: {
            description: {
                component: `
**\`cssSignal(), cssVar(), defineTheme(), adoptedStyleSheet()\`**

CSS Custom Properties are the zero-overhead bridge between JS signals and CSS.
A single \`style.setProperty('--x-bg', value)\` write propagates to every CSS rule
referencing \`var(--x-bg)\` — no per-element JS, no class toggling, no layout recalc
for non-layout properties. The browser's style engine does all the work.
                `,
            },
        },
    },
};

export default meta;
