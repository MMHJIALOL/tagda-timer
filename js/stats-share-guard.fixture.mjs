/* A Durable Object runtime for tests: the real StatsGuard class, durable
 * storage that outlives the instance, one instance per name, and requests
 * serialised the way the runtime serialises them. `restart()` drops every
 * instance and keeps every storage map, so a test can show that a counter or a
 * flag survived eviction instead of living in the object's memory. */
import { StatsGuard } from './stats-share-guard.js';

export function guardRuntime() {
  const stores = new Map(), objects = new Map();
  let requests = 0, broken = false, refuse = null;
  const storage = map => ({
    async get(key) { const held = map.get(key); return held === undefined ? undefined : structuredClone(held); },
    async put(key, value) { map.set(key, structuredClone(value)); },
    async delete(key) { map.delete(key); },
    async setAlarm(when) { map.set('test:alarm', when); },
  });
  const instance = name => {
    let held = objects.get(name);
    if (!held) {
      if (!stores.has(name)) stores.set(name, new Map());
      held = new StatsGuard({ storage: storage(stores.get(name)) });
      objects.set(name, held);
    }
    return held;
  };
  return {
    namespace: {
      idFromName: name => name,
      get: id => ({
        async fetch(url, init = {}) {
          requests += 1;
          if (broken || refuse?.(JSON.parse(init.body))) throw new Error('object unavailable');
          return instance(id).fetch(new Request(url, init));
        },
      }),
    },
    restart() { objects.clear(); },
    alarm(name) { return instance(name).alarm(); },
    break() { broken = true; },
    refuseWhen(predicate) { refuse = predicate; },
    get requests() { return requests; },
    store: name => stores.get(name),
  };
}

export const testIngress = { limit: async () => ({ success: true }) };
