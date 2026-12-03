import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import { disconnectPrisma, getPrisma } from "./lib/prisma.js";
import { assertSafeTestDatabase, truncateAllTables } from "./test/db.js";

describe("truncate guard", () => {
  it("refuses when TEST_DATABASE_URL is missing", () => {
    expect(() =>
      assertSafeTestDatabase(
        undefined,
        "postgresql://user:pass@127.0.0.1:5432/ecom_dev",
      ),
    ).toThrow(/TEST_DATABASE_URL must be set/);
  });

  it("refuses when database name does not end in _test", () => {
    expect(() =>
      assertSafeTestDatabase(
        "postgresql://user:pass@127.0.0.1:5432/ecom_dev",
        "postgresql://user:pass@127.0.0.1:5432/ecom_prod",
      ),
    ).toThrow(/must end in "_test"/);
  });

  it("refuses when TEST_DATABASE_URL matches DATABASE_URL", () => {
    const sameUrl = "postgresql://user:pass@127.0.0.1:5432/ecom_test";
    expect(() => assertSafeTestDatabase(sameUrl, sameUrl)).toThrow(
      /must differ from DATABASE_URL/,
    );
  });

  it("allows a _test database that differs from DATABASE_URL", () => {
    const testUrl = "postgresql://user:pass@127.0.0.1:5432/ecom_test";
    const devUrl = "postgresql://user:pass@127.0.0.1:5432/ecom_dev";
    expect(assertSafeTestDatabase(testUrl, devUrl)).toBe(testUrl);
  });
});

describe("database constraints and relations", () => {
  const originalDatabaseUrl = process.env.DATABASE_URL;

  beforeAll(() => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  });

  beforeEach(async () => {
    await truncateAllTables(getPrisma());
  });

  afterAll(async () => {
    await disconnectPrisma();
    if (originalDatabaseUrl === undefined) {
      delete process.env.DATABASE_URL;
    } else {
      process.env.DATABASE_URL = originalDatabaseUrl;
    }
  });

  async function seedProductAndCustomer() {
    const prisma = getPrisma();
    const category = await prisma.category.create({
      data: { name: "Electronics", slug: "electronics" },
    });
    const product = await prisma.product.create({
      data: {
        sku: "SKU-001",
        name: "Wireless Mouse",
        categoryId: category.id,
        pricePaise: 99900,
        costPricePaise: 50000,
        stockQuantity: 10,
      },
    });
    const customer = await prisma.customer.create({
      data: {
        customerCode: "CUST-0001",
        name: "Asha Rao",
        email: "asha@example.com",
        city: "Bengaluru",
        state: "KA",
        signupDate: new Date("2026-01-01T00:00:00.000Z"),
      },
    });
    return { category, product, customer };
  }

  it("rejects negative stock_quantity via CHECK constraint", async () => {
    const prisma = getPrisma();
    const category = await prisma.category.create({
      data: { name: "Books", slug: "books" },
    });

    await expect(
      prisma.product.create({
        data: {
          sku: "SKU-NEG",
          name: "Negative Stock Item",
          categoryId: category.id,
          pricePaise: 10000,
          costPricePaise: 5000,
          stockQuantity: -1,
        },
      }),
    ).rejects.toThrow();
  });

  it("rejects negative orders.subtotal_paise via CHECK constraint", async () => {
    const prisma = getPrisma();
    const { customer } = await seedProductAndCustomer();

    await expect(
      prisma.order.create({
        data: {
          orderNumber: "ORD-NEG-SUB",
          customerId: customer.id,
          status: "PENDING",
          subtotalPaise: -100,
          discountPaise: 0,
          totalPaise: 0,
          paymentMethod: "UPI",
          shippingState: "KA",
          placedAt: new Date("2026-01-02T00:00:00.000Z"),
        },
      }),
    ).rejects.toThrow();
  });

  it("rejects mismatched orders.total_paise != subtotal_paise - discount_paise", async () => {
    const prisma = getPrisma();
    const { customer } = await seedProductAndCustomer();

    await expect(
      prisma.order.create({
        data: {
          orderNumber: "ORD-BAD-TOTAL",
          customerId: customer.id,
          status: "PENDING",
          subtotalPaise: 100000,
          discountPaise: 10000,
          totalPaise: 95000,
          paymentMethod: "CARD",
          shippingState: "KA",
          placedAt: new Date("2026-01-02T00:00:00.000Z"),
        },
      }),
    ).rejects.toThrow();
  });

  it("rejects mismatched order_items.line_total_paise != quantity * unit_price_paise", async () => {
    const prisma = getPrisma();
    const { product, customer } = await seedProductAndCustomer();
    const order = await prisma.order.create({
      data: {
        orderNumber: "ORD-0001",
        customerId: customer.id,
        status: "CONFIRMED",
        subtotalPaise: 199800,
        discountPaise: 0,
        totalPaise: 199800,
        paymentMethod: "UPI",
        shippingState: "KA",
        placedAt: new Date("2026-01-02T00:00:00.000Z"),
      },
    });

    await expect(
      prisma.orderItem.create({
        data: {
          orderId: order.id,
          productId: product.id,
          quantity: 2,
          unitPricePaise: 99900,
          lineTotalPaise: 100000,
        },
      }),
    ).rejects.toThrow();
  });

  it("rejects duplicate product in the same order via UNIQUE(order_id, product_id)", async () => {
    const prisma = getPrisma();
    const { product, customer } = await seedProductAndCustomer();
    const order = await prisma.order.create({
      data: {
        orderNumber: "ORD-0002",
        customerId: customer.id,
        status: "CONFIRMED",
        subtotalPaise: 99900,
        discountPaise: 0,
        totalPaise: 99900,
        paymentMethod: "UPI",
        shippingState: "KA",
        placedAt: new Date("2026-01-02T00:00:00.000Z"),
      },
    });

    await prisma.orderItem.create({
      data: {
        orderId: order.id,
        productId: product.id,
        quantity: 1,
        unitPricePaise: 99900,
        lineTotalPaise: 99900,
      },
    });

    await expect(
      prisma.orderItem.create({
        data: {
          orderId: order.id,
          productId: product.id,
          quantity: 1,
          unitPricePaise: 99900,
          lineTotalPaise: 99900,
        },
      }),
    ).rejects.toThrow();
  });

  it("rejects deleting a product that has order items (onDelete: Restrict)", async () => {
    const prisma = getPrisma();
    const { product, customer } = await seedProductAndCustomer();
    const order = await prisma.order.create({
      data: {
        orderNumber: "ORD-0003",
        customerId: customer.id,
        status: "CONFIRMED",
        subtotalPaise: 99900,
        discountPaise: 0,
        totalPaise: 99900,
        paymentMethod: "UPI",
        shippingState: "KA",
        placedAt: new Date("2026-01-02T00:00:00.000Z"),
      },
    });

    await prisma.orderItem.create({
      data: {
        orderId: order.id,
        productId: product.id,
        quantity: 1,
        unitPricePaise: 99900,
        lineTotalPaise: 99900,
      },
    });

    await expect(
      prisma.product.delete({ where: { id: product.id } }),
    ).rejects.toThrow();
  });
});
