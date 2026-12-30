import "dotenv/config";
import { z } from "zod";
import type { Prisma, PrismaClient } from "../../src/generated/prisma/client.js";

export type DbClient = PrismaClient | Prisma.TransactionClient;

export const SEED_RANDOM_VALUE = 20261130;
export const SEED_BATCH_SIZE = 1000;
export const DAY_MS = 24 * 60 * 60 * 1000;
export const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

// Diwali dates (IST): 2024-11-01, 2025-10-20, 2026-11-08
export const DIWALI_DATES_MS: readonly number[] = [
  Date.UTC(2024, 10, 1) - IST_OFFSET_MS,
  Date.UTC(2025, 9, 20) - IST_OFFSET_MS,
  Date.UTC(2026, 10, 8) - IST_OFFSET_MS,
];

export function isDiwaliWindow(date: Date): boolean {
  const ts = date.getTime();
  return DIWALI_DATES_MS.some((d) => Math.abs(ts - d) <= 14 * DAY_MS);
}

const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function parseSeedEndDate(value: string): Date | null {
  const trimmed = value.trim();
  if (DATE_ONLY_REGEX.test(trimmed)) {
    const check = new Date(`${trimmed}T00:00:00.000Z`);
    if (
      Number.isNaN(check.getTime()) ||
      check.toISOString().slice(0, 10) !== trimmed
    ) {
      return null;
    }
    const parsed = new Date(`${trimmed}T23:59:59.999+05:30`);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

const seedEnvSchema = z.object({
  NODE_ENV: z.string().optional(),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  SEED_CUSTOMERS: z.coerce.number().int().min(10).max(100000).default(3000),
  SEED_END_DATE: z
    .string()
    .default("2026-11-30")
    .transform((val, ctx) => {
      const parsed = parseSeedEndDate(val);
      if (!parsed) {
        ctx.addIssue({
          code: "custom",
          message: "SEED_END_DATE must be YYYY-MM-DD or valid ISO timestamp",
        });
        return z.NEVER;
      }
      return parsed;
    }),
  SEED_MONTHS: z.coerce.number().int().min(1).max(60).default(24),
  SEED_STAFF_PASSWORD: z
    .string({ error: "SEED_STAFF_PASSWORD is required" })
    .min(10, "SEED_STAFF_PASSWORD must be at least 10 characters"),
  SEED_TX_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(10_000)
    .max(3_600_000)
    .default(120_000),
});

export interface SeedConfig {
  databaseUrl: string;
  customerCount: number;
  endDate: Date;
  endDateStr: string;
  startDate: Date;
  months: number;
  staffPassword: string;
  txTimeoutMs: number;
}

export function parseSeedConfig(
  source: NodeJS.ProcessEnv = process.env,
): SeedConfig {
  if (source.NODE_ENV === "production") {
    throw new Error("Refusing to run seed when NODE_ENV=production");
  }

  const parsed = seedEnvSchema.parse(source);
  const endDate = parsed.SEED_END_DATE;
  const startDate = new Date(endDate.getTime());
  startDate.setUTCMonth(startDate.getUTCMonth() - parsed.SEED_MONTHS);
  startDate.setUTCHours(0, 0, 0, 0);

  const endDateStr =
    source.SEED_END_DATE?.trim().match(DATE_ONLY_REGEX)?.[0] ??
    endDate.toISOString().slice(0, 10);

  return {
    databaseUrl: parsed.DATABASE_URL,
    customerCount: parsed.SEED_CUSTOMERS,
    endDate,
    endDateStr,
    startDate,
    months: parsed.SEED_MONTHS,
    staffPassword: parsed.SEED_STAFF_PASSWORD,
    txTimeoutMs: parsed.SEED_TX_TIMEOUT_MS,
  };
}

/**
 * Deterministic 32-bit PRNG (Mulberry32) so weighted picks and distributions
 * are independent of external library version changes.
 */
export function createPrng(seed: number = SEED_RANDOM_VALUE): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function pickWeighted<T>(
  rng: () => number,
  items: readonly { value: T; weight: number }[],
): T {
  let total = 0;
  for (const item of items) {
    total += item.weight;
  }
  let roll = rng() * total;
  for (const item of items) {
    roll -= item.weight;
    if (roll <= 0) {
      return item.value;
    }
  }
  return items[items.length - 1].value;
}

export function randInt(rng: () => number, min: number, max: number): number {
  return Math.floor(rng() * (max - min + 1)) + min;
}
