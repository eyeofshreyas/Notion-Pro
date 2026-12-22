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
