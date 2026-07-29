import { useEffect, useRef } from 'react';

/**
 * Runs `callback` immediately and then every `intervalMs`, until the
 * component unmounts or a value in `deps` changes. Pass `null`/`0` for
 * `intervalMs` to disable (e.g. while a required id isn't available yet).
 *
 * Replaces the old Socket.io push events across the app — see the
 * migration plan for which poll interval maps to which former event.
 */
export function usePolling(callback, intervalMs, deps = []) {
  const savedCallback = useRef(callback);
  savedCallback.current = callback;

  useEffect(() => {
    if (!intervalMs) return undefined;

    savedCallback.current();
    const id = setInterval(() => savedCallback.current(), intervalMs);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}
