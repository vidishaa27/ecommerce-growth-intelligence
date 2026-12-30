import { z } from "zod";
import { dateQuerySchema } from "../../lib/dates.js";

export const GRANULARITIES = ["day", "week", "month"] as const;
export type Granularity = (typeof GRANULARITIES)[number];

export const DATA_SOURCES = ["all", "synthetic", "real"] as const;
export type DataSourceFilter = (typeof DATA_SOURCES)[number];

const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const MAX_RANGE_MS = 5 * 366 * 24 * 60 * 60 * 1000;

export const analyticsQuerySchema = z
  .object({
    from: dateQuerySchema("start").optional(),
    to: dateQuerySchema("end").optional(),
    granularity: z.enum(GRANULARITIES).default("day"),
    categoryId: z.string().uuid().optional(),
    productId: z.string().uuid().optional(),
    dataSource: z.enum(DATA_SOURCES).default("all"),
    asOf: dateQuerySchema("start").optional(),
  })
  .strict();

export const inventoryQuerySchema = analyticsQuerySchema
  .extend({
    threshold: z.coerce.number().int().min(0).default(10),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();

export type RawAnalyticsQuery = z.infer<typeof analyticsQuerySchema>;
export type RawInventoryQuery = z.infer<typeof inventoryQuerySchema>;

export interface ResolvedAnalyticsParams {
  from: Date;
  toExclusive: Date;
  prevFrom: Date;
  prevToExclusive: Date;
  granularity: Granularity;
  categoryId: string | null;
  productId: string | null;
  dataSource: DataSourceFilter;
  asOf: string;
}

export interface ResolvedInventoryParams extends ResolvedAnalyticsParams {
  threshold: number;
  page: number;
  pageSize: number;
}

export function formatIstDate(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export function istDateStart(istDate: string): Date {
  return new Date(`${istDate}T00:00:00.000+05:30`);
}

export function nextIstDayStart(istDate: string): Date {
  const start = istDateStart(istDate);
  return new Date(start.getTime() + 24 * 60 * 60 * 1000);
}

export function addIstDays(istDate: string, days: number): string {
  const base = new Date(`${istDate}T00:00:00.000Z`);
  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString().slice(0, 10);
}

export function isDateOnlyString(value: unknown): value is string {
  return typeof value === "string" && DATE_ONLY_REGEX.test(value.trim());
}

export { MAX_RANGE_MS };
