import pino from 'pino';
import { logger, pinoOptions } from './logger';

test('exports a pino logger instance', () => {
  expect(typeof logger.info).toBe('function');
});

test('redacts a password field instead of logging it', () => {
  const lines: string[] = [];
  const destination = {
    write(chunk: string) {
      lines.push(chunk);
    },
  };
  const testLogger = pino(pinoOptions, destination);

  testLogger.info({ password: 'super-secret', userId: 'u1' }, 'login attempt');

  expect(lines).toHaveLength(1);
  const parsed = JSON.parse(lines[0]);
  expect(parsed.password).toBe('[REDACTED]');
  expect(parsed.userId).toBe('u1');
  expect(parsed.msg).toBe('login attempt');
  expect(JSON.stringify(parsed)).not.toContain('super-secret');
});

test('redacts cookie and authorization headers under req', () => {
  const lines: string[] = [];
  const destination = {
    write(chunk: string) {
      lines.push(chunk);
    },
  };
  const testLogger = pino(pinoOptions, destination);

  testLogger.info(
    { req: { headers: { cookie: 'sid=abc', authorization: 'Bearer xyz' } } },
    'request received',
  );

  const parsed = JSON.parse(lines[0]);
  expect(parsed.req.headers.cookie).toBe('[REDACTED]');
  expect(parsed.req.headers.authorization).toBe('[REDACTED]');
});
