import { randomBytes, timingSafeEqual } from "crypto";
import { RequestHandler, Response } from "express";
import type { ApiResponse } from "@notion-pro/shared-types";

export function issueCsrfCookie(res: Response): string {
  const token = randomBytes(32).toString("hex");
  res.cookie("csrf_token", token, {
    httpOnly: false,
    secure: true,
    sameSite: "strict",
  });
  return token;
}

function rejectCsrf(res: Response): void {
  const response: ApiResponse<never> = {
    success: false,
    error: { message: "CSRF token mismatch", code: "CSRF_TOKEN_MISMATCH" },
  };
  res.status(403).json(response);
}

export function requireCsrfHeader(): RequestHandler {
  return (req, res, next) => {
    const cookieToken = req.cookies.csrf_token;
    const headerToken = req.header("X-CSRF-Token");

    if (!cookieToken || !headerToken) {
      rejectCsrf(res);
      return;
    }

    try {
      if (!timingSafeEqual(Buffer.from(cookieToken), Buffer.from(headerToken))) {
        rejectCsrf(res);
        return;
      }
    } catch {
      rejectCsrf(res);
      return;
    }

    next();
  };
}
