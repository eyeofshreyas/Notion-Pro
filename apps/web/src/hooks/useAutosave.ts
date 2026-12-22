import { useEffect, useRef, useState } from 'react';

export type AutosaveStatus = 'idle' | 'saving' | 'saved' | 'error';

export interface UseAutosaveResult {
  status: AutosaveStatus;
  error: unknown;
}

// Debounces `value` changes by `delayMs` (800ms default, per ADR 0009) before
// calling `save`. The initial render never triggers a save — a freshly
// loaded note shouldn't autosave itself back unchanged the moment it's
// displayed; only a real edit (a value change after mount) starts the timer.
export function useAutosave<T>(
  value: T,
  save: (value: T) => Promise<unknown>,
  options?: { delayMs?: number },
): UseAutosaveResult {
  const delayMs = options?.delayMs ?? 800;
  const [status, setStatus] = useState<AutosaveStatus>('idle');
  const [error, setError] = useState<unknown>(null);

  // Ref, not a dep: `save` is a fresh closure every render in the caller
  // (it captures e.g. the latest contentVersion) — putting it in the effect's
  // dep array would re-debounce on every render even with an unchanged
  // value. The ref always has the latest closure when the timer fires.
  const saveRef = useRef(save);
  saveRef.current = save;

  const isFirstRender = useRef(true);

  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }

    let cancelled = false;
    const timer = setTimeout(() => {
      setStatus('saving');
      saveRef.current(value).then(
        () => {
          if (!cancelled) {
            setStatus('saved');
            setError(null);
          }
        },
        (err: unknown) => {
          if (!cancelled) {
            setStatus('error');
            setError(err);
          }
        },
      );
    }, delayMs);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [value, delayMs]);

  return { status, error };
}
