import request from "supertest";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { OrderStatus, PaymentMethod, PaymentStatus, Role } from "../../generated/prisma/enums.js";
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

async function createCustomerWithUser(
  prisma: ReturnType<typeof getPrisma>,
  opts: {
    email: string;
    name: string;
    customerCode: string;
    isActive?: boolean;
  },
) {
  const { userId, token } = await createUserAndToken(
    prisma,
    opts.email,
    Role.CUSTOMER,
  );
  const customer = await prisma.customer.create({
    data: {
      userId,
      customerCode: opts.customerCode,
      name: opts.name,
      email: opts.email,
      signupDate: new Date("2026-01-01T00:00:00.000Z"),
      isActive: opts.isActive ?? true,
    },
  });
  return { userId, token, customer };
}

describe("orders API", () => {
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

  async function seedProducts() {
    const category = await prisma.category.create({
      data: { name: "Electronics", slug: "electronics" },
    });

    const p1 = await prisma.product.create({
      data: {
        sku: "SKU-001",
        name: "Wireless Mouse",
        categoryId: category.id,
        pricePaise: 150000,
        costPricePaise: 90000,
        stockQuantity: 10,
      },
    });

    const p2 = await prisma.product.create({
      data: {
        sku: "SKU-002",
        name: "Mechanical Keyboard",
        categoryId: category.id,
        pricePaise: 350000,
        costPricePaise: 200000,
        stockQuantity: 5,
      },
    });

    const inactiveProduct = await prisma.product.create({
      data: {
        sku: "SKU-INACTIVE",
        name: "Discontinued Cable",
        categoryId: category.id,
        pricePaise: 50000,
        costPricePaise: 20000,
        stockQuantity: 10,
        isActive: false,
      },
    });

    return { category, p1, p2, inactiveProduct };
  }

  it("computes order total from DB, ignores tampered client prices, merges duplicate items, and omits costPricePaise", async () => {
    const app = createApp({ prisma });
    const { token, customer } = await createCustomerWithUser(prisma, {
      email: "buyer@example.com",
      name: "Buyer One",
      customerCode: "CUST-000001",
    });
    const { p1, p2 } = await seedProducts();

    const res = await request(app)
      .post("/api/orders")
      .set("Authorization", `Bearer ${token}`)
      .send({
        items: [
          { productId: p1.id, quantity: 2, unitPricePaise: 1, pricePaise: 1 },
          { productId: p1.id, quantity: 1, unitPricePaise: 1 },
          { productId: p2.id, quantity: 1 },
        ],
        paymentMethod: PaymentMethod.UPI,
        shippingState: "Karnataka",
        totalPaise: 1,
        subtotalPaise: 1,
      });

    expect(res.status).toBe(201);
    const order = res.body.data;
    expect(order.customerId).toBe(customer.id);
    expect(order.orderNumber).toMatch(/^ORD-\d{6}$/);
    expect(order.status).toBe(OrderStatus.PENDING);
    expect(order.subtotalPaise).toBe(150000 * 3 + 350000);
    expect(order.totalPaise).toBe(800000);
    expect(order.placedAt).toBeTruthy();
    expect(order.payment).toMatchObject({
      method: PaymentMethod.UPI,
      status: PaymentStatus.PENDING,
      amountPaise: 800000,
      paidAt: null,
    });
    expect(order.items).toHaveLength(2);
    for (const item of order.items) {
      expect(item.product.name).toBeTruthy();
      expect(item.product.sku).toBeTruthy();
      expect(item.product).not.toHaveProperty("costPricePaise");
      expect(item).not.toHaveProperty("costPricePaise");
    }

    const updatedP1 = await prisma.product.findUniqueOrThrow({ where: { id: p1.id } });
    const updatedP2 = await prisma.product.findUniqueOrThrow({ where: { id: p2.id } });
    expect(updatedP1.stockQuantity).toBe(7);
    expect(updatedP2.stockQuantity).toBe(4);
  });

  it("rejects inactive products, inactive customers, and customer ordering for others", async () => {
    const app = createApp({ prisma });
    const c1 = await createCustomerWithUser(prisma, {
      email: "c1@example.com",
      name: "Customer One",
      customerCode: "CUST-000001",
    });
    const c2 = await createCustomerWithUser(prisma, {
      email: "c2@example.com",
      name: "Customer Two",
      customerCode: "CUST-000002",
    });
    const inactiveC = await createCustomerWithUser(prisma, {
      email: "inactive@example.com",
      name: "Inactive Customer",
      customerCode: "CUST-000003",
      isActive: false,
    });
    const { p1, inactiveProduct } = await seedProducts();

    const inactiveProdRes = await request(app)
      .post("/api/orders")
      .set("Authorization", `Bearer ${c1.token}`)
      .send({
        items: [{ productId: inactiveProduct.id, quantity: 1 }],
        paymentMethod: PaymentMethod.UPI,
        shippingState: "Delhi",
      });
    expect(inactiveProdRes.status).toBe(400);

    const otherCustRes = await request(app)
      .post("/api/orders")
      .set("Authorization", `Bearer ${c1.token}`)
      .send({
        customerId: c2.customer.id,
        items: [{ productId: p1.id, quantity: 1 }],
        paymentMethod: PaymentMethod.UPI,
        shippingState: "Delhi",
      });
    expect(otherCustRes.status).toBe(403);

    const inactiveCustRes = await request(app)
      .post("/api/orders")
      .set("Authorization", `Bearer ${inactiveC.token}`)
      .send({
        items: [{ productId: p1.id, quantity: 1 }],
        paymentMethod: PaymentMethod.UPI,
        shippingState: "Delhi",
      });
    expect(inactiveCustRes.status).toBe(403);
  });

  it("rolls back entire transaction and returns failing productIds on insufficient stock", async () => {
    const app = createApp({ prisma });
    const { token } = await createCustomerWithUser(prisma, {
      email: "buyer@example.com",
      name: "Buyer",
      customerCode: "CUST-000001",
    });
    const { p1, p2 } = await seedProducts();

    const res = await request(app)
      .post("/api/orders")
      .set("Authorization", `Bearer ${token}`)
      .send({
        items: [
          { productId: p1.id, quantity: 3 }, // enough (10)
          { productId: p2.id, quantity: 99 }, // insufficient (5)
        ],
        paymentMethod: PaymentMethod.CARD,
        shippingState: "Maharashtra",
      });

    expect(res.status).toBe(409);
    expect(res.body.error.details.productIds).toEqual([p2.id]);

    const afterP1 = await prisma.product.findUniqueOrThrow({ where: { id: p1.id } });
    expect(afterP1.stockQuantity).toBe(10);
    expect(await prisma.order.count()).toBe(0);
    expect(await prisma.payment.count()).toBe(0);
  });

  it("handles status transitions, simulated payment rules, stock restoration, and rejects invalid transitions", async () => {
    const app = createApp({ prisma });
    const { token: adminToken } = await createUserAndToken(
      prisma,
      "admin@example.com",
      Role.STORE_ADMIN,
    );
    const { token: custToken } = await createCustomerWithUser(prisma, {
      email: "buyer@example.com",
      name: "Buyer",
      customerCode: "CUST-000001",
    });
    const { p1 } = await seedProducts();

    // 1. Non-COD order: PENDING -> CONFIRMED (PAID) -> CANCELLED (REFUNDED + stock restored)
    const nonCodRes = await request(app)
      .post("/api/orders")
      .set("Authorization", `Bearer ${custToken}`)
      .send({
        items: [{ productId: p1.id, quantity: 2 }],
        paymentMethod: PaymentMethod.UPI,
        shippingState: "Karnataka",
      });
    expect(nonCodRes.status).toBe(201);
    const nonCodId = nonCodRes.body.data.id;

    // Customer cannot update status
    const custStatusRes = await request(app)
      .put(`/api/orders/${nonCodId}/status`)
      .set("Authorization", `Bearer ${custToken}`)
      .send({ status: OrderStatus.CONFIRMED });
    expect(custStatusRes.status).toBe(403);

    // Invalid jump PENDING -> SHIPPED
    const invalidJumpRes = await request(app)
      .put(`/api/orders/${nonCodId}/status`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ status: OrderStatus.SHIPPED });
    expect(invalidJumpRes.status).toBe(409);

    // Invalid transition to RETURNED
    const returnedRes = await request(app)
      .put(`/api/orders/${nonCodId}/status`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ status: OrderStatus.RETURNED });
    expect(returnedRes.status).toBe(409);

    // Confirm non-COD -> payment becomes PAID with paidAt
    const confirmRes = await request(app)
      .put(`/api/orders/${nonCodId}/status`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ status: OrderStatus.CONFIRMED });
    expect(confirmRes.status).toBe(200);
    expect(confirmRes.body.data.payment.status).toBe(PaymentStatus.PAID);
    expect(confirmRes.body.data.payment.paidAt).toBeTruthy();

    // Cancel confirmed non-COD -> payment becomes REFUNDED, stock restored
    const cancelRes = await request(app)
      .put(`/api/orders/${nonCodId}/status`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ status: OrderStatus.CANCELLED });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.data.status).toBe(OrderStatus.CANCELLED);
    expect(cancelRes.body.data.payment.status).toBe(PaymentStatus.REFUNDED);
    expect((await prisma.product.findUniqueOrThrow({ where: { id: p1.id } })).stockQuantity).toBe(10);

    // Double cancel -> 409
    const doubleCancelRes = await request(app)
      .put(`/api/orders/${nonCodId}/status`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ status: OrderStatus.CANCELLED });
    expect(doubleCancelRes.status).toBe(409);

    // 2. COD order: PENDING -> CONFIRMED (still PENDING) -> PROCESSING -> SHIPPED -> DELIVERED (PAID)
    const codRes = await request(app)
      .post("/api/orders")
      .set("Authorization", `Bearer ${custToken}`)
      .send({
        items: [{ productId: p1.id, quantity: 1 }],
        paymentMethod: PaymentMethod.COD,
        shippingState: "Tamil Nadu",
      });
    const codId = codRes.body.data.id;

    const codConfirm = await request(app)
      .put(`/api/orders/${codId}/status`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ status: OrderStatus.CONFIRMED });
    expect(codConfirm.body.data.payment.status).toBe(PaymentStatus.PENDING);

    await request(app)
      .put(`/api/orders/${codId}/status`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ status: OrderStatus.PROCESSING });
    await request(app)
      .put(`/api/orders/${codId}/status`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ status: OrderStatus.SHIPPED });
    const codDeliver = await request(app)
      .put(`/api/orders/${codId}/status`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ status: OrderStatus.DELIVERED });
    expect(codDeliver.status).toBe(200);
    expect(codDeliver.body.data.payment.status).toBe(PaymentStatus.PAID);
    expect(codDeliver.body.data.payment.paidAt).toBeTruthy();

    // Cancelling DELIVERED gives 409
    const cancelDelivered = await request(app)
      .put(`/api/orders/${codId}/status`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ status: OrderStatus.CANCELLED });
    expect(cancelDelivered.status).toBe(409);

    // 3. Cancelling PENDING order -> payment becomes FAILED
    const pendingRes = await request(app)
      .post("/api/orders")
      .set("Authorization", `Bearer ${custToken}`)
      .send({
        items: [{ productId: p1.id, quantity: 1 }],
        paymentMethod: PaymentMethod.UPI,
        shippingState: "Gujarat",
      });
    const pendingCancel = await request(app)
      .put(`/api/orders/${pendingRes.body.data.id}/status`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ status: OrderStatus.CANCELLED });
    expect(pendingCancel.status).toBe(200);
    expect(pendingCancel.body.data.payment.status).toBe(PaymentStatus.FAILED);
  });

  it("isolates orders by customer and supports inclusive date range filters", async () => {
    const app = createApp({ prisma });
    const { token: adminToken } = await createUserAndToken(
      prisma,
      "admin@example.com",
      Role.SUPER_ADMIN,
    );
    const c1 = await createCustomerWithUser(prisma, {
      email: "c1@example.com",
      name: "Alice",
      customerCode: "CUST-000001",
    });
    const c2 = await createCustomerWithUser(prisma, {
      email: "c2@example.com",
      name: "Bob",
      customerCode: "CUST-000002",
    });
    const { p1 } = await seedProducts();

    const o1 = await request(app)
      .post("/api/orders")
      .set("Authorization", `Bearer ${c1.token}`)
      .send({
        items: [{ productId: p1.id, quantity: 1 }],
        paymentMethod: PaymentMethod.UPI,
        shippingState: "Kerala",
      });
    const o2 = await request(app)
      .post("/api/orders")
      .set("Authorization", `Bearer ${c2.token}`)
      .send({
        items: [{ productId: p1.id, quantity: 1 }],
        paymentMethod: PaymentMethod.UPI,
        shippingState: "Punjab",
      });

    // Set o1 to 00:30 IST on 2026-11-15 (2026-11-14T19:00:00.000Z)
    // and o2 to 23:30 IST on 2026-11-15 (2026-11-15T18:00:00.000Z)
    await prisma.order.update({
      where: { id: o1.body.data.id },
      data: { placedAt: new Date("2026-11-15T00:30:00.000+05:30") },
    });
    await prisma.order.update({
      where: { id: o2.body.data.id },
      data: { placedAt: new Date("2026-11-15T23:30:00.000+05:30") },
    });

    // Outside boundary: 23:30 IST on 2026-11-14 and 00:30 IST on 2026-11-16
    const oPrev = await request(app)
      .post("/api/orders")
      .set("Authorization", `Bearer ${c2.token}`)
      .send({
        items: [{ productId: p1.id, quantity: 1 }],
        paymentMethod: PaymentMethod.UPI,
        shippingState: "Punjab",
      });
    const oNext = await request(app)
      .post("/api/orders")
      .set("Authorization", `Bearer ${c2.token}`)
      .send({
        items: [{ productId: p1.id, quantity: 1 }],
        paymentMethod: PaymentMethod.UPI,
        shippingState: "Punjab",
      });
    await prisma.order.update({
      where: { id: oPrev.body.data.id },
      data: { placedAt: new Date("2026-11-14T23:30:00.000+05:30") },
    });
    await prisma.order.update({
      where: { id: oNext.body.data.id },
      data: { placedAt: new Date("2026-11-16T00:30:00.000+05:30") },
    });

    // c1 cannot see c2's order
    const forbiddenGet = await request(app)
      .get(`/api/orders/${o2.body.data.id}`)
      .set("Authorization", `Bearer ${c1.token}`);
    expect(forbiddenGet.status).toBe(404);

    // c1 list only returns o1
    const c1List = await request(app)
      .get("/api/orders")
      .set("Authorization", `Bearer ${c1.token}`);
    expect(c1List.status).toBe(200);
    expect(c1List.body.data).toHaveLength(1);
    expect(c1List.body.data[0].id).toBe(o1.body.data.id);

    // Date-only from/to uses Asia/Kolkata day boundaries (00:00:00+05:30 to 23:59:59.999+05:30)
    const dateFiltered = await request(app)
      .get("/api/orders?from=2026-11-15&to=2026-11-15")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(dateFiltered.status).toBe(200);
    const filteredIds = dateFiltered.body.data.map((o: { id: string }) => o.id);
    expect(filteredIds).toHaveLength(2);
    expect(filteredIds).toContain(o1.body.data.id);
    expect(filteredIds).toContain(o2.body.data.id);

    // Full ISO timestamps with an offset are used as given
    const isoFiltered = await request(app)
      .get(
        `/api/orders?from=${encodeURIComponent("2026-11-15T18:00:00.000Z")}&to=${encodeURIComponent("2026-11-15T19:00:00.000Z")}`,
      )
      .set("Authorization", `Bearer ${adminToken}`);
    expect(isoFiltered.status).toBe(200);
    const isoIds = isoFiltered.body.data.map((o: { id: string }) => o.id);
    expect(isoIds).toHaveLength(2);
    expect(isoIds).toContain(o2.body.data.id);
    expect(isoIds).toContain(oNext.body.data.id);

    // from > to gives 400
    const badRange = await request(app)
      .get("/api/orders?from=2026-11-16&to=2026-11-15")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(badRange.status).toBe(400);
  });

  it("handles two simultaneous orders competing for the last unit (10 iterations)", async () => {
    const app = createApp({ prisma });
    const category = await prisma.category.create({
      data: { name: "Limited", slug: "limited" },
    });
    const c1 = await createCustomerWithUser(prisma, {
      email: "race1@example.com",
      name: "Race One",
      customerCode: "CUST-000001",
    });
    const c2 = await createCustomerWithUser(prisma, {
      email: "race2@example.com",
      name: "Race Two",
      customerCode: "CUST-000002",
    });

    for (let i = 0; i < 10; i++) {
      const product = await prisma.product.create({
        data: {
          sku: `RACE-${i}`,
          name: `Last Unit Item ${i}`,
          categoryId: category.id,
          pricePaise: 10000,
          costPricePaise: 5000,
          stockQuantity: 1,
        },
      });

      const [r1, r2] = await Promise.all([
        request(app)
          .post("/api/orders")
          .set("Authorization", `Bearer ${c1.token}`)
          .send({
            items: [{ productId: product.id, quantity: 1 }],
            paymentMethod: PaymentMethod.UPI,
            shippingState: "Karnataka",
          }),
        request(app)
          .post("/api/orders")
          .set("Authorization", `Bearer ${c2.token}`)
          .send({
            items: [{ productId: product.id, quantity: 1 }],
            paymentMethod: PaymentMethod.UPI,
            shippingState: "Karnataka",
          }),
      ]);

      const statuses = [r1.status, r2.status].sort((a, b) => a - b);
      expect(statuses).toEqual([201, 409]);

      const refreshed = await prisma.product.findUniqueOrThrow({
        where: { id: product.id },
      });
      expect(refreshed.stockQuantity).toBe(0);
    }
  });

  it("handles two simultaneous cancels restoring stock exactly once", async () => {
    const app = createApp({ prisma });
    const { token: adminToken } = await createUserAndToken(
      prisma,
      "admin@example.com",
      Role.SUPER_ADMIN,
    );
    const { token: custToken } = await createCustomerWithUser(prisma, {
      email: "cancelrace@example.com",
      name: "Cancel Race",
      customerCode: "CUST-000001",
    });
    const { p1 } = await seedProducts();

    const orderRes = await request(app)
      .post("/api/orders")
      .set("Authorization", `Bearer ${custToken}`)
      .send({
        items: [{ productId: p1.id, quantity: 4 }],
        paymentMethod: PaymentMethod.UPI,
        shippingState: "Delhi",
      });
    expect(orderRes.status).toBe(201);
    const orderId = orderRes.body.data.id;

    const [c1, c2] = await Promise.all([
      request(app)
        .put(`/api/orders/${orderId}/status`)
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ status: OrderStatus.CANCELLED }),
      request(app)
        .put(`/api/orders/${orderId}/status`)
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ status: OrderStatus.CANCELLED }),
    ]);

    const statuses = [c1.status, c2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);

    const refreshed = await prisma.product.findUniqueOrThrow({
      where: { id: p1.id },
    });
    expect(refreshed.stockQuantity).toBe(10);
  });
});
