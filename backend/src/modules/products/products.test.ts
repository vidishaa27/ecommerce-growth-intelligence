import request from "supertest";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { Role } from "../../generated/prisma/enums.js";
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
): Promise<string> {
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

  return signAccessToken(user);
}

describe("products API", () => {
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

  async function seedCategory(name = "Electronics", slug = "electronics") {
    return prisma.category.create({
      data: { name, slug },
    });
  }

  it("enforces role authorization and hides costPricePaise from CUSTOMER", async () => {
    const app = createApp({ prisma });
    const category = await seedCategory();

    const superAdminToken = await createUserAndToken(
      prisma,
      "super@example.com",
      Role.SUPER_ADMIN,
    );
    const storeAdminToken = await createUserAndToken(
      prisma,
      "store@example.com",
      Role.STORE_ADMIN,
    );
    const analystToken = await createUserAndToken(
      prisma,
      "analyst@example.com",
      Role.DATA_ANALYST,
    );
    const marketingToken = await createUserAndToken(
      prisma,
      "marketing@example.com",
      Role.MARKETING_MANAGER,
    );
    const customerToken = await createUserAndToken(
      prisma,
      "customer@example.com",
      Role.CUSTOMER,
    );

    const unauthRes = await request(app).get("/api/products");
    expect(unauthRes.status).toBe(401);

    const createRes = await request(app)
      .post("/api/products")
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({
        sku: "  sku-100  ",
        name: "Wireless Mouse",
        categoryId: category.id,
        pricePaise: 149900,
        costPricePaise: 80000,
        stockQuantity: 25,
        imageUrl: "https://cdn.example.com/mouse.png",
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.data).toMatchObject({
      sku: "SKU-100",
      name: "Wireless Mouse",
      category: { id: category.id, name: category.name },
      pricePaise: 149900,
      costPricePaise: 80000,
      stockQuantity: 25,
      isActive: true,
    });

    const productId = createRes.body.data.id as string;

    // Non-admin roles cannot create, update, or delete
    for (const token of [analystToken, marketingToken, customerToken]) {
      const postRes = await request(app)
        .post("/api/products")
        .set("Authorization", `Bearer ${token}`)
        .send({
          sku: "SKU-200",
          name: "Blocked",
          categoryId: category.id,
          pricePaise: 1000,
          costPricePaise: 500,
          stockQuantity: 10,
        });
      expect(postRes.status).toBe(403);

      const putRes = await request(app)
        .put(`/api/products/${productId}`)
        .set("Authorization", `Bearer ${token}`)
        .send({ name: "Blocked Update" });
      expect(putRes.status).toBe(403);

      const delRes = await request(app)
        .delete(`/api/products/${productId}`)
        .set("Authorization", `Bearer ${token}`);
      expect(delRes.status).toBe(403);
    }

    // Store admin can update
    const storePutRes = await request(app)
      .put(`/api/products/${productId}`)
      .set("Authorization", `Bearer ${storeAdminToken}`)
      .send({ pricePaise: 159900 });
    expect(storePutRes.status).toBe(200);
    expect(storePutRes.body.data.pricePaise).toBe(159900);

    // Staff roles see costPricePaise
    for (const token of [
      superAdminToken,
      storeAdminToken,
      analystToken,
      marketingToken,
    ]) {
      const listRes = await request(app)
        .get("/api/products")
        .set("Authorization", `Bearer ${token}`);
      expect(listRes.status).toBe(200);
      expect(listRes.body.data[0].costPricePaise).toBe(80000);
      expect(listRes.body.data[0].category).toEqual({
        id: category.id,
        name: category.name,
      });
    }

    // CUSTOMER omits costPricePaise in both list and detail
    const customerListRes = await request(app)
      .get("/api/products")
      .set("Authorization", `Bearer ${customerToken}`);
    expect(customerListRes.status).toBe(200);
    expect(customerListRes.body.data[0].costPricePaise).toBeUndefined();
    expect("costPricePaise" in customerListRes.body.data[0]).toBe(false);

    const customerDetailRes = await request(app)
      .get(`/api/products/${productId}`)
      .set("Authorization", `Bearer ${customerToken}`);
    expect(customerDetailRes.status).toBe(200);
    expect("costPricePaise" in customerDetailRes.body.data).toBe(false);

    // CUSTOMER gets 403 for includeInactive, lowStock, or stockStatus
    for (const query of [
      "includeInactive=true",
      "includeInactive=false",
      "lowStock=true",
      "stockStatus=out",
    ]) {
      const res = await request(app)
        .get(`/api/products?${query}`)
        .set("Authorization", `Bearer ${customerToken}`);
      expect(res.status).toBe(403);
    }

    const detailIncludeInactive = await request(app)
      .get(`/api/products/${productId}?includeInactive=true`)
      .set("Authorization", `Bearer ${customerToken}`);
    expect(detailIncludeInactive.status).toBe(403);
  });

  it("supports pagination bounds and stable pagination with duplicate names", async () => {
    const app = createApp({ prisma });
    const category = await seedCategory();
    const adminToken = await createUserAndToken(
      prisma,
      "admin@example.com",
      Role.SUPER_ADMIN,
    );

    // Create 5 products with the exact same name
    for (let i = 1; i <= 5; i++) {
      await prisma.product.create({
        data: {
          sku: `DUP-${i}`,
          name: "Identical Name",
          categoryId: category.id,
          pricePaise: 1000 * i,
          costPricePaise: 500 * i,
          stockQuantity: 10 + i,
        },
      });
    }

    const page1 = await request(app)
      .get("/api/products?page=1&pageSize=2&sortBy=name&sortOrder=asc")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(page1.status).toBe(200);
    expect(page1.body.meta).toEqual({ page: 1, pageSize: 2, total: 5 });
    expect(page1.body.data).toHaveLength(2);

    const page2 = await request(app)
      .get("/api/products?page=2&pageSize=2&sortBy=name&sortOrder=asc")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(page2.status).toBe(200);
    expect(page2.body.data).toHaveLength(2);

    const page3 = await request(app)
      .get("/api/products?page=3&pageSize=2&sortBy=name&sortOrder=asc")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(page3.status).toBe(200);
    expect(page3.body.data).toHaveLength(1);

    const allIds = [
      ...page1.body.data.map((p: { id: string }) => p.id),
      ...page2.body.data.map((p: { id: string }) => p.id),
      ...page3.body.data.map((p: { id: string }) => p.id),
    ];
    expect(new Set(allIds).size).toBe(5);

    // Pagination bounds
    const maxPageSizeRes = await request(app)
      .get("/api/products?pageSize=100")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(maxPageSizeRes.status).toBe(200);

    for (const invalidQuery of ["page=0", "pageSize=0", "pageSize=101"]) {
      const res = await request(app)
        .get(`/api/products?${invalidQuery}`)
        .set("Authorization", `Bearer ${adminToken}`);
      expect(res.status).toBe(400);
    }
  });

  it("enforces sorting whitelist and rejects invalid sortBy with 400", async () => {
    const app = createApp({ prisma });
    const category = await seedCategory();
    const adminToken = await createUserAndToken(
      prisma,
      "admin@example.com",
      Role.SUPER_ADMIN,
    );

    await prisma.product.createMany({
      data: [
        {
          sku: "SORT-1",
          name: "Beta",
          categoryId: category.id,
          pricePaise: 3000,
          costPricePaise: 1500,
          stockQuantity: 5,
        },
        {
          sku: "SORT-2",
          name: "Alpha",
          categoryId: category.id,
          pricePaise: 1000,
          costPricePaise: 500,
          stockQuantity: 20,
        },
      ],
    });

    for (const field of ["name", "pricePaise", "createdAt", "stockQuantity"]) {
      const res = await request(app)
        .get(`/api/products?sortBy=${field}&sortOrder=asc`)
        .set("Authorization", `Bearer ${adminToken}`);
      expect(res.status).toBe(200);
    }

    const priceAsc = await request(app)
      .get("/api/products?sortBy=pricePaise&sortOrder=asc")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(priceAsc.body.data[0].sku).toBe("SORT-2");

    const badSort = await request(app)
      .get("/api/products?sortBy=costPricePaise")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(badSort.status).toBe(400);
  });

  it("supports search, categoryId, lowStock=true/false, and stockStatus=out", async () => {
    const app = createApp({ prisma });
    const cat1 = await seedCategory("Electronics", "electronics");
    const cat2 = await seedCategory("Books", "books");
    const adminToken = await createUserAndToken(
      prisma,
      "admin@example.com",
      Role.SUPER_ADMIN,
    );

    await prisma.product.createMany({
      data: [
        {
          sku: "ELEC-OUT",
          name: "USB-C Hub",
          categoryId: cat1.id,
          pricePaise: 250000,
          costPricePaise: 120000,
          stockQuantity: 0,
        },
        {
          sku: "ELEC-LOW",
          name: "Mechanical Keyboard",
          categoryId: cat1.id,
          pricePaise: 450000,
          costPricePaise: 250000,
          stockQuantity: 8,
        },
        {
          sku: "BOOK-HIGH",
          name: "Clean Architecture",
          categoryId: cat2.id,
          pricePaise: 90000,
          costPricePaise: 40000,
          stockQuantity: 50,
        },
      ],
    });

    // Case-insensitive search by name and SKU
    const searchName = await request(app)
      .get("/api/products?search=keyboard")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(searchName.status).toBe(200);
    expect(searchName.body.data).toHaveLength(1);
    expect(searchName.body.data[0].sku).toBe("ELEC-LOW");

    const searchSku = await request(app)
      .get("/api/products?search=elec-out")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(searchSku.status).toBe(200);
    expect(searchSku.body.data).toHaveLength(1);

    // Filter by categoryId
    const byCat = await request(app)
      .get(`/api/products?categoryId=${cat2.id}`)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(byCat.status).toBe(200);
    expect(byCat.body.data).toHaveLength(1);
    expect(byCat.body.data[0].sku).toBe("BOOK-HIGH");

    // lowStock=true includes out-of-stock (0) and <= 10
    const lowStockTrue = await request(app)
      .get("/api/products?lowStock=true")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(lowStockTrue.status).toBe(200);
    expect(lowStockTrue.body.data).toHaveLength(2);

    // lowStock=false does NOT filter
    const lowStockFalse = await request(app)
      .get("/api/products?lowStock=false")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(lowStockFalse.status).toBe(200);
    expect(lowStockFalse.body.data).toHaveLength(3);

    // stockStatus=out means exactly 0
    const stockOut = await request(app)
      .get("/api/products?stockStatus=out")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(stockOut.status).toBe(200);
    expect(stockOut.body.data).toHaveLength(1);
    expect(stockOut.body.data[0].sku).toBe("ELEC-OUT");

    // Both lowStock=true and stockStatus=out apply both -> only 0
    const both = await request(app)
      .get("/api/products?lowStock=true&stockStatus=out")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(both.status).toBe(200);
    expect(both.body.data).toHaveLength(1);
    expect(both.body.data[0].sku).toBe("ELEC-OUT");

    // Non-boolean lowStock value rejected with 400
    const badBool = await request(app)
      .get("/api/products?lowStock=yes")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(badBool.status).toBe(400);
  });

  it("soft deletes idempotently, hides from customers, and allows admin includeInactive & reactivation", async () => {
    const app = createApp({ prisma });
    const category = await seedCategory();
    const adminToken = await createUserAndToken(
      prisma,
      "admin@example.com",
      Role.SUPER_ADMIN,
    );
    const customerToken = await createUserAndToken(
      prisma,
      "customer@example.com",
      Role.CUSTOMER,
    );

    const product = await prisma.product.create({
      data: {
        sku: "DEL-1",
        name: "Soft Delete Item",
        categoryId: category.id,
        pricePaise: 50000,
        costPricePaise: 25000,
        stockQuantity: 10,
      },
    });

    const del1 = await request(app)
      .delete(`/api/products/${product.id}`)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(del1.status).toBe(204);

    // Idempotent second delete
    const del2 = await request(app)
      .delete(`/api/products/${product.id}`)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(del2.status).toBe(204);

    // Hidden from customer in list and detail (404)
    const custList = await request(app)
      .get("/api/products")
      .set("Authorization", `Bearer ${customerToken}`);
    expect(custList.status).toBe(200);
    expect(custList.body.data).toHaveLength(0);

    const custDetail = await request(app)
      .get(`/api/products/${product.id}`)
      .set("Authorization", `Bearer ${customerToken}`);
    expect(custDetail.status).toBe(404);

    // Hidden from admin by default, visible with includeInactive=true
    const adminDefault = await request(app)
      .get("/api/products")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(adminDefault.body.data).toHaveLength(0);

    const adminWithInactive = await request(app)
      .get("/api/products?includeInactive=true")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(adminWithInactive.status).toBe(200);
    expect(adminWithInactive.body.data).toHaveLength(1);
    expect(adminWithInactive.body.data[0].isActive).toBe(false);

    const adminDetailInactive = await request(app)
      .get(`/api/products/${product.id}?includeInactive=true`)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(adminDetailInactive.status).toBe(200);

    // Reactivate via PUT
    const reactivate = await request(app)
      .put(`/api/products/${product.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ isActive: true });
    expect(reactivate.status).toBe(200);
    expect(reactivate.body.data.isActive).toBe(true);

    const custDetailAfter = await request(app)
      .get(`/api/products/${product.id}`)
      .set("Authorization", `Bearer ${customerToken}`);
    expect(custDetailAfter.status).toBe(200);
  });

  it("handles SKU conflicts (409), unknown IDs (404), and strict validation errors (400)", async () => {
    const app = createApp({ prisma });
    const category = await seedCategory();
    const adminToken = await createUserAndToken(
      prisma,
      "admin@example.com",
      Role.SUPER_ADMIN,
    );

    const p1 = await request(app)
      .post("/api/products")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        sku: "SKU-UNIQUE",
        name: "First Product",
        categoryId: category.id,
        pricePaise: 10000,
        costPricePaise: 5000,
        stockQuantity: 10,
      })
      .expect(201);

    // Duplicate SKU after normalization
    const dupSku = await request(app)
      .post("/api/products")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        sku: " sku-unique ",
        name: "Second Product",
        categoryId: category.id,
        pricePaise: 10000,
        costPricePaise: 5000,
        stockQuantity: 10,
      });
    expect(dupSku.status).toBe(409);

    // Unknown IDs -> 404
    const missingId = "00000000-0000-0000-0000-000000000000";
    expect(
      (
        await request(app)
          .get(`/api/products/${missingId}`)
          .set("Authorization", `Bearer ${adminToken}`)
      ).status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .put(`/api/products/${missingId}`)
          .set("Authorization", `Bearer ${adminToken}`)
          .send({ name: "Nope" })
      ).status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .delete(`/api/products/${missingId}`)
          .set("Authorization", `Bearer ${adminToken}`)
      ).status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .post("/api/products")
          .set("Authorization", `Bearer ${adminToken}`)
          .send({
            sku: "SKU-NO-CAT",
            name: "No Cat",
            categoryId: missingId,
            pricePaise: 1000,
            costPricePaise: 500,
            stockQuantity: 5,
          })
      ).status,
    ).toBe(404);

    // Validation errors -> 400
    const invalidPayloads = [
      // Negative price
      {
        sku: "NEG-1",
        name: "Neg Price",
        categoryId: category.id,
        pricePaise: -1,
        costPricePaise: 100,
        stockQuantity: 1,
      },
      // Negative stock
      {
        sku: "NEG-2",
        name: "Neg Stock",
        categoryId: category.id,
        pricePaise: 100,
        costPricePaise: 50,
        stockQuantity: -5,
      },
      // Oversized int32 overflow
      {
        sku: "OVER-1",
        name: "Overflow Price",
        categoryId: category.id,
        pricePaise: 2147483648,
        costPricePaise: 50,
        stockQuantity: 5,
      },
      {
        sku: "OVER-2",
        name: "Overflow Stock",
        categoryId: category.id,
        pricePaise: 100,
        costPricePaise: 50,
        stockQuantity: 2147483648,
      },
      // javascript: imageUrl
      {
        sku: "XSS-1",
        name: "Bad URL",
        categoryId: category.id,
        pricePaise: 100,
        costPricePaise: 50,
        stockQuantity: 5,
        imageUrl: "javascript:alert(1)",
      },
      // Bad SKU regex
      {
        sku: "BAD SKU!",
        name: "Bad SKU",
        categoryId: category.id,
        pricePaise: 100,
        costPricePaise: 50,
        stockQuantity: 5,
      },
      // Unknown key
      {
        sku: "UNK-1",
        name: "Unknown Key",
        categoryId: category.id,
        pricePaise: 100,
        costPricePaise: 50,
        stockQuantity: 5,
        extra: true,
      },
    ];

    for (const payload of invalidPayloads) {
      const res = await request(app)
        .post("/api/products")
        .set("Authorization", `Bearer ${adminToken}`)
        .send(payload);
      expect(res.status).toBe(400);
    }

    // Empty PUT body -> 400
    const emptyPut = await request(app)
      .put(`/api/products/${p1.body.data.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({});
    expect(emptyPut.status).toBe(400);

    // Search > 100 chars -> 400
    const longSearch = await request(app)
      .get(`/api/products?search=${"a".repeat(101)}`)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(longSearch.status).toBe(400);

    // Unknown query param -> 400
    const unknownQuery = await request(app)
      .get("/api/products?unknownParam=1")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(unknownQuery.status).toBe(400);
  });
});
