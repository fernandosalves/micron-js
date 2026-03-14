/**
 * micron — Microtask scheduler
 *
 * Batches all pending effect runs into a single microtask flush.
 * Uses queueMicrotask() for synchronous-feeling updates without blocking.
 */

type Task = () => void;

class MicrotaskScheduler {
    private _queue   = new Set<Task>();
    private _pending = false;
    private _generation = 0;

    schedule(task: Task): void {
        this._queue.add(task);
        if (!this._pending) {
            this._pending = true;
            queueMicrotask(() => this._flush());
        }
    }

    /** Run all pending tasks immediately (synchronous). Used in tests. */
    flushSync(): void {
        this._flush();
    }

    private _flush(): void {
        this._pending = false;
        const gen = ++this._generation;

        // Snapshot the queue so tasks scheduled during flush go to next tick
        const tasks = Array.from(this._queue);
        this._queue.clear();

        for (const task of tasks) {
            if (this._generation !== gen) break; // preempted by flushSync
            try {
                task();
            } catch (err) {
                console.error('[micron] Uncaught effect error:', err);
            }
        }

        // If tasks were added during flush, schedule another microtask
        if (this._queue.size > 0 && !this._pending) {
            this._pending = true;
            queueMicrotask(() => this._flush());
        }
    }
}

export const Scheduler = new MicrotaskScheduler();
