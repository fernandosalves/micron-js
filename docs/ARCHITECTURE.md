# micron — Architecture

> A next-generation web component framework built on four bets that no existing framework has fully taken.

---

## The Four Bets

### Bet 1 — Reactive core in WebAssembly

Every existing framework runs its reactive engine in JavaScript. V8 is fast, but it garbage-collects, JIT-pauses, and shares a thread with everything else. The signal graph — node creation, dependency tracking, topological sort, scheduled flush — is a tight inner loop that benefits enormously from predictable linear memory and zero GC. We write the reactive core in Rust, compile to WASM, and expose a thin JS binding layer. Sub-microsecond signal propagation. Zero GC pauses in the hot path.

```
JS Signal API  →  WASM Reactive Core (Rust)
  .set()             Atomics.store() into SAB slot
  .get()             Linear memory read
  .subscribe()       Push subscription into WASM graph
  scheduler flush    Topological sort + notify in WASM
```

### Bet 2 — Signals live in SharedArrayBuffer

Signal *values* (for scalars: number, boolean, null) are stored in a `SharedArrayBuffer`. Workers, the main thread, and the WASM module all read the same memory with `Atomics`. No `postMessage`. No structured clone. No serialization. A signal write is one `Atomics.store`; a signal read is one `Atomics.load`. Cross-thread reactive state without a message bus.

For complex values (objects, arrays, strings), the SAB holds a 32-bit version counter. Each context keeps a local copy. On version mismatch, the consumer re-fetches via a `BroadcastChannel`. This keeps the hot path (numeric state changes) at zero cost while supporting complex payloads.

```
SharedArrayBuffer layout (per signal slot, 8 bytes):
  [0..3] Int32   — version counter (Atomics.store / Atomics.load)
  [4..7] Float32 — scalar value (for numeric signals, zero-copy)
```

### Bet 3 — Off-main-thread rendering

The main thread does exactly one thing: apply a stream of typed DOM patches. Everything else — template evaluation, prop diffing, effect scheduling, list reconciliation — runs in a dedicated `RenderWorker`. The main thread never blocks on framework work. A 200ms data fetch does not jank the UI. A complex list re-render does not drop frames.

```
Main Thread:  [DOM Patcher] ← patch channel ← [Render Worker]
                 ↑ only paints                    ↑ all the work
                                         [WASM Core] [Signals]
```

The DOM patch protocol is a typed binary format: a `Uint8Array` ring buffer where each patch is a fixed-size record. Patch types: `SET_TEXT`, `SET_ATTR`, `REMOVE_ATTR`, `INSERT_NODE`, `REMOVE_NODE`, `MOVE_NODE`, `SET_PROP`, `SET_STYLE`. The main thread reads the ring buffer, applies patches in order, and advances the read pointer. No JSON. No object allocation in the hot path.

### Bet 4 — Binary resumability via WASM memory snapshot

Server-side rendering today means: render HTML, serialize state to JSON, ship both, hydrate by re-running component constructors on the client against the JSON. This pays the render cost twice and the serialization cost once.

micron's server captures a **binary snapshot of the WASM linear memory** after rendering. This snapshot is a `Uint8Array` embedded in the HTML as a base64 blob or served as a separate resource. The client downloads it, calls `WebAssembly.Memory.grow()` as needed, copies the snapshot bytes in, and the reactive graph is instantly live — all signal values, all component states, all subscription edges — without re-running a single constructor. True resumability: the client *continues*, it does not *restart*.

---

## Component API

No JSX. No template strings. No build step required for the primitive API (though a compiler layer optimizes it). Components are pure TypeScript functions that build a typed element tree using `el()`, `text()`, `each()`, `when()`, and the signal primitives.

```typescript
import { $, el, text, each, when, on, bind, component } from '@micron/core';

export default component('x-todo-list', () => {
  const items  = $<string[]>([]);
  const input  = $('');
  const filter = $<'all' | 'done'>('all');

  const add = () => {
    if (!input().trim()) return;
    items.update(list => [...list, input()]);
    input.set('');
  };

  const filtered = $computed(() =>
    filter() === 'done'
      ? items().filter(i => i.startsWith('✓'))
      : items()
  );

  return el('div', { class: 'todo' }, [
    el('input', { ...bind(input), placeholder: 'Add item…' }),
    el('button', { ...on('click', add) }, text('Add')),
    el('ul', each(filtered, (item, i) =>
      el('li', { key: i }, text(item))
    )),
    when(
      $computed(() => items().length === 0),
      el('p', text('Nothing yet.')),
    ),
  ]);
});
```

**Key properties:**
- The `el()` tree is a lightweight JS object — an **Element Descriptor** (`EdNode`). It is never a real DOM node until the patcher processes it.
- `$()` creates a signal. `$computed()` creates a derived signal. Both are tracked by the WASM scheduler.
- `each()` and `when()` are structural descriptors, not control-flow functions. The reconciler handles keyed list diffing in the RenderWorker.
- `bind()` returns `{ value: signal, onInput: setter }` props — two-way binding as a plain object spread.
- Components are registered as Custom Elements. The framework wraps `setup()` in a `connectedCallback`. Props come through attributes (scalars) or DOM properties (complex).

---

## Thread Architecture

```
┌──────────────────────────────────────────────────────────────────┐
│  Browser Process                                                 │
│                                                                  │
│  ┌─────────────────────────────────────┐                         │
│  │  Main Thread                        │                         │
│  │  ┌─────────────────────────────┐   │                         │
│  │  │  DomPatcher                 │   │                         │
│  │  │  • reads patch ring buffer  │   │                         │
│  │  │  • calls DOM APIs           │   │                         │
│  │  │  • zero framework JS        │   │                         │
│  │  └─────────────────────────────┘   │                         │
│  │            ↑ SAB patch channel     │                         │
│  └────────────┼────────────────────────┘                        │
│               │                                                  │
│  ┌────────────┼────────────────────────┐                        │
│  │  Render Worker                       │                        │
│  │  ┌─────────────────────────────┐    │                        │
│  │  │  ComponentTree evaluator    │    │                        │
│  │  │  EdNode → PatchRecord       │    │                        │
│  │  │  List reconciler (keyed)    │    │                        │
│  │  │  Effect scheduler           │    │                        │
│  │  └──────────────┬──────────────┘    │                        │
│  │                 │ WASM call         │                        │
│  │  ┌──────────────▼──────────────┐    │                        │
│  │  │  WASM Reactive Core (Rust)  │    │                        │
│  │  │  • Signal graph             │    │                        │
│  │  │  • Topo sort scheduler      │    │                        │
│  │  │  • Subscription tracking    │    │                        │
│  │  └──────────────┬──────────────┘    │                        │
│  │                 │ Atomics.store     │                        │
│  │  ┌──────────────▼──────────────┐    │                        │
│  │  │  SharedArrayBuffer          │    │                        │
│  │  │  (signal slots)             │◄───┼── Compute Workers      │
│  │  └─────────────────────────────┘    │   (read signals,       │
│  └──────────────────────────────────────┘    write results)     │
│                                                                  │
│  ┌─────────────────────────────────────┐                        │
│  │  Service Worker                     │                        │
│  │  • Intercepts fetch (prefetch)      │                        │
│  │  • Serves WASM module from cache    │                        │
│  │  • Streams SSR response             │                        │
│  └─────────────────────────────────────┘                        │
└──────────────────────────────────────────────────────────────────┘
```

---

## Package Structure

```
micron/
  packages/
    core/           Signal primitives, scheduler, component, hyperscript
    worker/         RenderWorker, DomPatcher, patch protocol
    wasm/           Rust reactive core + TS bindings + TS fallback
    css/            Reactive CSS Custom Properties bridge
    router/         Edge-native typed file-system router
    ai/             stream(), infer() — first-class AI primitives
    islands/        Binary resumability (WASM snapshot)
    compiler/       (future) Build-time optimization pass
```

---

## DOM Patch Protocol

Patches are fixed-size binary records in a `SharedArrayBuffer` ring buffer. The main thread reads from the head, the render worker writes to the tail.

```
PatchRecord (16 bytes):
  [0]    u8    — PatchType
  [1]    u8    — flags
  [2..3] u16   — string table index (for attr name / tag name)
  [4..7] u32   — node ID (maps to real DOM node via WeakMap)
  [8..15] f64  — payload (scalar) OR string table index (u32) in [8..11]

PatchType enum:
  0x01  SET_TEXT    node.textContent = strings[payload]
  0x02  SET_ATTR    node.setAttribute(strings[nameIdx], strings[payload])
  0x03  REMOVE_ATTR node.removeAttribute(strings[nameIdx])
  0x04  SET_PROP    node[strings[nameIdx]] = decode(payload)
  0x05  INSERT      parent.insertBefore(create(strings[nameIdx]), refId)
  0x06  REMOVE      node.remove()
  0x07  MOVE        parent.insertBefore(node, refId)
  0x08  SET_STYLE   node.style.setProperty(strings[nameIdx], strings[payload])
  0x09  REPLACE     node.replaceWith(create(strings[nameIdx]))
  0x0A  CLASS_ADD   node.classList.add(strings[nameIdx])
  0x0B  CLASS_REM   node.classList.remove(strings[nameIdx])
  0x0C  COMMIT      flush marker — main thread acknowledges up to this point
```

The string table is a separate `SharedArrayBuffer` segment — a packed UTF-8 byte array with an index array. New strings are appended; the index grows monotonically. Both sides share the same string table.

---

## CSS Signals

CSS Custom Properties are the zero-overhead bridge between JS signals and CSS. A style signal writes to `element.style.setProperty('--x-var-N', value)` on the element's shadow host, and CSS reads it via `var(--x-var-N)`. No class toggles, no inline style objects, no layout recalculations for non-layout properties.

```typescript
import { $, cssSignal } from '@micron/css';

const $theme = $<'light' | 'dark'>('light');

// Bind signal to CSS custom property on :root
const theme = cssSignal({
  '--x-bg':    $theme.map(t => t === 'dark' ? '#0f172a' : '#ffffff'),
  '--x-fg':    $theme.map(t => t === 'dark' ? '#e2e8f0' : '#0f172a'),
  '--x-radius': $('8px'),
});

// Toggle with zero style recalculation for non-layout props
$theme.set('dark');
```

---

## Resumability Flow

```
Server                              Client
──────                              ──────
1. Run component setup()            5. Receive HTML + <x-snapshot> blob
2. Evaluate initial render          6. Download WASM module (cached SW)
3. Write HTML to stream             7. Restore memory from snapshot
4. Dump WASM linear memory          8. ← Already interactive, zero re-render
   → base64 → <x-snapshot>            Subscribe to DOM events
                                       Signal writes propagate normally
```

The snapshot is 10–50 KB for a typical page (WASM memory is compact — signals are a few bytes each, the component tree a few hundred bytes). Brotli-compressed it's < 5 KB in most cases. The snapshot is embedded as a `<script type="x-snapshot">` tag or served as a separate `.snap` asset via the Service Worker.

---

## Compiler (future)

The call-tree approach (`el()`, `text()`, `each()`) is fully optimizable at build time. A build-time pass:

1. Analyzes which signals each `el()` subtree reads.
2. Splits the tree into **static segments** (no signals) and **reactive nodes** (signal-dependent).
3. Generates a flat update function per reactive node: "when `$count` changes, call `patchText(nodeId, String(count()))`" directly — bypassing the full tree evaluation.
4. Emits a binary Component IR (`.xcmp`) instead of JS. The runtime loads `.xcmp` files directly; no JS eval at startup.

This is where the WASM advantage compounds: the compiler emits IR that the WASM runtime can execute 10× faster than equivalent JS because it's a tight loop over linear memory with no heap allocation.

---

## What this unlocks

| Problem | Today's answer | X's answer |
|---|---|---|
| Main thread jank | React Concurrent Mode (still main thread) | RenderWorker — main thread only paints |
| Cross-thread state | postMessage + serialize | SharedArrayBuffer — zero-copy |
| Hydration cost | Re-run all constructors | WASM snapshot restore — zero re-run |
| Reactive overhead | JS GC + V8 JIT variance | Rust linear memory — predictable |
| CSS updates | JS style mutations / class toggles | CSS Custom Property signals — browser handles |
| Bundle size | Tree-shake what you don't import | Compiler IR — zero JS for static subtrees |
| AI streaming | Addon directive | `stream()` / `infer()` core primitives |
| Type safety | Props declared separately | `component()` infers everything from setup() |
