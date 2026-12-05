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

describe("categories API", () => {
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

  it("rejects unauthenticated requests with 401", async () => {
    const app = createApp({ prisma });

    const getRes = await request(app).get("/api/categories");
    expect(getRes.status).toBe(401);

    const postRes = await request(app)
      .post("/api/categories")
      .send({ name: "Electronics" });
    expect(postRes.status).toBe(401);

    const putRes = await request(app)
      .put("/api/categories/00000000-0000-0000-0000-000000000000")
      .send({ name: "Electronics" });
    expect(putRes.status).toBe(401);
  });

  it("enforces RBAC across all roles for read and write", async () => {
    const app = createApp({ prisma });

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

    const createBySuper = await request(app)
      .post("/api/categories")
      .set("Authorization", `Bearer ${superAdminToken}`)
      .send({ name: "Audio Gear" });
    expect(createBySuper.status).toBe(201);
    const categoryId = createBySuper.body.data.id as string;

    const createByStore = await request(app)
      .post("/api/categories")
      .set("Authorization", `Bearer ${storeAdminToken}`)
      .send({ name: "Wearables" });
    expect(createByStore.status).toBe(201);

    for (const token of [analystToken, marketingToken, customerToken]) {
      const postRes = await request(app)
        .post("/api/categories")
        .set("Authorization", `Bearer ${token}`)
        .send({ name: "Forbidden Cat" });
      expect(postRes.status).toBe(403);

      const putRes = await request(app)
        .put(`/api/categories/${categoryId}`)
        .set("Authorization", `Bearer ${token}`)
        .send({ name: "Forbidden Update" });
      expect(putRes.status).toBe(403);
    }

    const updateByStore = await request(app)
      .put(`/api/categories/${categoryId}`)
      .set("Authorization", `Bearer ${storeAdminToken}`)
      .send({ name: "Audio & Sound" });
    expect(updateByStore.status).toBe(200);

    for (const token of [
      superAdminToken,
      storeAdminToken,
      analystToken,
      marketingToken,
      customerToken,
    ]) {
      const listRes = await request(app)
        .get("/api/categories")
        .set("Authorization", `Bearer ${token}`);
      expect(listRes.status).toBe(200);
      expect(listRes.body.data).toHaveLength(2);
    }
  });

  it("generates slug on create and keeps old slug on rename unless provided", async () => {
    const app = createApp({ prisma });
    const adminToken = await createUserAndToken(
      prisma,
      "admin@example.com",
      Role.SUPER_ADMIN,
    );

    const created = await request(app)
      .post("/api/categories")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ name: "Home & Kitchen" });

    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject({
      name: "Home & Kitchen",
      slug: "home-kitchen",
    });

    const id = created.body.data.id as string;

    const renamed = await request(app)
      .put(`/api/categories/${id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ name: "Kitchen Appliances" });

    expect(renamed.status).toBe(200);
    expect(renamed.body.data).toMatchObject({
      id,
      name: "Kitchen Appliances",
      slug: "home-kitchen",
    });

    const reSlugged = await request(app)
      .put(`/api/categories/${id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ slug: "kitchen-appliances" });

    expect(reSlugged.status).toBe(200);
    expect(reSlugged.body.data.slug).toBe("kitchen-appliances");
  });

  it("returns 409 on duplicate category name or slug and 404 on unknown ID", async () => {
    const app = createApp({ prisma });
    const adminToken = await createUserAndToken(
      prisma,
      "admin@example.com",
      Role.SUPER_ADMIN,
    );

    await request(app)
      .post("/api/categories")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ name: "Books", slug: "books" })
      .expect(201);

    const dupName = await request(app)
      .post("/api/categories")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ name: "Books", slug: "books-other" });
    expect(dupName.status).toBe(409);

    const dupSlug = await request(app)
      .post("/api/categories")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ name: "E-Books", slug: "books" });
    expect(dupSlug.status).toBe(409);
    expect(dupSlug.body.error.message).toMatch(/slug/i);

    const notFound = await request(app)
      .put("/api/categories/00000000-0000-0000-0000-000000000000")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ name: "Missing" });
    expect(notFound.status).toBe(404);
  });

  it("rejects unknown keys, invalid UUIDs, empty PUT body, and bad slugs with 400", async () => {
    const app = createApp({ prisma });
    const adminToken = await createUserAndToken(
      prisma,
      "admin@example.com",
      Role.SUPER_ADMIN,
    );

    const created = await request(app)
      .post("/api/categories")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ name: "Fashion" })
      .expect(201);

    const unknownField = await request(app)
      .post("/api/categories")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ name: "Shoes", extraField: "nope" });
    expect(unknownField.status).toBe(400);

    const badSlug = await request(app)
      .post("/api/categories")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ name: "Shoes", slug: "Invalid Slug!" });
    expect(badSlug.status).toBe(400);

    const badUuid = await request(app)
      .put("/api/categories/not-a-uuid")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ name: "Updated" });
    expect(badUuid.status).toBe(400);

    const emptyPut = await request(app)
      .put(`/api/categories/${created.body.data.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({});
    expect(emptyPut.status).toBe(400);
  });
});
