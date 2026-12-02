import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "./app.js";

const originalCorsOrigin = process.env.CORS_ORIGIN;

afterEach(() => {
  if (originalCorsOrigin === undefined) {
    delete process.env.CORS_ORIGIN;
  } else {
    process.env.CORS_ORIGIN = originalCorsOrigin;
  }
});

describe("GET /health", () => {
  it("returns status ok", async () => {
    const response = await request(createApp()).get("/health");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "ok" });
  });

  it("allows only the default CORS origin and never *", async () => {
    delete process.env.CORS_ORIGIN;

    const allowed = await request(createApp())
      .get("/health")
      .set("Origin", "http://localhost:5173");

    expect(allowed.status).toBe(200);
    expect(allowed.headers["access-control-allow-origin"]).toBe(
      "http://localhost:5173",
    );
    expect(allowed.headers["access-control-allow-origin"]).not.toBe("*");

    const disallowed = await request(createApp())
      .get("/health")
      .set("Origin", "http://evil.example");

    expect(disallowed.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("allows the configured CORS_ORIGIN and never *", async () => {
    process.env.CORS_ORIGIN = "http://localhost:4173";

    const allowed = await request(createApp())
      .get("/health")
      .set("Origin", "http://localhost:4173");

    expect(allowed.status).toBe(200);
    expect(allowed.headers["access-control-allow-origin"]).toBe(
      "http://localhost:4173",
    );
    expect(allowed.headers["access-control-allow-origin"]).not.toBe("*");
  });

  it("throws if CORS_ORIGIN is *", () => {
    process.env.CORS_ORIGIN = "*";

    expect(() => createApp()).toThrow();
  });
});
