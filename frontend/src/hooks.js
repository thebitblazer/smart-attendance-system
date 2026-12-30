import { useEffect, useRef } from 'react';

/** Runs an async function immediately and then every `delayMs` milliseconds. */
export default function usePolling(callback, delayMs, deps = []) {
  const saved = useRef(callback);
  saved.current = callback;

  useEffect(() => {
    let active = true;
    const run = async () => {
      if (!active) return;
      try {
        await saved.current();
      } catch {
        // Pages handle their own error state; polling should keep trying.
      }
    };
    run();
    if (!delayMs) return () => { active = false; };
    const timer = setInterval(run, delayMs);
    return () => {
      active = false;
      clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [delayMs, ...deps]);
}
