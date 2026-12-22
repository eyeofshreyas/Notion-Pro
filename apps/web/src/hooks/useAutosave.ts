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
//
// At most one `save()` call is ever in flight. If the debounce timer fires
// again while a previous save hasn't settled yet, the new save is deferred
// instead of firing concurrently — two PATCHes in flight at once would both
// carry whatever version/baseline the caller captured before either
// resolved, and the server would reject the second as a conflict even though
// it's really just the same user's next edit racing their own prior save.
// Once the in-flight save settles, a deferred save fires immediately (no
// extra debounce wait) for the latest value, but only if it actually changed
// since the save that's finishing was started.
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
  const mountedRef = useRef(true);

  const inFlightRef = useRef(false);
  const pendingRef = useRef(false);
  const savingValueRef = useRef(value);
  const latestValueRef = useRef(value);
  latestValueRef.current = value;

  useEffect(() => {
    // Reset on every (re)mount, not just on initial render — StrictMode's
    // dev-only mount/cleanup/remount replay would otherwise leave this
    // stuck at `false` after the simulated unmount, since only the cleanup
    // below ever used to touch it.
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }

    let hasFired = false;

    const timer = setTimeout(() => {
      hasFired = true;
      runSave(value);
    }, delayMs);

    function runSave(valueToSave: T) {
      if (inFlightRef.current) {
        // A save is already in flight — don't fire a second concurrent one.
        // Remember that a newer value showed up; retryIfPending() picks it
        // up once the in-flight save settles.
        pendingRef.current = true;
        return;
      }

      inFlightRef.current = true;
      savingValueRef.current = valueToSave;
      if (mountedRef.current) setStatus('saving');

      saveRef.current(valueToSave).then(
        () => {
          inFlightRef.current = false;
          if (mountedRef.current) {
            setStatus('saved');
            setError(null);
          }
          retryIfPending();
        },
        (err: unknown) => {
          inFlightRef.current = false;
          if (mountedRef.current) {
            setStatus('error');
            setError(err);
          }
          retryIfPending();
        },
      );
    }

    function retryIfPending() {
      if (!pendingRef.current) return;
      pendingRef.current = false;
      // Only re-save if the value actually moved on since the save that just
      // finished was started — otherwise this would re-send an identical
      // save for no reason.
      if (latestValueRef.current !== savingValueRef.current) {
        runSave(latestValueRef.current);
      }
    }

    return () => {
      clearTimeout(timer);
      // The form this hook lives in is keyed by note id (remounts on
      // navigation) — so a plain clearTimeout here would silently discard
      // the user's last edit if they navigate away inside the debounce
      // window. `!mountedRef.current` means this cleanup is the real
      // unmount, not just a re-run for a newer value: the mountedRef effect
      // above is declared first, so its cleanup already flipped the flag
      // earlier in this same unmount pass, while a plain value-change
      // cleanup never touches it. Flush the pending save instead of
      // dropping it; `runSave`'s own mountedRef checks already make it safe
      // to fire post-unmount (it just won't touch `status`/`error` state).
      if (!hasFired && !mountedRef.current) {
        runSave(value);
      }
    };
  }, [value, delayMs]);

  return { status, error };
}
