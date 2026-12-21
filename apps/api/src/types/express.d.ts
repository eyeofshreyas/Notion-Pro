// Ambient augmentation: requireAuth() (auth.middleware.ts) attaches the
// authenticated user's id here so route handlers can read it without ever
// trusting a client-supplied field.
declare global {
  namespace Express {
    interface Request {
      userId?: string;
    }
  }
}

export {};
