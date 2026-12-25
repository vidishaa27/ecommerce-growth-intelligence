import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { OrderStatus } from "../../src/generated/prisma/enums.js";
import { disconnectPrisma, getPrisma } from "../../src/lib/prisma.js";
import {
  assertSafeTestDatabase,
  truncateAllTables,
} from "../../src/test/db.js";
import { runSeed } from "../seed.js";
import { parseSeedConfig } from "./config.js";
import { validateSeededData } from "./validate.js";

describe("seed config", () => {
  it("refuses to run when NODE_ENV=production", () => {
    expect(() =>
      parseSeedConfig({
        NODE_ENV: "production",
        DATABASE_URL: "postgresql://devuser:pass@127.0.0.1:5432/ecom_test",
        SEED_STAFF_PASSWORD: "test-password-123",
      }),
    ).toThrow(/NODE_ENV=production/);
  });

  it("requires SEED_STAFF_PASSWORD of at least 10 characters with no default", () => {
    expect(() =>
      parseSeedConfig({
        NODE_ENV: "test",
        DATABASE_URL: "postgresql://devuser:pass@127.0.0.1:5432/ecom_test",
      }),
    ).toThrow();

    expect(() =>
      parseSeedConfig({
        NODE_ENV: "test",
        DATABASE_URL: "postgresql://devuser:pass@127.0.0.1:5432/ecom_test",
        SEED_STAFF_PASSWORD: "short1234",
      }),
    ).toThrow();
  });
});

describe("synthetic seed generator", () => {
  const getSafeTestUrl = () =>
    assertSafeTestDatabase(
      process.env.TEST_DATABASE_URL,
      process.env.DATABASE_URL,
    );
  const testPrisma = () => getPrisma(getSafeTestUrl());

  beforeEach(async () => {
    await truncateAllTables(testPrisma());
  });

  afterAll(async () => {
    await disconnectPrisma();
  });

  it("is deterministic, idempotent, and satisfies all invariants at SEED_CUSTOMERS=50", async () => {
    const testDbUrl = getSafeTestUrl();
    const prisma = testPrisma();

    const config = parseSeedConfig({
      NODE_ENV: "test",
      DATABASE_URL: testDbUrl,
      SEED_CUSTOMERS: "50",
      SEED_END_DATE: "2026-11-30",
      SEED_MONTHS: "24",
      SEED_STAFF_PASSWORD: "test-seed-password-123",
    });

    const first = await runSeed(prisma, config, {
      silent: true,
      writeGroupFile: false,
    });
    const second = await runSeed(prisma, config, {
      silent: true,
      writeGroupFile: false,
    });

    expect(first.counts).toEqual(second.counts);
    expect(first.summary.monthlyRevenue).toEqual(second.summary.monthlyRevenue);
    expect(first.customersPerGroup).toEqual(second.customersPerGroup);

    expect(first.counts.categories).toBe(8);
    expect(first.counts.products).toBe(60);
    expect(first.counts.staffUsers).toBe(4);
    expect(first.counts.demoCustomerUsers).toBe(3);
    expect(first.counts.customers).toBe(50);
    expect(first.counts.orders).toBeGreaterThan(50);
    expect(first.counts.payments).toBe(first.counts.orders);

    await expect(
      validateSeededData(prisma, first.config.endDate),
    ).resolves.toBeUndefined();

    const returnedCount = await prisma.order.count({
      where: { status: OrderStatus.RETURNED },
    });
    expect(returnedCount).toBe(0);

    const lowOrZeroStock = await prisma.product.count({
      where: { stockQuantity: { lte: 9 } },
    });
    const zeroStock = await prisma.product.count({
      where: { stockQuantity: 0 },
    });
    expect(lowOrZeroStock).toBeGreaterThan(0);
    expect(zeroStock).toBeGreaterThan(0);
  }, 30_000);

  it("allows registering a new real customer after seeding without code collisions", async () => {
    const testDbUrl = getSafeTestUrl();
    const prisma = testPrisma();

    const config = parseSeedConfig({
      NODE_ENV: "test",
      DATABASE_URL: testDbUrl,
      SEED_CUSTOMERS: "30",
      SEED_END_DATE: "2026-11-30",
      SEED_MONTHS: "24",
      SEED_STAFF_PASSWORD: "test-seed-password-123",
    });

    await runSeed(prisma, config, { silent: true, writeGroupFile: false });

    const originalJwtSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET =
      process.env.JWT_SECRET ?? "test-only-jwt-secret-at-least-32-characters";

    try {
      const app = createApp({ prisma });
      const res = await request(app).post("/api/auth/register").send({
        email: "real.user@example.com",
        password: "StrongPassword123",
        name: "Real Customer",
      });

      expect(res.status).toBe(201);
      const created = await prisma.customer.findUniqueOrThrow({
        where: { email: "real.user@example.com" },
      });
      expect(created.isSynthetic).toBe(false);
      expect(created.customerCode).toMatch(/^CUST-\d{6}$/);
    } finally {
      if (originalJwtSecret === undefined) {
        delete process.env.JWT_SECRET;
      } else {
        process.env.JWT_SECRET = originalJwtSecret;
      }
    }
  }, 30_000);
});
