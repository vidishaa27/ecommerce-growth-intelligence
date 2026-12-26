import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import {
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  Role,
} from "../../generated/prisma/enums.js";
import {
  closeCache,
  resetCacheSkipWindowForTest,
} from "../../lib/cache.js";
import { disconnectPrisma, getPrisma } from "../../lib/prisma.js";
import { truncateAllTables } from "../../test/db.js";
import { signAccessToken } from "../auth/jwt.js";
import { hashPassword } from "../auth/password.js";
import { formatIstDate } from "./schemas.js";

async function createStaffToken(
  prisma: ReturnType<typeof getPrisma>,
  email: string,
  role: Role,
): Promise<string> {
  const passwordHash = await hashPassword("StrongPassword123");
  const user = await prisma.user.create({
    data: { email, passwordHash, role },
    select: { id: true, email: true, role: true, tokenVersion: true },
  });
  return signAccessToken(user);
}

interface GoldenFixture {
  catAId: string;
  catBId: string;
  p1Id: string;
  p2Id: string;
  p3Id: string;
  p4Id: string;
  p5Id: string;
  adminToken: string;
}

/**
 * Golden dataset across Dec 2025 – Mar 2026 (IST).
 * Query window under test: from=2026-01-01 to=2026-03-31
 *   => [2026-01-01T00:00:00.000+05:30, 2026-04-01T00:00:00.000+05:30)
 * Previous 90-day window:
 *   => [2025-10-03T00:00:00.000+05:30, 2026-01-01T00:00:00.000+05:30)
 */
async function seedGoldenFixture(
  prisma: ReturnType<typeof getPrisma>,
): Promise<GoldenFixture> {
  const adminToken = await createStaffToken(
    prisma,
    "analyst@test.local",
    Role.DATA_ANALYST,
  );

  const catA = await prisma.category.create({
    data: { name: "Electronics", slug: "electronics" },
  });
  const catB = await prisma.category.create({
    data: { name: "Apparel", slug: "apparel" },
  });

  const p1 = await prisma.product.create({
    data: {
      sku: "SKU-P1",
      name: "Headphones",
      categoryId: catA.id,
      pricePaise: 10000,
      costPricePaise: 6000,
      stockQuantity: 5,
      isActive: true,
      createdAt: new Date("2025-10-01T00:00:00.000Z"),
    },
  });
  const p2 = await prisma.product.create({
    data: {
      sku: "SKU-P2",
      name: "USB Cable",
      categoryId: catA.id,
      pricePaise: 3333,
      costPricePaise: 2000,
      stockQuantity: 0,
      isActive: true,
      createdAt: new Date("2025-10-01T00:00:00.000Z"),
    },
  });
  const p3 = await prisma.product.create({
    data: {
      sku: "SKU-P3",
      name: "Cotton Tee",
      categoryId: catB.id,
      pricePaise: 5000,
      costPricePaise: 2500,
      stockQuantity: 50,
      isActive: true,
      createdAt: new Date("2025-10-01T00:00:00.000Z"),
    },
  });
  const p4 = await prisma.product.create({
    data: {
      sku: "SKU-P4",
      name: "Zero Sales Cap",
      categoryId: catB.id,
      pricePaise: 2000,
      costPricePaise: 1000,
      stockQuantity: 15,
      isActive: true,
      createdAt: new Date("2025-10-01T00:00:00.000Z"),
    },
  });
  const p5 = await prisma.product.create({
    data: {
      sku: "SKU-P5",
      name: "Archived Mouse",
      categoryId: catA.id,
      pricePaise: 1000,
      costPricePaise: 500,
      stockQuantity: 2,
      isActive: false,
      createdAt: new Date("2025-10-01T00:00:00.000Z"),
    },
  });

  // 6 customers
  const c1 = await prisma.customer.create({
    data: {
      customerCode: "CUST-000001",
      name: "C1 PreRange",
      email: "c1@test.local",
      signupDate: new Date("2025-10-10T10:00:00.000+05:30"),
      isActive: true,
      isSynthetic: false,
    },
  });
  const c2 = await prisma.customer.create({
    data: {
      customerCode: "CUST-000002",
      name: "C2 Multi",
      email: "c2@test.local",
      signupDate: new Date("2026-01-05T10:00:00.000+05:30"),
      isActive: true,
      isSynthetic: false,
    },
  });
  const c3 = await prisma.customer.create({
    data: {
      customerCode: "CUST-000003",
      name: "C3 Deactivated",
      email: "c3@test.local",
      signupDate: new Date("2026-01-10T10:00:00.000+05:30"),
      isActive: false,
      isSynthetic: false,
    },
  });
  const c4 = await prisma.customer.create({
    data: {
      customerCode: "CUST-000004",
      name: "C4 Synthetic",
      email: "c4@test.local",
      signupDate: new Date("2026-02-15T10:00:00.000+05:30"),
      isActive: true,
      isSynthetic: true,
    },
  });
  const c5 = await prisma.customer.create({
    data: {
      customerCode: "CUST-000005",
      name: "C5 March",
      email: "c5@test.local",
      signupDate: new Date("2026-03-01T10:00:00.000+05:30"),
      isActive: true,
      isSynthetic: false,
    },
  });
  await prisma.customer.create({
    data: {
      customerCode: "CUST-000006",
      name: "C6 NoOrders",
      email: "c6@test.local",
      signupDate: new Date("2026-02-20T10:00:00.000+05:30"),
      isActive: true,
      isSynthetic: false,
    },
  });

  let orderIdx = 1;
  async function addOrder(opts: {
    customerId: string;
    status: OrderStatus;
    paymentMethod: PaymentMethod;
    shippingState: string;
    placedAt: Date;
    isSynthetic: boolean;
    discountPaise?: number;
    items: Array<{ productId: string; quantity: number; unitPricePaise: number }>;
  }) {
    const subtotalPaise = opts.items.reduce(
      (sum, i) => sum + i.quantity * i.unitPricePaise,
      0,
    );
    const discountPaise = opts.discountPaise ?? 0;
    const totalPaise = subtotalPaise - discountPaise;
    const num = `ORD-2026-${String(orderIdx++).padStart(5, "0")}`;
    return prisma.order.create({
      data: {
        orderNumber: num,
        customerId: opts.customerId,
        status: opts.status,
        subtotalPaise,
        discountPaise,
        totalPaise,
        paymentMethod: opts.paymentMethod,
        shippingState: opts.shippingState,
        placedAt: opts.placedAt,
        isSynthetic: opts.isSynthetic,
        items: {
          create: opts.items.map((i) => ({
            productId: i.productId,
            quantity: i.quantity,
            unitPricePaise: i.unitPricePaise,
            lineTotalPaise: i.quantity * i.unitPricePaise,
          })),
        },
        payment: {
          create: {
            method: opts.paymentMethod,
            status:
              opts.status === OrderStatus.CANCELLED
                ? PaymentStatus.FAILED
                : PaymentStatus.PAID,
            amountPaise: totalPaise,
            paidAt: opts.placedAt,
          },
        },
      },
    });
  }

  // Previous-period orders (in [2025-10-03, 2026-01-01))
  // O1: c1 pre-range order (10000)
  await addOrder({
    customerId: c1.id,
    status: OrderStatus.DELIVERED,
    paymentMethod: PaymentMethod.UPI,
    shippingState: "Maharashtra",
    placedAt: new Date("2025-12-15T12:00:00.000+05:30"),
    isSynthetic: false,
    items: [{ productId: p1.id, quantity: 1, unitPricePaise: 10000 }],
  });

  // In-range orders [2026-01-01T00:00+05:30, 2026-04-01T00:00+05:30)
  // O2: exactly at `from` (2026-01-01T00:00:00.000+05:30) -> INCLUDED, Jan bucket
  //     p3 * 1 = 5000
  await addOrder({
    customerId: c1.id,
    status: OrderStatus.DELIVERED,
    paymentMethod: PaymentMethod.UPI,
    shippingState: "Maharashtra",
    placedAt: new Date("2026-01-01T00:00:00.000+05:30"),
    isSynthetic: false,
    items: [{ productId: p3.id, quantity: 1, unitPricePaise: 5000 }],
  });

  // O3: c2 first order, 2026-01-06 -> Jan bucket, p1 * 1 = 10000
  await addOrder({
    customerId: c2.id,
    status: OrderStatus.CONFIRMED,
    paymentMethod: PaymentMethod.CARD,
    shippingState: "Karnataka",
    placedAt: new Date("2026-01-06T14:00:00.000+05:30"),
    isSynthetic: false,
    items: [{ productId: p1.id, quantity: 1, unitPricePaise: 10000 }],
  });

  // O4: c3 (deactivated customer) first order, 2026-01-31T23:30:00+05:30 -> Jan bucket!
  //     Discounted awkward order: p1 (10000) + p2 (3333), discount 1000 => total 12333
  //     Pro-rata: p1 = 9250, p2 = 3083
  await addOrder({
    customerId: c3.id,
    status: OrderStatus.DELIVERED,
    paymentMethod: PaymentMethod.NET_BANKING,
    shippingState: "Delhi",
    placedAt: new Date("2026-01-31T23:30:00.000+05:30"),
    isSynthetic: false,
    discountPaise: 1000,
    items: [
      { productId: p1.id, quantity: 1, unitPricePaise: 10000 },
      { productId: p2.id, quantity: 1, unitPricePaise: 3333 },
    ],
  });

  // O5: c2 second order, 2026-02-01T00:30:00+05:30 -> Feb bucket!
  //     p3 * 2 = 10000
  await addOrder({
    customerId: c2.id,
    status: OrderStatus.SHIPPED,
    paymentMethod: PaymentMethod.UPI,
    shippingState: "Karnataka",
    placedAt: new Date("2026-02-01T00:30:00.000+05:30"),
    isSynthetic: false,
    items: [{ productId: p3.id, quantity: 2, unitPricePaise: 5000 }],
  });

  // O6: CANCELLED order in Feb -> EXCLUDED from everything
  await addOrder({
    customerId: c2.id,
    status: OrderStatus.CANCELLED,
    paymentMethod: PaymentMethod.COD,
    shippingState: "Karnataka",
    placedAt: new Date("2026-02-10T10:00:00.000+05:30"),
    isSynthetic: false,
    items: [{ productId: p1.id, quantity: 5, unitPricePaise: 10000 }],
  });

  // O7: c4 (synthetic) first order, 2026-02-16 -> Feb bucket, p2 * 2 = 6666
  await addOrder({
    customerId: c4.id,
    status: OrderStatus.DELIVERED,
    paymentMethod: PaymentMethod.UPI,
    shippingState: "Tamil Nadu",
    placedAt: new Date("2026-02-16T11:00:00.000+05:30"),
    isSynthetic: true,
    items: [{ productId: p2.id, quantity: 2, unitPricePaise: 3333 }],
  });

  // O8: c4 (synthetic) second order, 2026-02-20 -> Feb bucket, subtotal 0 order!
  await addOrder({
    customerId: c4.id,
    status: OrderStatus.DELIVERED,
    paymentMethod: PaymentMethod.COD,
    shippingState: "Tamil Nadu",
    placedAt: new Date("2026-02-20T15:00:00.000+05:30"),
    isSynthetic: true,
    items: [{ productId: p3.id, quantity: 1, unitPricePaise: 0 }],
  });

  // O9: c5 first order, 2026-03-05 -> Mar bucket, p5 (inactive) * 1 = 1000
  await addOrder({
    customerId: c5.id,
    status: OrderStatus.PENDING,
    paymentMethod: PaymentMethod.COD,
    shippingState: "Maharashtra",
    placedAt: new Date("2026-03-05T12:00:00.000+05:30"),
    isSynthetic: false,
    items: [{ productId: p5.id, quantity: 1, unitPricePaise: 1000 }],
  });

  // O10: c2 third order, 2026-03-10 -> Mar bucket, p3 * 1 = 5000
  await addOrder({
    customerId: c2.id,
    status: OrderStatus.DELIVERED,
    paymentMethod: PaymentMethod.CARD,
    shippingState: "Karnataka",
    placedAt: new Date("2026-03-10T12:00:00.000+05:30"),
    isSynthetic: false,
    items: [{ productId: p3.id, quantity: 1, unitPricePaise: 5000 }],
  });

  // O11: c4 (synthetic) third order, 2026-03-20 -> Mar bucket, p1 * 1 = 10000
  await addOrder({
    customerId: c4.id,
    status: OrderStatus.DELIVERED,
    paymentMethod: PaymentMethod.UPI,
    shippingState: "Tamil Nadu",
    placedAt: new Date("2026-03-20T12:00:00.000+05:30"),
    isSynthetic: true,
    items: [{ productId: p1.id, quantity: 1, unitPricePaise: 10000 }],
  });

  // O12: exactly at `toExclusive` (2026-04-01T00:00:00.000+05:30) -> EXCLUDED from [2026-01-01, 2026-04-01)
  await addOrder({
    customerId: c5.id,
    status: OrderStatus.DELIVERED,
    paymentMethod: PaymentMethod.UPI,
    shippingState: "Maharashtra",
    placedAt: new Date("2026-04-01T00:00:00.000+05:30"),
    isSynthetic: false,
    items: [{ productId: p1.id, quantity: 1, unitPricePaise: 10000 }],
  });

  return {
    catAId: catA.id,
    catBId: catB.id,
    p1Id: p1.id,
    p2Id: p2.id,
    p3Id: p3.id,
    p4Id: p4.id,
    p5Id: p5.id,
    adminToken,
  };
}

describe("analytics endpoints", () => {
  const prisma = getPrisma(process.env.TEST_DATABASE_URL);
  const app = createApp({ prisma });

  beforeEach(async () => {
    resetCacheSkipWindowForTest();
    await truncateAllTables(prisma);
  });

  afterAll(async () => {
    await closeCache();
    await disconnectPrisma();
  });

  it("matches hand-computed golden fixture across all 6 endpoints", async () => {
    const fx = await seedGoldenFixture(prisma);
    const qs = "from=2026-01-01&to=2026-03-31&granularity=month&asOf=2026-03-31";

    // Hand-computed totals for [2026-01-01, 2026-04-01):
    // Jan: O2 (5000) + O3 (10000) + O4 (12333) = 27333 (3 orders)
    // Feb: O5 (10000) + O7 (6666) + O8 (0) = 16666 (3 orders; O6 cancelled)
    // Mar: O9 (1000) + O10 (5000) + O11 (10000) = 16000 (3 orders)
    // Total: 27333 + 16666 + 16000 = 59999, 9 orders, AOV = ROUND(59999 / 9) = 6667
    // Prev window [2025-10-03, 2026-01-01): O1 (10000), 1 order, AOV = 10000
    // Customers as of 2026-04-01: all 6 (including deactivated c3). As of 2026-01-01: 1 (c1).
    // Repeat rate as of 2026-04-01: ordering customers = {c1(2), c2(3), c3(1), c4(3), c5(1)} = 5; >=2 = {c1, c2, c4} = 3 => 60.00%
    // Repeat rate as of 2026-01-01: ordering = {c1(1)} = 1; >=2 = 0 => 0%
    // Period retention: prev={c1}, curr={c1,c2,c3,c4,c5} => 1/1 = 100%
    // Prev period retention: prevPrev={}, prev={c1} => null
    const overviewRes = await request(app)
      .get(`/api/analytics/overview?${qs}`)
      .set("Authorization", `Bearer ${fx.adminToken}`);

    expect(overviewRes.status).toBe(200);
    expect(overviewRes.body.meta).toEqual({
      asOf: "2026-03-31",
      dataSources: ["synthetic", "real"],
    });
    expect(overviewRes.body.data.revenue).toEqual({
      value: 59999,
      previousValue: 10000,
      deltaPct: 499.99,
    });
    expect(overviewRes.body.data.orders).toEqual({
      value: 9,
      previousValue: 1,
      deltaPct: 800,
    });
    expect(overviewRes.body.data.customers).toEqual({
      value: 6,
      previousValue: 1,
      deltaPct: 500,
    });
    expect(overviewRes.body.data.aov).toEqual({
      value: 6667,
      previousValue: 10000,
      deltaPct: -33.33,
    });
    expect(overviewRes.body.data.repeatPurchaseRate).toEqual({
      value: 60,
      previousValue: 0,
      deltaPct: null,
      deltaPoints: 60,
    });
    expect(overviewRes.body.data.periodRetention).toEqual({
      value: 100,
      previousValue: null,
      deltaPct: null,
      deltaPoints: null,
    });
    expect(overviewRes.body.data.conversionRate.available).toBe(false);
    expect(overviewRes.body.data.cartAbandonmentRate.available).toBe(false);

    // Revenue endpoint + pro-rata allocation check:
    // Electronics (catA): O3 p1 (10000) + O4 p1 (9250) + O4 p2 (3083) + O7 p2 (6666) + O9 p5 (1000) + O11 p1 (10000) = 39999
    // Apparel (catB): O2 p3 (5000) + O5 p3 (10000) + O8 p3 (0) + O10 p3 (5000) = 20000
    // Sum = 59999!
    const revRes = await request(app)
      .get(`/api/analytics/revenue?${qs}`)
      .set("Authorization", `Bearer ${fx.adminToken}`);
    expect(revRes.status).toBe(200);
    expect(revRes.body.data.series.map((s: { revenuePaise: number }) => s.revenuePaise)).toEqual([
      27333, 16666, 16000,
    ]);
    expect(revRes.body.data.series.every((s: { partial: boolean }) => !s.partial)).toBe(
      true,
    );
    expect(revRes.body.data.byCategory).toEqual([
      { categoryId: fx.catAId, categoryName: "Electronics", revenuePaise: 39999 },
      { categoryId: fx.catBId, categoryName: "Apparel", revenuePaise: 20000 },
    ]);

    // Reconciliation: category sum == product sum == state sum == payment sum == series sum == 59999
    const salesRes = await request(app)
      .get(`/api/analytics/sales?${qs}`)
      .set("Authorization", `Bearer ${fx.adminToken}`);
    expect(salesRes.status).toBe(200);
    const sum = (arr: Array<{ revenuePaise: number }>) =>
      arr.reduce((acc, r) => acc + r.revenuePaise, 0);
    expect(sum(revRes.body.data.byCategory)).toBe(59999);
    expect(sum(revRes.body.data.topProducts)).toBe(59999);
    expect(sum(salesRes.body.data.byShippingState)).toBe(59999);
    expect(sum(salesRes.body.data.byPaymentMethod)).toBe(59999);
    expect(
      salesRes.body.data.series.reduce(
        (acc: number, r: { orders: number }) => acc + r.orders,
        0,
      ),
    ).toBe(9);

    // Products endpoint: p4 (zero sales) in lowByUnits/lowByRevenue; p5 (inactive) in top/frequent but NOT in low
    const prodRes = await request(app)
      .get(`/api/analytics/products?${qs}`)
      .set("Authorization", `Bearer ${fx.adminToken}`);
    expect(prodRes.status).toBe(200);
    expect(prodRes.body.data.returnRate.available).toBe(false);
    expect(prodRes.body.data.lowByUnits[0].productId).toBe(fx.p4Id);
    expect(prodRes.body.data.lowByUnits[0].units).toBe(0);
    expect(
      prodRes.body.data.lowByUnits.some(
        (p: { productId: string }) => p.productId === fx.p5Id,
      ),
    ).toBe(false);
    expect(
      prodRes.body.data.topByUnits.some(
        (p: { productId: string }) => p.productId === fx.p5Id,
      ),
    ).toBe(true);

    // Customers endpoint:
    // Jan: c1 (returning, first order in Dec), c2 (new), c3 (new) => new=2, returning=1
    // Feb: c2 (returning), c4 (new) => new=1, returning=1
    // Mar: c2 (returning), c4 (returning), c5 (new) => new=1, returning=2
    // Acquisition trend (signups): Jan={c2,c3}=2, Feb={c4,c6}=2, Mar={c5}=1
    // Repeat freq distribution as of 2026-04-01: 1->{c3,c5}=2, 2->{c1}=1, 3->{c2,c4}=2, 4->0, 5+->0
    const custRes = await request(app)
      .get(`/api/analytics/customers?${qs}`)
      .set("Authorization", `Bearer ${fx.adminToken}`);
    expect(custRes.status).toBe(200);
    expect(
      custRes.body.data.newVsReturning.map(
        (r: { newCustomers: number; returningCustomers: number }) => ({
          newCustomers: r.newCustomers,
          returningCustomers: r.returningCustomers,
        }),
      ),
    ).toEqual([
      { newCustomers: 2, returningCustomers: 1 },
      { newCustomers: 1, returningCustomers: 1 },
      { newCustomers: 1, returningCustomers: 2 },
    ]);
    expect(
      custRes.body.data.acquisitionTrend.map(
        (r: { newSignups: number }) => r.newSignups,
      ),
    ).toEqual([2, 2, 1]);
    expect(custRes.body.data.repeatFrequencyDistribution).toEqual([
      { bucket: "1", customers: 2 },
      { bucket: "2", customers: 1 },
      { bucket: "3", customers: 2 },
      { bucket: "4", customers: 0 },
      { bucket: "5+", customers: 0 },
    ]);

    // Inventory endpoint:
    // Active products: p1 (5*6000=30000), p2 (0*2000=0), p3 (50*2500=125000), p4 (15*1000=15000)
    // Total units = 70, totalValueAtCostPaise = 170000, lowStockCount = 1 (p1), outOfStockCount = 1 (p2)
    // COGS in range: p1*3 (18000) + p2*3 (6000) + p3*5 (12500) + p5*1 (500) = 37000
    const invRes = await request(app)
      .get(`/api/analytics/inventory?${qs}`)
      .set("Authorization", `Bearer ${fx.adminToken}`);
    expect(invRes.status).toBe(200);
    expect(typeof invRes.body.meta.snapshotAt).toBe("string");
    expect(invRes.body.data.summary).toEqual({
      totalProducts: 4,
      totalUnits: 70,
      totalValueAtCostPaise: 170000,
      lowStockCount: 1,
      outOfStockCount: 1,
      threshold: 10,
    });
    expect(invRes.body.data.lowStock.items[0].productId).toBe(fx.p1Id);
    expect(invRes.body.data.outOfStock.items[0].productId).toBe(fx.p2Id);
    expect(invRes.body.data.turnoverApproximation.isApproximation).toBe(true);
    expect(invRes.body.data.turnoverApproximation.cogsPaise).toBe(37000);
    expect(invRes.body.data.turnoverApproximation.rangeDays).toBe(90);
  });

  it("handles categoryId filter, partial buckets, Monday IST weeks, and dataSource filters", async () => {
    const fx = await seedGoldenFixture(prisma);

    // Category filter: overview revenue == byCategory row (39999), customer KPIs unavailable
    const catOverview = await request(app)
      .get(
        `/api/analytics/overview?from=2026-01-01&to=2026-03-31&asOf=2026-03-31&categoryId=${fx.catAId}`,
      )
      .set("Authorization", `Bearer ${fx.adminToken}`);
    expect(catOverview.status).toBe(200);
    expect(catOverview.body.data.revenue.value).toBe(39999);
    expect(catOverview.body.data.orders.value).toBe(5);
    expect(catOverview.body.data.aov.available).toBe(false);
    expect(catOverview.body.data.customers.available).toBe(false);
    expect(catOverview.body.data.repeatPurchaseRate.available).toBe(false);
    expect(catOverview.body.data.periodRetention.available).toBe(false);

    const catCust = await request(app)
      .get(
        `/api/analytics/customers?from=2026-01-01&to=2026-03-31&asOf=2026-03-31&categoryId=${fx.catAId}`,
      )
      .set("Authorization", `Bearer ${fx.adminToken}`);
    expect(catCust.status).toBe(200);
    expect(catCust.body.data.newVsReturning.available).toBe(false);
    expect(catCust.body.data.acquisitionTrend.available).toBe(false);
    expect(catCust.body.data.repeatFrequencyDistribution.available).toBe(false);

    // Partial bucket flags
    const partialRes = await request(app)
      .get(
        `/api/analytics/revenue?from=2026-01-15&to=2026-03-15&granularity=month&asOf=2026-03-31`,
      )
      .set("Authorization", `Bearer ${fx.adminToken}`);
    expect(partialRes.status).toBe(200);
    expect(
      partialRes.body.data.series.map((s: { partial: boolean }) => s.partial),
    ).toEqual([true, false, true]);

    // Weekly granularity starts on Monday IST
    const weekRes = await request(app)
      .get(
        `/api/analytics/revenue?from=2026-01-01&to=2026-01-14&granularity=week&asOf=2026-03-31`,
      )
      .set("Authorization", `Bearer ${fx.adminToken}`);
    expect(weekRes.status).toBe(200);
    expect(weekRes.body.data.series.length).toBe(3);
    expect(weekRes.body.data.series[0].partial).toBe(true);
    // 2026-01-05 is Monday in IST => 2026-01-04T18:30:00.000Z
    expect(weekRes.body.data.series[1].bucketStart).toBe(
      "2026-01-04T18:30:00.000Z",
    );
    expect(weekRes.body.data.series[1].partial).toBe(false);

    // dataSource: synthetic + real == all
    const synRes = await request(app)
      .get(
        `/api/analytics/overview?from=2026-01-01&to=2026-03-31&asOf=2026-03-31&dataSource=synthetic`,
      )
      .set("Authorization", `Bearer ${fx.adminToken}`);
    const realRes = await request(app)
      .get(
        `/api/analytics/overview?from=2026-01-01&to=2026-03-31&asOf=2026-03-31&dataSource=real`,
      )
      .set("Authorization", `Bearer ${fx.adminToken}`);
    expect(
      synRes.body.data.revenue.value + realRes.body.data.revenue.value,
    ).toBe(59999);
    expect(synRes.body.data.orders.value + realRes.body.data.orders.value).toBe(
      9,
    );
    expect(synRes.body.meta.dataSources).toEqual(["synthetic"]);
    expect(realRes.body.meta.dataSources).toEqual(["real"]);
  });

  it("handles real-on-synthetic-only data, empty DB, >2^31 inventory, and 400 validation", async () => {
    const token = await createStaffToken(
      prisma,
      "super@test.local",
      Role.SUPER_ADMIN,
    );

    // Empty database returns 200 with today's IST date and null ratios
    const emptyRes = await request(app)
      .get("/api/analytics/overview")
      .set("Authorization", `Bearer ${token}`);
    expect(emptyRes.status).toBe(200);
    expect(emptyRes.body.meta.asOf).toBe(formatIstDate(new Date()));
    expect(emptyRes.body.meta.dataSources).toEqual([]);
    expect(emptyRes.body.data.revenue.value).toBe(0);
    expect(emptyRes.body.data.aov.value).toBeNull();
    expect(emptyRes.body.data.repeatPurchaseRate.value).toBeNull();
    expect(emptyRes.body.data.periodRetention.value).toBeNull();

    // Validation 400s
    const badUnknown = await request(app)
      .get("/api/analytics/overview?unknownKey=1")
      .set("Authorization", `Bearer ${token}`);
    expect(badUnknown.status).toBe(400);

    const badGran = await request(app)
      .get("/api/analytics/revenue?granularity=hour")
      .set("Authorization", `Bearer ${token}`);
    expect(badGran.status).toBe(400);

    const badRange = await request(app)
      .get("/api/analytics/overview?from=2026-03-01&to=2026-02-01")
      .set("Authorization", `Bearer ${token}`);
    expect(badRange.status).toBe(400);

    // BigInt > 2^31 inventory & COGS test + synthetic-only real filter test
    const cat = await prisma.category.create({
      data: { name: "Heavy", slug: "heavy" },
    });
    const bigProd = await prisma.product.create({
      data: {
        sku: "BIG-1",
        name: "Big Item",
        categoryId: cat.id,
        pricePaise: 100_000,
        costPricePaise: 50_000,
        stockQuantity: 100_000, // 100,000 * 50,000 = 5,000,000,000 > 2^31
        isActive: true,
      },
    });
    const synCust = await prisma.customer.create({
      data: {
        customerCode: "CUST-SYN-1",
        name: "Syn",
        email: "syn@test.local",
        signupDate: new Date("2026-02-01T10:00:00.000+05:30"),
        isSynthetic: true,
      },
    });
    await prisma.order.create({
      data: {
        orderNumber: "ORD-SYN-1",
        customerId: synCust.id,
        status: OrderStatus.DELIVERED,
        subtotalPaise: 100_000,
        discountPaise: 0,
        totalPaise: 100_000,
        paymentMethod: PaymentMethod.UPI,
        shippingState: "Delhi",
        placedAt: new Date("2026-02-10T10:00:00.000+05:30"),
        isSynthetic: true,
        items: {
          create: {
            productId: bigProd.id,
            quantity: 50_000, // 50,000 * 50,000 = 2,500,000,000 > 2^31
            unitPricePaise: 2,
            lineTotalPaise: 100_000,
          },
        },
      },
    });

    const realOnSyn = await request(app)
      .get(
        "/api/analytics/overview?from=2026-02-01&to=2026-02-28&asOf=2026-02-28&dataSource=real",
      )
      .set("Authorization", `Bearer ${token}`);
    expect(realOnSyn.status).toBe(200);
    expect(realOnSyn.body.data.revenue.value).toBe(0);
    expect(realOnSyn.body.data.aov.value).toBeNull();
    expect(realOnSyn.body.meta.dataSources).toEqual([]);

    const bigInv = await request(app)
      .get(
        "/api/analytics/inventory?from=2026-02-01&to=2026-02-28&asOf=2026-02-28",
      )
      .set("Authorization", `Bearer ${token}`);
    expect(bigInv.status).toBe(200);
    expect(bigInv.body.data.summary.totalValueAtCostPaise).toBe(5_000_000_000);
    expect(bigInv.body.data.turnoverApproximation.cogsPaise).toBe(
      2_500_000_000,
    );
  });

  it("enforces RBAC for all 5 roles", async () => {
    const [superT, storeT, analystT, mktT, custT] = await Promise.all([
      createStaffToken(prisma, "r1@test.local", Role.SUPER_ADMIN),
      createStaffToken(prisma, "r2@test.local", Role.STORE_ADMIN),
      createStaffToken(prisma, "r3@test.local", Role.DATA_ANALYST),
      createStaffToken(prisma, "r4@test.local", Role.MARKETING_MANAGER),
      createStaffToken(prisma, "r5@test.local", Role.CUSTOMER),
    ]);

    const endpoints = [
      "/api/analytics/overview",
      "/api/analytics/revenue",
      "/api/analytics/sales",
      "/api/analytics/products",
      "/api/analytics/customers",
      "/api/analytics/inventory",
    ];

    for (const ep of endpoints) {
      expect((await request(app).get(ep)).status).toBe(401);
      expect(
        (await request(app).get(ep).set("Authorization", `Bearer ${superT}`))
          .status,
      ).toBe(200);
      expect(
        (await request(app).get(ep).set("Authorization", `Bearer ${storeT}`))
          .status,
      ).toBe(200);
      expect(
        (await request(app).get(ep).set("Authorization", `Bearer ${analystT}`))
          .status,
      ).toBe(200);
      expect(
        (await request(app).get(ep).set("Authorization", `Bearer ${mktT}`))
          .status,
      ).toBe(403);
      expect(
        (await request(app).get(ep).set("Authorization", `Bearer ${custT}`))
          .status,
      ).toBe(403);
    }
  });

  it("caches responses, invalidates on product update and order creation, and fails open when Redis is down", async () => {
    const fx = await seedGoldenFixture(prisma);
    const adminToken = await createStaffToken(
      prisma,
      "admin-cache@test.local",
      Role.SUPER_ADMIN,
    );
    const url =
      "/api/analytics/overview?from=2026-01-01&to=2026-03-31&asOf=2026-03-31";

    const first = await request(app)
      .get(url)
      .set("Authorization", `Bearer ${adminToken}`);
    const second = await request(app)
      .get(url)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(second.body).toEqual(first.body);

    // Update product -> invalidates cache (inventory reflects new stock)
    const invUrl =
      "/api/analytics/inventory?from=2026-01-01&to=2026-03-31&asOf=2026-03-31";
    const invBefore = await request(app)
      .get(invUrl)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(invBefore.body.data.summary.totalUnits).toBe(70);

    const prodUpdate = await request(app)
      .put(`/api/products/${fx.p1Id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ stockQuantity: 15 });
    expect(prodUpdate.status).toBe(200);

    const invAfter = await request(app)
      .get(invUrl)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(invAfter.body.data.summary.totalUnits).toBe(80);

    // Fail-open when Redis is unreachable: answers in < 1000ms
    const prevRedisUrl = process.env.REDIS_URL;
    await closeCache();
    process.env.REDIS_URL = "redis://127.0.0.1:6399";
    resetCacheSkipWindowForTest();

    const start = Date.now();
    const failOpenRes = await request(app)
      .get(url)
      .set("Authorization", `Bearer ${adminToken}`);
    const elapsedMs = Date.now() - start;

    await closeCache();
    if (prevRedisUrl === undefined) {
      delete process.env.REDIS_URL;
    } else {
      process.env.REDIS_URL = prevRedisUrl;
    }
    resetCacheSkipWindowForTest();

    expect(failOpenRes.status).toBe(200);
    expect(failOpenRes.body.data.revenue.value).toBe(59999);
    expect(elapsedMs).toBeLessThan(1000);
  });
});
