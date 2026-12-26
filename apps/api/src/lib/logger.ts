import pino from 'pino';

export const pinoOptions: pino.LoggerOptions = {
  level: process.env.LOG_LEVEL ?? 'info',
  redact: {
    // '*.password' only matches a field nested exactly one level deep
    // (e.g. body.password) — it does NOT catch a bare top-level `password`
    // key or anything nested deeper than that. Listing both the bare and
    // the wildcarded form covers the two shapes that actually show up in
    // this codebase's log calls (logger.info({ password }, ...) and
    // logger.info({ body: { password } }, ...)) without chasing arbitrary
    // depth, which no caller here produces.
    paths: [
      'req.headers.cookie',
      'req.headers.authorization',
      'req.headers["x-csrf-token"]',
      'res.headers["set-cookie"]',
      'password',
      '*.password',
      'currentPassword',
      '*.currentPassword',
      'passwordHash',
      '*.passwordHash',
      'token',
      '*.token',
      'accessToken',
      '*.accessToken',
      'refreshToken',
      '*.refreshToken',
    ],
    censor: '[REDACTED]',
  },
};

export const logger = pino(pinoOptions);
