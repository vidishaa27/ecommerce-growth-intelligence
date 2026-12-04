import type { PrismaClient } from "../generated/prisma/client.js";

export function assertSafeTestDatabase(
  testUrl: string | undefined,
  databaseUrl: string | undefined,
): string {
  if (!testUrl) {
    throw new Error("TEST_DATABASE_URL must be set before truncating tables");
  }

  const parsedTest = new URL(testUrl);
  const testDbName = parsedTest.pathname.replace(/^\//, "");
  if (!testDbName.endsWith("_test")) {
    throw new Error(
      `Refusing to truncate: TEST_DATABASE_URL database "${testDbName}" must end in "_test"`,
    );
  }

  if (databaseUrl) {
    const parsedDb = new URL(databaseUrl);
    if (
      testUrl === databaseUrl ||
      (parsedTest.host === parsedDb.host &&
        parsedTest.pathname === parsedDb.pathname)
    ) {
      throw new Error(
        "Refusing to truncate: TEST_DATABASE_URL must differ from DATABASE_URL",
      );
    }
  }

  return testUrl;
}

export async function truncateAllTables(prisma: PrismaClient): Promise<void> {
  assertSafeTestDatabase(
    process.env.TEST_DATABASE_URL,
    process.env.DATABASE_URL,
  );

  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE "payments", "order_items", "orders", "products", "categories", "customers", "users" RESTART IDENTITY CASCADE',
  );
}
