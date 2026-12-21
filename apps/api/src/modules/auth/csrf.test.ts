import { describe, it, expect } from "vitest";
import express from "express";
import cookieParser from "cookie-parser";
import request from "supertest";
import { requireCsrfHeader } from "./csrf";

describe("csrf", () => {
  it("rejects with 403 when the header is missing", async () => {
    const app = express()
      .use(cookieParser())
      .get("/x", requireCsrfHeader(), (_req, res) => res.sendStatus(200));
    const res = await request(app).get("/x").set("Cookie", "__Host-csrf_token=abc123");
    expect(res.status).toBe(403);
  });

  it("rejects with 403 when the header doesn't match the cookie", async () => {
    const app = express()
      .use(cookieParser())
      .get("/x", requireCsrfHeader(), (_req, res) => res.sendStatus(200));
    const res = await request(app)
      .get("/x")
      .set("Cookie", "__Host-csrf_token=abc123")
      .set("X-CSRF-Token", "wrong");
    expect(res.status).toBe(403);
  });

  it("calls next() when the header matches the cookie", async () => {
    const app = express()
      .use(cookieParser())
      .get("/x", requireCsrfHeader(), (_req, res) => res.sendStatus(200));
    const res = await request(app)
      .get("/x")
      .set("Cookie", "__Host-csrf_token=abc123")
      .set("X-CSRF-Token", "abc123");
    expect(res.status).toBe(200);
  });
});
