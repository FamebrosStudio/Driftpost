// A cache belongs to one authorization scope. Invalidation also retires in-flight
// work, so a response from a previous sign-in cannot repopulate the active cache.
export function createScopedAsyncCache(load, fallback, ttlMs) {
  let state = null;
  const clear = () => { state = null; };
  const get = async (scope) => {
    if (!scope) {
      clear();
      return fallback;
    }
    if (!state || state.scope !== scope) state = { scope, value: null, at: 0, pending: null };
    const entry = state;
    if (entry.value && Date.now() - entry.at < ttlMs) return entry.value;
    if (entry.pending) return entry.pending;
    entry.pending = (async () => {
      try {
        const value = await load(scope);
        if (state !== entry) return fallback;
        if (value != null) {
          entry.value = value;
          entry.at = Date.now();
          return value;
        }
        return fallback;
      } catch {
        return fallback;
      } finally {
        entry.pending = null;
      }
    })();
    return entry.pending;
  };
  return { get, clear };
}
