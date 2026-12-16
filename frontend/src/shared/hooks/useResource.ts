import { useEffect, useState } from 'react';

/** Last result per key, so returning to a page shows it at once while it refreshes. */
const cache = new Map<string, unknown>();

/** Forget every cached result: on sign-in, sign-out or an account change. */
export function clearResourceCache() { cache.clear(); }

/**
 * Load data and reload it whenever `revision` changes.
 * With a `key`, the last result is remembered across visits: a page opened again shows it
 * immediately (no loading state) and quietly replaces it once the fresh copy arrives.
 */
export function useResource<T>(load: (signal: AbortSignal) => Promise<T>, revision: number, key?: string) {
  const [data, setData] = useState<T | undefined>(() => key === undefined ? undefined : cache.get(key) as T | undefined);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    load(controller.signal).then(value => {
      if (controller.signal.aborted) return;
      if (key !== undefined) cache.set(key, value);
      setData(value);
    }).catch(error => {
      if (!controller.signal.aborted) setError(error instanceof Error ? error.message : 'Could not load records.');
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [load, revision, key]);
  return { data, error, loading };
}
