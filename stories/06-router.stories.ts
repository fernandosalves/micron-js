import type { Meta } from '@storybook/html';
import { $, $computed, createEffect } from '../packages/core/src/signal.js';
import { XRouter, defineRoute, matchPath, buildPath } from '../packages/router/src/router.js';

const BASE = `
* { box-sizing: border-box; }
body, :host { font-family: system-ui, sans-serif; margin: 0; }
.demo { max-width: 720px; display: flex; flex-direction: column; gap: 1.5rem; padding: 1.5rem; }
.card { border: 1px solid #e2e8f0; border-radius: 10px; overflow: hidden; background: white; }
.card-header { background: linear-gradient(135deg,#0f172a,#1e293b); color: white; padding: .7rem 1rem; display: flex; align-items: center; justify-content: space-between; }
.card-header h3 { margin: 0; font-size: .95rem; }
.badge { font-size:.68rem;font-weight:700;padding:.15rem .55rem;border-radius:4px;text-transform:uppercase;letter-spacing:.06em; }
.badge-blue   { background: #2563eb; }
.badge-violet { background: #7c3aed; }
.badge-green  { background: #16a34a; }
.card-body { padding: 1rem 1.2rem; }
.code { background: #0f172a; color: #94a3b8; font-family: monospace; font-size: .78rem; border-radius: 8px; padding: .75rem 1rem; line-height: 1.65; margin-bottom: .75rem; white-space: pre; overflow-x: auto; }
.code .kw { color: #c084fc; } .code .fn { color: #86efac; } .code .str { color: #f9a8d4; } .code .cm { color: #475569; }
.divider { border-top: 1px solid #f1f5f9; margin: .75rem 0; }
.label { font-size: .78rem; font-weight: 600; color: #64748b; text-transform: uppercase; letter-spacing: .05em; margin-bottom: .35rem; }
.row { display: flex; gap: .75rem; align-items: center; flex-wrap: wrap; }
button { border: none; border-radius: 6px; padding: .4rem .9rem; font-size: .85rem; cursor: pointer; font-weight: 500; }
button.primary   { background: #4f46e5; color: white; }
button.primary:hover { background: #4338ca; }
button.secondary { background: #e2e8f0; color: #334155; }
button.secondary:hover { background: #cbd5e1; }
button.active    { background: #0f172a; color: white; }
/* Router demo */
.router-shell { border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden; }
.router-nav { display: flex; gap: 0; background: #f8fafc; border-bottom: 1px solid #e2e8f0; }
.router-nav button { background: none; border: none; border-bottom: 2px solid transparent; border-radius: 0; padding: .6rem 1.1rem; font-size: .85rem; color: #64748b; cursor: pointer; transition: all .15s; }
.router-nav button:hover { color: #0f172a; }
.router-nav button.active { color: #4f46e5; border-bottom-color: #4f46e5; background: white; font-weight: 600; }
.router-view { padding: 1rem 1.2rem; min-height: 120px; }
.breadcrumb { font-size: .78rem; color: #94a3b8; font-family: monospace; background: #f1f5f9; padding: .3rem .7rem; border-radius: 4px; margin-bottom: .75rem; display: block; }
.page-title { font-size: 1.1rem; font-weight: 700; color: #0f172a; margin: 0 0 .5rem; }
.page-body  { font-size: .88rem; color: #475569; }
.pill { background: #ede9fe; color: #5b21b6; padding: .15rem .55rem; border-radius: 4px; font-family: monospace; font-size: .78rem; font-weight: 600; }
.spinner { display: inline-block; width: 16px; height: 16px; border: 2px solid #e2e8f0; border-top-color: #4f46e5; border-radius: 50%; animation: spin .6s linear infinite; vertical-align: middle; margin-right: .4rem; }
@keyframes spin { to { transform: rotate(360deg); } }
.error-box { background: #fef2f2; border: 1px solid #fca5a5; color: #991b1b; border-radius: 6px; padding: .6rem .9rem; font-size: .85rem; }
.user-card { display: flex; align-items: center; gap: .75rem; padding: .75rem 1rem; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; }
.avatar { width: 40px; height: 40px; border-radius: 50%; background: #818cf8; display: flex; align-items: center; justify-content: center; color: white; font-weight: 700; font-size: 1rem; flex-shrink: 0; }
.log { background: #0f172a; color: #94a3b8; font-family: monospace; font-size: .75rem; border-radius: 8px; padding: .75rem 1rem; max-height: 130px; overflow-y: auto; line-height: 1.65; }
.log .ts  { color: #475569; margin-right: .4rem; }
.log .ev  { color: #86efac; }
.log .val { color: #fbbf24; }
`;

// ── Mock data ──────────────────────────────────────────────────────────────────

const USERS: Record<string, { name: string; role: string; joined: string }> = {
    '1': { name: 'Ada Lovelace',    role: 'Engineering',  joined: '2023-01' },
    '2': { name: 'Alan Turing',     role: 'Research',     joined: '2023-03' },
    '3': { name: 'Grace Hopper',    role: 'Architecture', joined: '2022-11' },
};

const POSTS: Array<{ id: string; title: string; author: string }> = [
    { id: '1', title: 'Introducing micron',   author: 'Ada' },
    { id: '2', title: 'WASM Reactive Core Deep Dive', author: 'Alan' },
    { id: '3', title: 'SAB Signals Explained',     author: 'Grace' },
];

function delay(ms: number): Promise<void> {
    return new Promise(r => setTimeout(r, ms));
}

// ── Story 1 — XRouter memory mode ─────────────────────────────────────────────

export function RouterDemo(): HTMLElement {
    const wrap = document.createElement('div');
    wrap.innerHTML = `<style>${BASE}</style>`;
    const demo = document.createElement('div');
    demo.className = 'demo';
    wrap.appendChild(demo);

    // Routes
    const homeRoute = defineRoute({
        path: '/',
        component: () => `<h2 class="page-title">Home</h2><p class="page-body">Welcome to micron. Navigate using the tabs above.</p>`,
    });

    const usersRoute = defineRoute({
        path: '/users',
        loader: async () => { await delay(300); return Object.entries(USERS).map(([id, u]) => ({ id, ...u })); },
        component: ({ data, loading }) => {
            if (loading.peek()) return `<span class="spinner"></span> Loading users…`;
            const users = (data.peek() as any[]) ?? [];
            return `<h2 class="page-title">Users</h2>
                <div style="display:flex;flex-direction:column;gap:.4rem">
                ${users.map(u => `<div class="user-card"><div class="avatar">${u.name[0]}</div><div><div style="font-weight:600">${u.name}</div><div style="font-size:.8rem;color:#64748b">${u.role}</div></div></div>`).join('')}
                </div>`;
        },
    });

    const userRoute = defineRoute<{ id: string }, typeof USERS[string] | null>({
        path: '/users/:id',
        loader: async ({ id }) => { await delay(200); return USERS[id] ?? null; },
        component: ({ params, data, loading, error }) => {
            if (loading.peek()) return `<span class="spinner"></span> Loading user ${params.peek().id}…`;
            if (error.peek()) return `<div class="error-box">${String(error.peek())}</div>`;
            const user = data.peek();
            if (!user) return `<div class="error-box">User not found: <strong>${params.peek().id}</strong></div>`;
            return `<h2 class="page-title">${user.name}</h2>
                <p class="page-body">Role: <span class="pill">${user.role}</span> &nbsp; Joined: <span class="pill">${user.joined}</span></p>`;
        },
    });

    const postsRoute = defineRoute({
        path: '/posts',
        component: () => `<h2 class="page-title">Posts</h2>
            <div style="display:flex;flex-direction:column;gap:.4rem">
            ${POSTS.map(p => `<div style="padding:.5rem .75rem;background:#f8fafc;border:1px solid #e2e8f0;border-radius:6px"><strong>${p.title}</strong> <span style="font-size:.78rem;color:#94a3b8">— ${p.author}</span></div>`).join('')}
            </div>`,
    });

    const notFoundRoute = defineRoute({
        path: '*',
        component: ({ pathname }) => `<div class="error-box">404 — <code>${pathname.peek()}</code> not found</div>`,
    });

    const router = new XRouter({
        mode:   'memory',
        routes: [homeRoute.def, usersRoute.def, userRoute.def, postsRoute.def, notFoundRoute.def],
    });

    const card = document.createElement('div');
    card.className = 'card';
    card.innerHTML = `
        <div class="card-header">
            <h3>XRouter — memory mode · typed navigation · async loader</h3>
            <span class="badge badge-blue">router</span>
        </div>
        <div class="card-body">
            <div class="code"><span class="kw">const</span> userRoute = <span class="fn">defineRoute</span>&lt;{id:string}, User&gt;({
  path:      <span class="str">'/users/:id'</span>,
  loader:    ({ id }) =&gt; fetchUser(id),  <span class="cm">// TypeScript infers return type</span>
  component: ({ params, data, loading }) =&gt; el(...)
});

<span class="cm">// Typed navigation — TS error if params don't match schema</span>
<span class="fn">userRoute.go</span>(router, { id: <span class="str">'1'</span> });  <span class="cm">// ✓ ok</span>
<span class="fn">userRoute.go</span>(router, { id: 42 });    <span class="cm">// ✗ TS error</span></div>
            <div class="router-shell" id="shell">
                <nav class="router-nav" id="nav"></nav>
                <div class="router-view" id="view">
                    <span style="color:#94a3b8;font-size:.85rem">Navigating…</span>
                </div>
            </div>
            <div class="divider"></div>
            <div class="label">Navigation log</div>
            <div class="log" id="log"></div>
        </div>
    `;
    demo.appendChild(card);

    const viewEl = card.querySelector<HTMLElement>('#view')!;
    const navEl  = card.querySelector<HTMLElement>('#nav')!;
    const logEl  = card.querySelector<HTMLElement>('#log')!;

    function addLog(event: string, value: string): void {
        const ts = new Date().toLocaleTimeString('en', { hour12: false });
        const line = document.createElement('div');
        line.innerHTML = `<span class="ts">${ts}</span><span class="ev">${event}</span> <span class="val">${value}</span>`;
        logEl.appendChild(line);
        logEl.scrollTop = logEl.scrollHeight;
    }

    // Nav buttons
    const navItems: Array<{ label: string; path: string }> = [
        { label: 'Home',      path: '/'         },
        { label: 'Users',     path: '/users'    },
        { label: 'User #1',   path: '/users/1'  },
        { label: 'User #99',  path: '/users/99' },
        { label: 'Posts',     path: '/posts'    },
        { label: '404 page',  path: '/oops'     },
    ];

    navItems.forEach(({ label, path }) => {
        const btn = document.createElement('button');
        btn.textContent = label;
        btn.addEventListener('click', async () => {
            navEl.querySelectorAll('button').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            addLog('navigate →', path);
            viewEl.innerHTML = `<span class="spinner"></span> Loading…`;
            const result = await router.navigate(path);
            if (!result.ok) {
                addLog('result', `❌ ${result.reason}`);
            } else {
                addLog('result', `✓ ${result.pathname}`);
            }
        });
        navEl.appendChild(btn);
    });

    // React to router state changes
    createEffect(() => {
        const matched = router.matched();
        if (!matched) {
            viewEl.innerHTML = '<div class="error-box">No route matched</div>';
            return;
        }
        const ctx = router.context();
        const html = typeof matched.component === 'function'
            ? matched.component(ctx as any)
            : '';
        const breadcrumb = `<code class="breadcrumb">${router.pathname()}</code>`;
        if (typeof html === 'string') {
            viewEl.innerHTML = breadcrumb + html;
        }
    });

    // Start at home
    setTimeout(() => {
        (navEl.querySelector('button') as HTMLButtonElement)?.click();
    }, 50);

    return wrap;
}
RouterDemo.storyName = '1 · XRouter — memory mode + async loader + typed params';

// ── Story 2 — matchPath / buildPath utilities ──────────────────────────────────

export function PathUtilities(): HTMLElement {
    const wrap = document.createElement('div');
    wrap.innerHTML = `<style>${BASE}</style>`;
    const demo = document.createElement('div');
    demo.className = 'demo';
    wrap.appendChild(demo);

    const card = document.createElement('div');
    card.className = 'card';
    card.innerHTML = `
        <div class="card-header">
            <h3>matchPath() + buildPath() — utilities</h3>
            <span class="badge badge-violet">path utils</span>
        </div>
        <div class="card-body">
            <div class="label">Pattern</div>
            <input id="pattern" value="/users/:id/posts/:slug" style="border:1px solid #cbd5e1;border-radius:6px;padding:.4rem .7rem;font-size:.85rem;width:100%;margin-bottom:.6rem">
            <div class="label">Test pathname</div>
            <input id="pathname" value="/users/42/posts/hello-world" style="border:1px solid #cbd5e1;border-radius:6px;padding:.4rem .7rem;font-size:.85rem;width:100%;margin-bottom:.6rem">
            <div class="divider"></div>
            <div class="label">matchPath() result</div>
            <div class="json-box" id="match-result" style="background:#0f172a;color:#86efac;font-family:monospace;font-size:.78rem;border-radius:8px;padding:.75rem 1rem;margin-bottom:.75rem;white-space:pre"></div>
            <div class="label">buildPath() with params</div>
            <div class="json-box" id="build-result" style="background:#0f172a;color:#86efac;font-family:monospace;font-size:.78rem;border-radius:8px;padding:.75rem 1rem;white-space:pre"></div>
        </div>
    `;
    demo.appendChild(card);

    const patternInput  = card.querySelector<HTMLInputElement>('#pattern')!;
    const pathnameInput = card.querySelector<HTMLInputElement>('#pathname')!;
    const matchResult   = card.querySelector<HTMLElement>('#match-result')!;
    const buildResult   = card.querySelector<HTMLElement>('#build-result')!;

    function update(): void {
        const pattern  = patternInput.value;
        const pathname = pathnameInput.value;

        const params = matchPath(pattern, pathname);
        matchResult.textContent = params === null
            ? 'null  // no match'
            : JSON.stringify(params, null, 2);

        if (params) {
            try {
                buildResult.textContent = buildPath(pattern, params);
            } catch (e) {
                buildResult.textContent = `Error: ${e instanceof Error ? e.message : String(e)}`;
            }
        } else {
            buildResult.textContent = '// no params to build from';
        }
    }

    patternInput.addEventListener('input', update);
    pathnameInput.addEventListener('input', update);
    update();

    return wrap;
}
PathUtilities.storyName = '2 · matchPath() + buildPath() — path utilities';

// ── Meta ───────────────────────────────────────────────────────────────────────

const meta: Meta = {
    title: 'micron/06 · Router',
    parameters: {
        docs: {
            description: {
                component: `
**\`XRouter, defineRoute<TParams, TData>(), matchPath(), buildPath()\`**

Type-safe routing where the entire chain flows from URL pattern → params schema →
loader return type → component props — no separate interface declarations.
The router runs in memory mode (no History API dependency) in these stories.
                `,
            },
        },
    },
};

export default meta;
