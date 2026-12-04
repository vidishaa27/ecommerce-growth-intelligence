import jwt from "jsonwebtoken";
import request from "supertest";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { parseAuthEnv } from "../../config/env.js";
import { Role } from "../../generated/prisma/enums.js";
import { disconnectPrisma, getPrisma } from "../../lib/prisma.js";
import { requireRole } from "../../middleware/auth.js";
import { truncateAllTables } from "../../test/db.js";
import { hashPassword } from "./password.js";

const TEST_JWT_SECRET =
  process.env.JWT_SECRET ?? "test-only-jwt-secret-at-least-32-characters";

describe("auth and RBAC", () => {
  const prisma = getPrisma(process.env.TEST_DATABASE_URL);
  const originalJwtSecret = process.env.JWT_SECRET;
  const originalAuthLimitMax = process.env.AUTH_RATE_LIMIT_MAX;

  beforeEach(async () => {
    process.env.JWT_SECRET = TEST_JWT_SECRET;
    process.env.AUTH_RATE_LIMIT_MAX = "1000";
    await truncateAllTables(prisma);
  });

  afterEach(() => {
    if (originalJwtSecret === undefined) {
      delete process.env.JWT_SECRET;
    } else {
      process.env.JWT_SECRET = originalJwtSecret;
    }

    if (originalAuthLimitMax === undefined) {
      delete process.env.AUTH_RATE_LIMIT_MAX;
    } else {
      process.env.AUTH_RATE_LIMIT_MAX = originalAuthLimitMax;
    }
  });

  afterAll(async () => {
    await disconnectPrisma();
  });

  describe("JWT_SECRET validation", () => {
    it("fails when JWT_SECRET is missing or shorter than 32 characters", () => {
      expect(() => parseAuthEnv({} as NodeJS.ProcessEnv)).toThrow();
      expect(() =>
        parseAuthEnv({ JWT_SECRET: "too-short-secret" } as NodeJS.ProcessEnv),
      ).toThrow(/at least 32 characters/);

      delete process.env.JWT_SECRET;
      expect(() => createApp({ prisma })).toThrow();

      process.env.JWT_SECRET = "short";
      expect(() => createApp({ prisma })).toThrow();
    });
  });

  describe("POST /api/auth/register", () => {
    it("registers a customer with sequential CUST-xxxxxx code and nullable city/state", async () => {
      const app = createApp({ prisma });

      const res1 = await request(app).post("/api/auth/register").send({
        email: "  Alice@Example.COM  ",
        password: "StrongPassword123",
        name: "Alice Sharma",
      });

      expect(res1.status).toBe(201);
      expect(res1.body.data.user).toMatchObject({
        email: "alice@example.com",
        role: Role.CUSTOMER,
      });
      expect(res1.body.data.user.passwordHash).toBeUndefined();
      expect(res1.body.data.customer).toMatchObject({
        name: "Alice Sharma",
        email: "alice@example.com",
        phone: null,
        city: null,
        state: null,
      });
      expect(res1.body.data.customer.customerCode).toMatch(/^CUST-\d{6}$/);

      const firstNum = Number(
        res1.body.data.customer.customerCode.replace("CUST-", ""),
      );

      const res2 = await request(app).post("/api/auth/register").send({
        email: "bob@example.com",
        password: "StrongPassword123",
        name: "Bob Verma",
        city: "Mumbai",
        state: "MH",
      });

      expect(res2.status).toBe(201);
      expect(res2.body.data.customer.customerCode).toBe(
        `CUST-${String(firstNum + 1).padStart(6, "0")}`,
      );
      expect(res2.body.data.customer.city).toBe("Mumbai");
      expect(res2.body.data.customer.state).toBe("MH");
    });

    it("returns 409 on duplicate email (case-insensitive)", async () => {
      const app = createApp({ prisma });

      await request(app).post("/api/auth/register").send({
        email: "alice@example.com",
        password: "StrongPassword123",
        name: "Alice",
      });

      const dup = await request(app).post("/api/auth/register").send({
        email: "ALICE@example.com",
        password: "StrongPassword123",
        name: "Alice Two",
      });

      expect(dup.status).toBe(409);
      expect(dup.body.error.code).toBe("CONFLICT");
    });

    it("returns 400 on weak password (< 10 chars)", async () => {
      const app = createApp({ prisma });

      const res = await request(app).post("/api/auth/register").send({
        email: "weak@example.com",
        password: "short",
        name: "Weak Pass",
      });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    });

    it("rejects extra role or isActive fields with 400 so register cannot create an admin", async () => {
      const app = createApp({ prisma });

      const withRole = await request(app).post("/api/auth/register").send({
        email: "hacker@example.com",
        password: "StrongPassword123",
        name: "Hacker",
        role: Role.SUPER_ADMIN,
      });

      expect(withRole.status).toBe(400);
      expect(withRole.body.error.code).toBe("VALIDATION_ERROR");

      const withIsActive = await request(app).post("/api/auth/register").send({
        email: "hacker2@example.com",
        password: "StrongPassword123",
        name: "Hacker Two",
        isActive: false,
      });

      expect(withIsActive.status).toBe(400);
      expect(withIsActive.body.error.code).toBe("VALIDATION_ERROR");
    });
  });

  describe("POST /api/auth/login", () => {
    it("logs in with case-insensitive email and returns HS256 1h JWT with id, role, tokenVersion", async () => {
      const app = createApp({ prisma });

      await request(app).post("/api/auth/register").send({
        email: "CaseUser@Example.com",
        password: "StrongPassword123",
        name: "Case User",
      });

      const res = await request(app).post("/api/auth/login").send({
        email: "  CASEUSER@example.COM ",
        password: "StrongPassword123",
      });

      expect(res.status).toBe(200);
      expect(res.body.data.user).toMatchObject({
        email: "caseuser@example.com",
        role: Role.CUSTOMER,
      });

      const token = res.body.data.accessToken as string;
      const decoded = jwt.verify(token, TEST_JWT_SECRET, {
        algorithms: ["HS256"],
        complete: true,
      });
      expect(decoded.header.alg).toBe("HS256");

      const payload = decoded.payload as jwt.JwtPayload;
      expect(Object.keys(payload).sort()).toEqual([
        "exp",
        "iat",
        "id",
        "role",
        "tokenVersion",
      ]);
      expect(payload.exp! - payload.iat!).toBe(3600);
      expect(payload.role).toBe(Role.CUSTOMER);
      expect(payload.tokenVersion).toBe(0);
    });

    it("returns generic 401 error for wrong password and non-existent email", async () => {
      const app = createApp({ prisma });

      await request(app).post("/api/auth/register").send({
        email: "user@example.com",
        password: "StrongPassword123",
        name: "User",
      });

      const wrongPass = await request(app).post("/api/auth/login").send({
        email: "user@example.com",
        password: "WrongPassword123",
      });
      const missingEmail = await request(app).post("/api/auth/login").send({
        email: "nobody@example.com",
        password: "WrongPassword123",
      });

      expect(wrongPass.status).toBe(401);
      expect(missingEmail.status).toBe(401);
      expect(wrongPass.body).toEqual(missingEmail.body);
      expect(wrongPass.body.error.message).toBe("Invalid email or password");
    });

    it("rejects deactivated users on login and /me", async () => {
      const app = createApp({ prisma });

      const reg = await request(app).post("/api/auth/register").send({
        email: "inactive@example.com",
        password: "StrongPassword123",
        name: "Inactive User",
      });

      const loginBefore = await request(app).post("/api/auth/login").send({
        email: "inactive@example.com",
        password: "StrongPassword123",
      });
      expect(loginBefore.status).toBe(200);
      const token = loginBefore.body.data.accessToken as string;

      await prisma.user.update({
        where: { id: reg.body.data.user.id },
        data: { isActive: false },
      });

      const loginAfter = await request(app).post("/api/auth/login").send({
        email: "inactive@example.com",
        password: "StrongPassword123",
      });
      expect(loginAfter.status).toBe(401);
      expect(loginAfter.body.error.message).toBe("Invalid email or password");

      const meAfter = await request(app)
        .get("/api/auth/me")
        .set("Authorization", `Bearer ${token}`);
      expect(meAfter.status).toBe(401);
    });
  });

  describe("GET /api/auth/me and POST /api/auth/logout", () => {
    it("returns 401 with no token, bad token, wrong-secret token, or expired token, and 200 with valid token without passwordHash", async () => {
      const app = createApp({ prisma });

      const noToken = await request(app).get("/api/auth/me");
      expect(noToken.status).toBe(401);

      const badToken = await request(app)
        .get("/api/auth/me")
        .set("Authorization", "Bearer not-a-jwt");
      expect(badToken.status).toBe(401);

      await request(app).post("/api/auth/register").send({
        email: "me@example.com",
        password: "StrongPassword123",
        name: "Me User",
      });

      const loginRes = await request(app).post("/api/auth/login").send({
        email: "me@example.com",
        password: "StrongPassword123",
      });
      const validToken = loginRes.body.data.accessToken as string;
      const userId = loginRes.body.data.user.id as string;

      const wrongSecretToken = jwt.sign(
        { id: userId, role: Role.CUSTOMER, tokenVersion: 0 },
        "wrong-secret-at-least-32-characters-long",
        { algorithm: "HS256", expiresIn: "1h" },
      );
      const wrongSecretRes = await request(app)
        .get("/api/auth/me")
        .set("Authorization", `Bearer ${wrongSecretToken}`);
      expect(wrongSecretRes.status).toBe(401);

      const expiredToken = jwt.sign(
        { id: userId, role: Role.CUSTOMER, tokenVersion: 0 },
        TEST_JWT_SECRET,
        { algorithm: "HS256", expiresIn: -10 },
      );
      const expiredRes = await request(app)
        .get("/api/auth/me")
        .set("Authorization", `Bearer ${expiredToken}`);
      expect(expiredRes.status).toBe(401);

      const validRes = await request(app)
        .get("/api/auth/me")
        .set("Authorization", `Bearer ${validToken}`);
      expect(validRes.status).toBe(200);
      expect(validRes.body.data.user.email).toBe("me@example.com");
      expect(validRes.body.data.user.passwordHash).toBeUndefined();
      expect(JSON.stringify(validRes.body)).not.toContain("passwordHash");
    });

    it("invalidates old tokens on logout and rejects double logout with the same token", async () => {
      const app = createApp({ prisma });

      await request(app).post("/api/auth/register").send({
        email: "logout@example.com",
        password: "StrongPassword123",
        name: "Logout User",
      });

      const loginRes = await request(app).post("/api/auth/login").send({
        email: "logout@example.com",
        password: "StrongPassword123",
      });
      const token = loginRes.body.data.accessToken as string;

      const firstLogout = await request(app)
        .post("/api/auth/logout")
        .set("Authorization", `Bearer ${token}`);
      expect(firstLogout.status).toBe(200);

      const meAfterLogout = await request(app)
        .get("/api/auth/me")
        .set("Authorization", `Bearer ${token}`);
      expect(meAfterLogout.status).toBe(401);

      const secondLogout = await request(app)
        .post("/api/auth/logout")
        .set("Authorization", `Bearer ${token}`);
      expect(secondLogout.status).toBe(401);
    });
  });

  describe("RBAC and POST /api/users", () => {
    it("forbids CUSTOMER from calling POST /api/users and allows SUPER_ADMIN to create staff only", async () => {
      const app = createApp({ prisma });

      await request(app).post("/api/auth/register").send({
        email: "customer@example.com",
        password: "StrongPassword123",
        name: "Customer",
      });
      const customerLogin = await request(app).post("/api/auth/login").send({
        email: "customer@example.com",
        password: "StrongPassword123",
      });
      const customerToken = customerLogin.body.data.accessToken as string;

      const customerCreate = await request(app)
        .post("/api/users")
        .set("Authorization", `Bearer ${customerToken}`)
        .send({
          email: "analyst@example.com",
          password: "StrongPassword123",
          role: Role.DATA_ANALYST,
        });
      expect(customerCreate.status).toBe(403);
      expect(customerCreate.body.error.code).toBe("FORBIDDEN");

      const superAdminHash = await hashPassword("AdminPassword123");
      await prisma.user.create({
        data: {
          email: "super@example.com",
          passwordHash: superAdminHash,
          role: Role.SUPER_ADMIN,
        },
      });

      const adminLogin = await request(app).post("/api/auth/login").send({
        email: "super@example.com",
        password: "AdminPassword123",
      });
      const adminToken = adminLogin.body.data.accessToken as string;

      const createAnalyst = await request(app)
        .post("/api/users")
        .set("Authorization", `Bearer ${adminToken}`)
        .send({
          email: "  Analyst@Example.COM ",
          password: "StrongPassword123",
          role: Role.DATA_ANALYST,
        });
      expect(createAnalyst.status).toBe(201);
      expect(createAnalyst.body.data.user).toMatchObject({
        email: "analyst@example.com",
        role: Role.DATA_ANALYST,
        isActive: true,
      });
      expect(createAnalyst.body.data.user.passwordHash).toBeUndefined();

      const createCustomerViaUsers = await request(app)
        .post("/api/users")
        .set("Authorization", `Bearer ${adminToken}`)
        .send({
          email: "notstaff@example.com",
          password: "StrongPassword123",
          role: Role.CUSTOMER,
        });
      expect(createCustomerViaUsers.status).toBe(400);
      expect(createCustomerViaUsers.body.error.code).toBe("VALIDATION_ERROR");
    });

    it("requireRole returns 403 for a forbidden role and 200 for an allowed role", async () => {
      const app = createApp({ prisma });
      app.get(
        "/api/test-analytics",
        (req, _res, next) => {
          const role = req.headers["x-test-role"] as Role | undefined;
          if (role) {
            req.user = {
              id: "00000000-0000-0000-0000-000000000001",
              email: "t@example.com",
              role,
              tokenVersion: 0,
            };
          }
          next();
        },
        requireRole(Role.SUPER_ADMIN, Role.DATA_ANALYST),
        (_req, res) => {
          res.status(200).json({ data: { ok: true } });
        },
      );

      const forbidden = await request(app)
        .get("/api/test-analytics")
        .set("x-test-role", Role.MARKETING_MANAGER);
      expect(forbidden.status).toBe(403);

      const allowed = await request(app)
        .get("/api/test-analytics")
        .set("x-test-role", Role.DATA_ANALYST);
      expect(allowed.status).toBe(200);
    });
  });

  describe("request hardening and rate limiting", () => {
    it("returns 400 on malformed JSON and 413 when body exceeds 10kb", async () => {
      const app = createApp({ prisma });

      const malformed = await request(app)
        .post("/api/auth/login")
        .set("Content-Type", "application/json")
        .send("{bad json");
      expect(malformed.status).toBe(400);
      expect(malformed.body.error.code).toBe("INVALID_JSON");

      const oversized = await request(app)
        .post("/api/auth/register")
        .send({
          email: "big@example.com",
          password: "StrongPassword123",
          name: "x".repeat(12_000),
        });
      expect(oversized.status).toBe(413);
      expect(oversized.body.error.code).toBe("PAYLOAD_TOO_LARGE");
    });

    it("triggers 429 rate limit on auth endpoints when AUTH_RATE_LIMIT_MAX is exceeded", async () => {
      process.env.AUTH_RATE_LIMIT_MAX = "2";
      const app = createApp({ prisma });

      const payload = {
        email: "ratelimit@example.com",
        password: "WrongPassword123",
      };

      const r1 = await request(app).post("/api/auth/login").send(payload);
      const r2 = await request(app).post("/api/auth/login").send(payload);
      const r3 = await request(app).post("/api/auth/login").send(payload);

      expect(r1.status).toBe(401);
      expect(r2.status).toBe(401);
      expect(r3.status).toBe(429);
      expect(r3.body.error.code).toBe("RATE_LIMIT_EXCEEDED");
    });
  });
});
