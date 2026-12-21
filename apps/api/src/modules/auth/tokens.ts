import jwt from "jsonwebtoken";
import { createHash, randomBytes } from "crypto";

// jsonwebtoken is CommonJS and doesn't reliably expose named ESM exports
// under Node's NodeNext resolution — vitest's own transform masked this,
// but it fails at real runtime, so import the default and destructure.
const { sign, verify } = jwt;

export function signAccessToken(
  payload: { sub: string },
  secret: string
): string {
  return sign(payload, secret, { expiresIn: "15m" });
}

export function verifyAccessToken(token: string, secret: string): { sub: string } {
  const decoded = verify(token, secret) as { sub: string };
  return decoded;
}

export function generateRefreshToken(): { raw: string; hash: string } {
  const raw = randomBytes(32).toString("hex");
  const hash = hashRefreshToken(raw);
  return { raw, hash };
}

export function hashRefreshToken(raw: string): string {
  return createHash("sha256").update(raw).digest("hex");
}
