import { StrictMode } from 'react';
import { act, renderHook } from '@testing-library/react';
import { useAutosave } from './useAutosave';

test('debounces rapid value changes into a single save call', () => {
  vi.useFakeTimers();
  const save = vi.fn().mockResolvedValue(undefined);
  const { rerender } = renderHook(({ value }) => useAutosave(value, save, { delayMs: 800 }), {
    initialProps: { value: 'a' },
  });
  rerender({ value: 'ab' });
  rerender({ value: 'abc' });
  vi.advanceTimersByTime(800);
  expect(save).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledWith('abc');
  vi.useRealTimers();
});

test('reflects saving then saved status around a successful save', async () => {
  vi.useFakeTimers();
  const save = vi.fn().mockResolvedValue(undefined);
  const { result, rerender } = renderHook(
    ({ value }) => useAutosave(value, save, { delayMs: 10 }),
    {
      initialProps: { value: 'a' },
    },
  );
  rerender({ value: 'ab' });
  await act(() => vi.advanceTimersByTimeAsync(10));
  expect(result.current.status).toBe('saved');
  vi.useRealTimers();
});

test('reflects error status when save rejects', async () => {
  vi.useFakeTimers();
  const save = vi.fn().mockRejectedValue(new Error('boom'));
  const { result, rerender } = renderHook(
    ({ value }) => useAutosave(value, save, { delayMs: 10 }),
    {
      initialProps: { value: 'a' },
    },
  );
  rerender({ value: 'ab' });
  await act(() => vi.advanceTimersByTimeAsync(10));
  expect(result.current.status).toBe('error');
  vi.useRealTimers();
});

test('flushes a pending debounced save on unmount instead of dropping it', () => {
  vi.useFakeTimers();
  const save = vi.fn().mockResolvedValue(undefined);
  const { rerender, unmount } = renderHook(
    ({ value }) => useAutosave(value, save, { delayMs: 800 }),
    { initialProps: { value: 'a' } },
  );
  rerender({ value: 'ab' });
  // Unmount well inside the 800ms debounce window — the timer never fires.
  unmount();
  expect(save).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledWith('ab');
  vi.useRealTimers();
});

test('still debounces normally under StrictMode mount/cleanup/remount replay', () => {
  vi.useFakeTimers();
  const save = vi.fn().mockResolvedValue(undefined);
  const { rerender } = renderHook(({ value }) => useAutosave(value, save, { delayMs: 800 }), {
    initialProps: { value: 'a' },
    wrapper: StrictMode,
  });
  // StrictMode's dev-only double-invoke mounts, cleans up, and remounts this
  // hook's effects once before settling — if `mountedRef` isn't reset on the
  // remount, it's stuck `false` forever and every ordinary rerender below
  // would misread as a real unmount and flush immediately, defeating the
  // debounce entirely.
  rerender({ value: 'ab' });
  expect(save).not.toHaveBeenCalled();
  vi.advanceTimersByTime(800);
  expect(save).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledWith('ab');
  vi.useRealTimers();
});

test('defers a newer save until the in-flight one settles, then saves the latest value', async () => {
  vi.useFakeTimers();
  let resolveFirstSave: (() => void) | undefined;
  const save = vi.fn().mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        resolveFirstSave = resolve;
      }),
  );
  const { rerender } = renderHook(({ value }) => useAutosave(value, save, { delayMs: 10 }), {
    initialProps: { value: 'a' },
  });

  // Start a save that won't resolve until we say so.
  rerender({ value: 'b' });
  await act(() => vi.advanceTimersByTimeAsync(10));
  expect(save).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledWith('b');

  // A newer edit arrives, and its debounce timer fires, while the first
  // save is still pending — this must not start a second concurrent save.
  rerender({ value: 'c' });
  await act(() => vi.advanceTimersByTimeAsync(10));
  expect(save).toHaveBeenCalledTimes(1);

  // Once the in-flight save settles, the deferred save for the latest value
  // fires immediately.
  await act(async () => {
    resolveFirstSave?.();
    await Promise.resolve();
  });
  expect(save).toHaveBeenCalledTimes(2);
  expect(save).toHaveBeenLastCalledWith('c');

  vi.useRealTimers();
});
