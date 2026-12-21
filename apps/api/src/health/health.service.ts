export type HealthCheck = { name: string; check: () => Promise<void> };

export type HealthStatus = {
  status: 'ok' | 'degraded';
  checks: Record<string, 'ok' | 'error'>;
};

export async function getHealthStatus(checks: HealthCheck[]): Promise<HealthStatus> {
  const results = await Promise.allSettled(checks.map((c) => c.check()));

  const entries = checks.map(
    (c, i) => [c.name, results[i].status === 'fulfilled' ? 'ok' : 'error'] as const,
  );
  const checksRecord = Object.fromEntries(entries) as Record<string, 'ok' | 'error'>;
  const status = entries.some(([, result]) => result === 'error') ? 'degraded' : 'ok';

  return { status, checks: checksRecord };
}
