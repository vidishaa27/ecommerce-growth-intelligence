import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { fakerEN_IN as faker } from "@faker-js/faker";
import { PrismaPg } from "@prisma/adapter-pg";
import pg from "pg";
import { PrismaClient } from "../src/generated/prisma/client.js";
import { bumpAnalyticsCacheVersion, closeCache } from "../src/lib/cache.js";
import { seedCatalog } from "./seed/catalog.js";
import {
  createPrng,
  parseSeedConfig,
  SEED_RANDOM_VALUE,
  type SeedConfig,
} from "./seed/config.js";
import {
  allocateCustomerCodes,
  planCustomers,
  seedStaffAndDemoUsers,
  type CustomerArchetype,
} from "./seed/customers.js";
import {
  allocateOrderNumbers,
  clearSyntheticData,
  generateOrdersForCustomers,
  persistCustomersAndOrders,
} from "./seed/orders.js";
import {
  buildSeedSummary,
  printSeedSummary,
  validateSeededData,
  type SeedSummary,
} from "./seed/validate.js";

export interface SeedResult {
  config: SeedConfig;
  counts: {
    categories: number;
    products: number;
    staffUsers: number;
    demoCustomerUsers: number;
    customers: number;
    orders: number;
    orderItems: number;
    payments: number;
  };
  customersPerGroup: Record<CustomerArchetype, number>;
  summary: SeedSummary;
}

export async function runSeed(
  prismaClient: PrismaClient,
  config: SeedConfig,
  options: { silent?: boolean; writeGroupFile?: boolean } = {},
): Promise<SeedResult> {
  faker.seed(SEED_RANDOM_VALUE);
  const rng = createPrng(SEED_RANDOM_VALUE);

  if (!options.silent) {
    console.log(
      `Seeding database (customers=${config.customerCount}, endDate=${config.endDateStr}, months=${config.months})...`,
    );
  }

  const phaseTimings: Record<string, number> = {};
  const txResult = await prismaClient.$transaction(
    async (tx) => {
      let t0 = performance.now();
      await clearSyntheticData(tx);
      phaseTimings.clearSyntheticData = Math.round(performance.now() - t0);

      t0 = performance.now();
      const { categoryCount, products } = await seedCatalog(tx, rng);
      const { staffCount, demoUserIds } = await seedStaffAndDemoUsers(
        tx,
        config.staffPassword,
      );
      phaseTimings.catalogAndUsers = Math.round(performance.now() - t0);

      t0 = performance.now();
      const customerCodes = await allocateCustomerCodes(
        tx,
        config.customerCount,
      );
      const customers = planCustomers(config, demoUserIds, customerCodes, rng);
      const { orders, orderItems, payments } = generateOrdersForCustomers(
        config,
        customers,
        products,
        rng,
      );

      const orderNumbers = await allocateOrderNumbers(tx, orders.length);
      for (let i = 0; i < orders.length; i++) {
        orders[i].orderNumber = orderNumbers[i];
      }
      phaseTimings.planAndGenerate = Math.round(performance.now() - t0);

      t0 = performance.now();
      await persistCustomersAndOrders(
        tx,
        customers,
        orders,
        orderItems,
        payments,
      );
      phaseTimings.persistCustomersAndOrders = Math.round(
        performance.now() - t0,
      );

      t0 = performance.now();
      const customerGroupMap = new Map(
        customers.map((c) => [c.id, c.archetype]),
      );

      await validateSeededData(tx, config.endDate, customerGroupMap);
      const summary = await buildSeedSummary(tx, config.endDate);
      phaseTimings.validateAndSummary = Math.round(performance.now() - t0);

      return {
        categoryCount,
        productsCount: products.length,
        staffCount,
        demoUserIdsCount: demoUserIds.length,
        customers,
        ordersCount: orders.length,
        orderItemsCount: orderItems.length,
        paymentsCount: payments.length,
        summary,
      };
    },
    { maxWait: 30_000, timeout: config.txTimeoutMs },
  );

  if (!options.silent) {
    console.log("Seed phase timings (ms):", phaseTimings);
  }

  const customersPerGroup: Record<CustomerArchetype, number> = {
    CHAMPIONS: 0,
    LOYAL: 0,
    NEW_POTENTIAL: 0,
    OCCASIONAL: 0,
    AT_RISK: 0,
    HIBERNATING: 0,
    LOST: 0,
  };
  for (const c of txResult.customers) {
    customersPerGroup[c.archetype] += 1;
  }

  if (options.writeGroupFile !== false) {
    const outDir = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "seed",
      "out",
    );
    mkdirSync(outDir, { recursive: true });
    writeFileSync(
      path.join(outDir, "customer-groups.json"),
      JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          endDate: config.endDate.toISOString(),
          customerCount: txResult.customers.length,
          customersPerGroup,
          customers: txResult.customers.map((c) => ({
            customerId: c.id,
            customerCode: c.customerCode,
            group: c.archetype,
            hasOrders: c.hasOrders,
            preferredCategories: c.preferredCategories,
          })),
        },
        null,
        2,
      ),
      "utf8",
    );
  }

  if (!options.silent) {
    printSeedSummary(txResult.summary);
  }

  await bumpAnalyticsCacheVersion();

  return {
    config,
    counts: {
      categories: txResult.categoryCount,
      products: txResult.productsCount,
      staffUsers: txResult.staffCount,
      demoCustomerUsers: txResult.demoUserIdsCount,
      customers: txResult.customers.length,
      orders: txResult.ordersCount,
      orderItems: txResult.orderItemsCount,
      payments: txResult.paymentsCount,
    },
    customersPerGroup,
    summary: txResult.summary,
  };
}

const isCliEntry =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isCliEntry) {
  const config = parseSeedConfig(process.env);
  const pool = new pg.Pool({ connectionString: config.databaseUrl });
  const adapter = new PrismaPg(pool);
  const prisma = new PrismaClient({ adapter });

  runSeed(prisma, config)
    .then((result) => {
      console.log("Seed completed:", result.counts);
    })
    .catch((err) => {
      console.error("Seed failed:", err instanceof Error ? err.message : err);
      process.exitCode = 1;
    })
    .finally(async () => {
      await closeCache();
      await prisma.$disconnect();
      await pool.end();
    });
}
