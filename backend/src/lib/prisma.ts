import { PrismaPg } from "@prisma/adapter-pg";
import pg from "pg";
import { getEnv, parsePoolEnv } from "../config/env.js";
import { PrismaClient } from "../generated/prisma/client.js";

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient;
  pool?: pg.Pool;
};

export function getPrisma(connectionString?: string): PrismaClient {
  if (!globalForPrisma.prisma) {
    const url = connectionString ?? getEnv().DATABASE_URL;
    const poolConfig = parsePoolEnv();
    const pool = new pg.Pool({
      connectionString: url,
      max: poolConfig.DB_POOL_MAX,
      connectionTimeoutMillis: poolConfig.DB_POOL_CONNECTION_TIMEOUT_MS,
    });
    const adapter = new PrismaPg(pool);
    globalForPrisma.pool = pool;
    globalForPrisma.prisma = new PrismaClient({ adapter });
  }
  return globalForPrisma.prisma;
}

export async function disconnectPrisma(): Promise<void> {
  if (globalForPrisma.prisma) {
    await globalForPrisma.prisma.$disconnect();
    globalForPrisma.prisma = undefined;
  }
  if (globalForPrisma.pool) {
    await globalForPrisma.pool.end();
    globalForPrisma.pool = undefined;
  }
}
