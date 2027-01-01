import { EventEmitter } from 'node:events';

const FIRST_RETRY_MS = 30_000;

// Runs every source on its own timer. A source that fails keeps its last good
// data, waits longer after each failure, and never affects the others.
export class Scheduler extends EventEmitter {
  #timers = new Map();
  #states = new Map();
  #store;
  #stopped = false;

  constructor(sources, store) {
    super();
    this.#store = store;
    for (const source of sources) {
      const saved = store.load(source.id);
      this.#states.set(source.id, {
        source,
        updatedAt: saved?.updatedAt ?? null,
        metrics: saved?.metrics ?? {},
        data: saved?.data ?? null,
        error: null,
        failures: 0,
        nextAt: null,
      });
    }
  }

  start(now = Date.now()) {
    let position = 0;
    for (const state of this.#states.values()) {
      const age = state.updatedAt ? now - state.updatedAt : Infinity;
      // Spread the first calls out a little instead of firing them all at once.
      const wait = Math.max(state.source.every - age, position++ * 150);
      this.#plan(state, Math.min(wait, state.source.every));
    }
  }

  stop() {
    this.#stopped = true;
    for (const timer of this.#timers.values()) clearTimeout(timer);
  }

  get(id) {
    return this.#states.get(id);
  }

  summary() {
    return [...this.#states.values()].map(describe);
  }

  async run(id) {
    const state = this.#states.get(id);
    try {
      const result = await state.source.collect();
      if (this.#stopped) return;
      const now = Date.now();
      this.#store.save(id, result, now);
      Object.assign(state, { ...result, updatedAt: now, error: null, failures: 0 });
    } catch (err) {
      if (this.#stopped) return;
      state.failures++;
      state.error = err.message;
      state.retryAfterMs = err.retryAfterMs ?? 0;
    }
    this.#plan(state, state.failures ? backoff(state) : state.source.every);
    this.emit('update', describe(state));
  }

  #plan(state, wait) {
    state.nextAt = Date.now() + wait;
    clearTimeout(this.#timers.get(state.source.id));
    this.#timers.set(state.source.id, setTimeout(() => this.run(state.source.id), wait));
  }
}

export function backoff({ source, failures, retryAfterMs = 0 }) {
  return Math.max(retryAfterMs, Math.min(source.every, FIRST_RETRY_MS * 2 ** (failures - 1)));
}

function describe({ source, updatedAt, metrics, error, nextAt }) {
  const { id, name, place, publisher, home, every, kind = 'data' } = source;
  return { id, name, place, publisher, home, every, kind, updatedAt, nextAt, metrics, error };
}
