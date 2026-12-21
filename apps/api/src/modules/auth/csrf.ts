import { randomBytes, timingSafeEqual } from "crypto";
import { RequestHandler, Response } from "express";

export function issueCsrfCookie(res: Response): string {
  const token = randomBytes(32).toString("hex");
  res.cookie("csrf_token", token, {
    httpOnly: false,
    secure: true,
    sameSite: "strict",
  });
  return token;
}

export function requireCsrfHeader(): RequestHandler {
  return (req, res, next) => {
    const cookieToken = req.cookies.csrf_token;
    const headerToken = req.header("X-CSRF-Token");

    if (!cookieToken || !headerToken) {
      res.status(403).json({ error: "CSRF token mismatch" });
      return;
    }

    try {
      if (!timingSafeEqual(Buffer.from(cookieToken), Buffer.from(headerToken))) {
        res.status(403).json({ error: "CSRF token mismatch" });
        return;
      }
    } catch {
      res.status(403).json({ error: "CSRF token mismatch" });
      return;
    }

    next();
  };
}
