import request from "supertest";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { OrderStatus, PaymentMethod, Role } from "../../generated/prisma/enums.js";
import { disconnectPrisma, getPrisma } from "../../lib/prisma.js";
import { truncateAllTables } from "../../test/db.js";
import { signAccessToken } from "../auth/jwt.js";
import { hashPassword } from "../auth/password.js";

const TEST_JWT_SECRET =
  process.env.JWT_SECRET ?? "test-only-jwt-secret-at-least-32-characters";

async function createUserAndToken(
  prisma: ReturnType<typeof getPrisma>,
  email: string,
  role: Role,
): Promise<{ userId: string; token: string }> {
  const passwordHash = await hashPassword("StrongPassword123");
  const user = await prisma.user.create({
    data: {
      email,
      passwordHash,
      role,
    },
    select: {
      id: true,
      email: true,
      role: true,
      tokenVersion: true,
    },
  });

  return {
    userId: user.id,
    token: signAccessToken(user),
  };
}

describe("customers API", () => {
  const prisma = getPrisma(process.env.TEST_DATABASE_URL);
  const originalJwtSecret = process.env.JWT_SECRET;
  const originalApiLimitMax = process.env.API_RATE_LIMIT_MAX;

  beforeEach(async () => {
    process.env.JWT_SECRET = TEST_JWT_SECRET;
    process.env.API_RATE_LIMIT_MAX = "1000";
    await truncateAllTables(prisma);
  });

  afterEach(() => {
    if (originalJwtSecret === undefined) {
      delete process.env.JWT_SECRET;
    } else {
      process.env.JWT_SECRET = originalJwtSecret;
    }

    if (originalApiLimitMax === undefined) {
      delete process.env.API_RATE_LIMIT_MAX;
    } else {
      process.env.API_RATE_LIMIT_MAX = originalApiLimitMax;
    }
  });

  afterAll(async () => {
    await disconnectPrisma();
  });

  it("lists customers with zero-order customers, plain-number aggregates excluding cancelled orders, and sorting", async () => {
    const app = createApp({ prisma });
    const { token: analystToken } = await createUserAndToken(
      prisma,
      "analyst@example.com",
      Role.DATA_ANALYST,
    );
    const { userId: u1, token: c1Token } = await createUserAndToken(
      prisma,
      "c1@example.com",
      Role.CUSTOMER,
    );
    const { userId: u2 } = await createUserAndToken(
      prisma,
      "c2@example.com",
      Role.CUSTOMER,
    );

    const c1 = await prisma.customer.create({
      data: {
        userId: u1,
        customerCode: "CUST-000001",
        name: "Asha Rao",
        email: "c1@example.com",
        signupDate: new Date("2026-01-01T00:00:00.000Z"),
        isActive: true,
      },
    });
    const c2 = await prisma.customer.create({
      data: {
        userId: u2,
        customerCode: "CUST-000002",
        name: "Vikram Zero",
        email: "c2@example.com",
        signupDate: new Date("2026-02-01T00:00:00.000Z"),
        isActive: true,
      },
    });

    await prisma.order.createMany({
      data: [
        {
          orderNumber: "ORD-000001",
          customerId: c1.id,
          status: OrderStatus.DELIVERED,
          subtotalPaise: 200000,
          discountPaise: 0,
          totalPaise: 200000,
          paymentMethod: PaymentMethod.UPI,
          shippingState: "Karnataka",
          placedAt: new Date("2026-11-30T19:00:00.000Z"), // 2026-12-01 00:30 IST
        },
        {
          orderNumber: "ORD-000002",
          customerId: c1.id,
          status: OrderStatus.CANCELLED,
          subtotalPaise: 999900,
          discountPaise: 0,
          totalPaise: 999900,
          paymentMethod: PaymentMethod.UPI,
          shippingState: "Karnataka",
          placedAt: new Date("2026-12-02T10:00:00.000Z"),
        },
      ],
    });

    // CUSTOMER cannot list all customers
    const custListRes = await request(app)
      .get("/api/customers")
      .set("Authorization", `Bearer ${c1Token}`);
    expect(custListRes.status).toBe(403);

    const listRes = await request(app)
      .get("/api/customers?sortBy=totalSpentPaise&sortOrder=desc")
      .set("Authorization", `Bearer ${analystToken}`);

    expect(listRes.status).toBe(200);
    expect(listRes.body.meta).toEqual({ page: 1, pageSize: 20, total: 2 });
    expect(listRes.body.data).toHaveLength(2);

    const first = listRes.body.data[0];
    const second = listRes.body.data[1];

    expect(first.id).toBe(c1.id);
    expect(typeof first.totalSpentPaise).toBe("number");
    expect(typeof first.orderCount).toBe("number");
    expect(first.totalSpentPaise).toBe(200000);
    expect(first.orderCount).toBe(1);
    expect(first.lastOrderAt).toBe("2026-11-30T19:00:00.000Z");

    expect(second.id).toBe(c2.id);
    expect(second.totalSpentPaise).toBe(0);
    expect(second.orderCount).toBe(0);
    expect(second.lastOrderAt).toBeNull();
  });

  it("enforces customer self-access (404 for others) and computes IST-bucketed analytics", async () => {
    const app = createApp({ prisma });
    const { userId: u1, token: c1Token } = await createUserAndToken(
      prisma,
      "c1@example.com",
      Role.CUSTOMER,
    );
    const { userId: u2 } = await createUserAndToken(
      prisma,
      "c2@example.com",
      Role.CUSTOMER,
    );

    const c1 = await prisma.customer.create({
      data: {
        userId: u1,
        customerCode: "CUST-000001",
        name: "Asha Rao",
        email: "c1@example.com",
        signupDate: new Date("2026-01-01T00:00:00.000Z"),
      },
    });
    const c2 = await prisma.customer.create({
      data: {
        userId: u2,
        customerCode: "CUST-000002",
        name: "Other User",
        email: "c2@example.com",
        signupDate: new Date("2026-01-01T00:00:00.000Z"),
      },
    });

    await prisma.order.createMany({
      data: [
        {
          orderNumber: "ORD-000001",
          customerId: c1.id,
          status: OrderStatus.DELIVERED,
          subtotalPaise: 100000,
          discountPaise: 0,
          totalPaise: 100000,
          paymentMethod: PaymentMethod.UPI,
          shippingState: "Karnataka",
          placedAt: new Date("2026-11-30T19:00:00.000Z"), // 2026-12 in Asia/Kolkata
        },
        {
          orderNumber: "ORD-000002",
          customerId: c1.id,
          status: OrderStatus.CONFIRMED,
          subtotalPaise: 300000,
          discountPaise: 0,
          totalPaise: 300000,
          paymentMethod: PaymentMethod.CARD,
          shippingState: "Karnataka",
          placedAt: new Date("2026-12-05T10:00:00.000Z"), // 2026-12 in Asia/Kolkata
        },
        {
          orderNumber: "ORD-000003",
          customerId: c1.id,
          status: OrderStatus.CANCELLED,
          subtotalPaise: 500000,
          discountPaise: 0,
          totalPaise: 500000,
          paymentMethod: PaymentMethod.UPI,
          shippingState: "Karnataka",
          placedAt: new Date("2026-12-06T10:00:00.000Z"),
        },
      ],
    });

    // Own record, orders, analytics succeed
    const selfRes = await request(app)
      .get(`/api/customers/${c1.id}`)
      .set("Authorization", `Bearer ${c1Token}`);
    expect(selfRes.status).toBe(200);

    const selfOrdersRes = await request(app)
      .get(`/api/customers/${c1.id}/orders`)
      .set("Authorization", `Bearer ${c1Token}`);
    expect(selfOrdersRes.status).toBe(200);
    expect(selfOrdersRes.body.data).toHaveLength(3);

    const analyticsRes = await request(app)
      .get(`/api/customers/${c1.id}/analytics`)
      .set("Authorization", `Bearer ${c1Token}`);
    expect(analyticsRes.status).toBe(200);
    expect(analyticsRes.body.data).toEqual({
      customerId: c1.id,
      totalSpentPaise: 400000,
      orderCount: 2,
      averageOrderValuePaise: 200000,
      firstOrderAt: "2026-11-30T19:00:00.000Z",
      lastOrderAt: "2026-12-05T10:00:00.000Z",
      ordersPerMonth: [
        {
          month: "2026-12",
          orderCount: 2,
          totalSpentPaise: 400000,
        },
      ],
    });

    // Another customer's record, orders, analytics return 404
    expect(
      (
        await request(app)
          .get(`/api/customers/${c2.id}`)
          .set("Authorization", `Bearer ${c1Token}`)
      ).status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .get(`/api/customers/${c2.id}/orders`)
          .set("Authorization", `Bearer ${c1Token}`)
      ).status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .get(`/api/customers/${c2.id}/analytics`)
          .set("Authorization", `Bearer ${c1Token}`)
      ).status,
    ).toBe(404);
  });
});
