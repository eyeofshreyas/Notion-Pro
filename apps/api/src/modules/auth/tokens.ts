import { sign, verify } from "jsonwebtoken";
import { createHash, randomBytes } from "crypto";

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
