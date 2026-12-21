import { describe, it, expect } from "vitest";
import {
  signAccessToken,
  verifyAccessToken,
  generateRefreshToken,
  hashRefreshToken,
} from "./tokens";

describe("tokens", () => {
  it("signAccessToken produces a token verifyAccessToken can read back", () => {
    const token = signAccessToken({ sub: "user-123" }, "test-secret");
    expect(verifyAccessToken(token, "test-secret").sub).toBe("user-123");
  });

  it("verifyAccessToken throws on a token signed with a different secret", () => {
    const token = signAccessToken({ sub: "user-123" }, "test-secret");
    expect(() => verifyAccessToken(token, "wrong-secret")).toThrow();
  });

  it("generateRefreshToken's hash matches hashRefreshToken(raw)", () => {
    const { raw, hash } = generateRefreshToken();
    expect(hashRefreshToken(raw)).toBe(hash);
  });
});
