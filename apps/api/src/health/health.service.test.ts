import { getHealthStatus } from './health.service';

test('status is ok when every check succeeds', async () => {
  const result = await getHealthStatus([{ name: 'mongo', check: async () => {} }]);
  expect(result).toEqual({ status: 'ok', checks: { mongo: 'ok' } });
});

test('status is degraded when any check throws', async () => {
  const result = await getHealthStatus([
    { name: 'mongo', check: async () => {} },
    {
      name: 'redis',
      check: async () => {
        throw new Error('down');
      },
    },
  ]);
  expect(result.status).toBe('degraded');
  expect(result.checks).toEqual({ mongo: 'ok', redis: 'error' });
});
