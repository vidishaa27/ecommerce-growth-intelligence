import { Prisma, type PrismaClient } from "../../generated/prisma/client.js";
import { REVENUE_EXCLUDED_STATUSES } from "../../lib/constants.js";
import { AppError } from "../../lib/errors.js";
import {
  MAX_RANGE_MS,
  addIstDays,
  formatIstDate,
  isDateOnlyString,
  istDateStart,
  nextIstDayStart,
  type DataSourceFilter,
  type Granularity,
  type RawAnalyticsQuery,
  type RawInventoryQuery,
  type ResolvedAnalyticsParams,
  type ResolvedInventoryParams,
} from "./schemas.js";

export type DataSourceName = "synthetic" | "real";

export interface AnalyticsMeta {
  asOf: string;
  dataSources: DataSourceName[];
  snapshotAt?: string;
}

export interface UnavailableKpi {
  available: false;
  reason: string;
}

export interface KpiComparison {
  value: number | null;
  previousValue: number | null;
  deltaPct: number | null;
  deltaPoints?: number | null;
}

export interface TimeSeriesBucket {
  bucketStart: string;
  bucketEnd: string;
  partial: boolean;
}

export const GRANULARITY_TRUNC_SQL: Record<Granularity, Prisma.Sql> = {
  day: Prisma.sql`'day'`,
  week: Prisma.sql`'week'`,
  month: Prisma.sql`'month'`,
};

export const GRANULARITY_STEP_SQL: Record<Granularity, Prisma.Sql> = {
  day: Prisma.sql`INTERVAL '1 day'`,
  week: Prisma.sql`INTERVAL '1 week'`,
  month: Prisma.sql`INTERVAL '1 month'`,
};

export const UNAVAILABLE_REASONS = {
  conversionRate:
    "Requires storefront session and checkout funnel events (planned for MVP 4).",
  cartAbandonmentRate:
    "Requires cart creation and checkout abandonment events (planned for MVP 4).",
  returnRate:
    "Requires item-level return workflow and RMA data (planned for MVP 4).",
  filteredByCategoryOrProduct:
    "Not available when filtered by categoryId or productId.",
} as const;

export function toNumber(value: bigint | number | string | null | undefined): number {
  if (value === null || value === undefined) {
    return 0;
  }
  return typeof value === "bigint" ? Number(value) : Number(value);
}

export function toNullableNumber(
  value: bigint | number | string | null | undefined,
): number | null {
  if (value === null || value === undefined) {
    return null;
  }
  return typeof value === "bigint" ? Number(value) : Number(value);
}

export function computeDeltaPct(
  value: number | null,
  previousValue: number | null,
): number | null {
  if (value === null || previousValue === null || previousValue === 0) {
    return null;
  }
  return Number((((value - previousValue) / previousValue) * 100).toFixed(2));
}

export function computeDeltaPoints(
  value: number | null,
  previousValue: number | null,
): number | null {
  if (value === null || previousValue === null) {
    return null;
  }
  return Number((value - previousValue).toFixed(2));
}

export function buildOrderDataSourceSql(
  dataSource: DataSourceFilter,
  alias = "o",
): Prisma.Sql {
  if (dataSource === "synthetic") {
    return Prisma.sql`AND ${Prisma.raw(alias)}.is_synthetic = true`;
  }
  if (dataSource === "real") {
    return Prisma.sql`AND ${Prisma.raw(alias)}.is_synthetic = false`;
  }
  return Prisma.empty;
}

export function buildCustomerDataSourceSql(
  dataSource: DataSourceFilter,
  alias = "c",
): Prisma.Sql {
  if (dataSource === "synthetic") {
    return Prisma.sql`AND ${Prisma.raw(alias)}.is_synthetic = true`;
  }
  if (dataSource === "real") {
    return Prisma.sql`AND ${Prisma.raw(alias)}.is_synthetic = false`;
  }
  return Prisma.empty;
}

export function buildItemFilterSql(
  categoryId: string | null,
  productId: string | null,
  alias = "ai",
): Prisma.Sql {
  const parts: Prisma.Sql[] = [];
  if (categoryId) {
    parts.push(Prisma.sql`AND ${Prisma.raw(alias)}.category_id = ${categoryId}::uuid`);
  }
  if (productId) {
    parts.push(Prisma.sql`AND ${Prisma.raw(alias)}.product_id = ${productId}::uuid`);
  }
  return parts.length > 0 ? Prisma.join(parts, " ") : Prisma.empty;
}

export function buildExcludedStatusesSql(alias = "o"): Prisma.Sql {
  return Prisma.sql`${Prisma.raw(alias)}.status::text NOT IN (${Prisma.join(
    REVENUE_EXCLUDED_STATUSES.map((s) => Prisma.sql`${s}`),
  )})`;
}

/**
 * Shared pro-rata discount allocation CTE across all lines of each non-cancelled order
 * in [windowFrom, windowToExclusive). Always allocate across every line of an order
 * first, then apply categoryId/productId filters in the outer query.
 */
export function buildAllocatedItemsCte(
  windowFrom: Date,
  windowToExclusive: Date,
  dataSource: DataSourceFilter,
): Prisma.Sql {
  const excludedSql = buildExcludedStatusesSql("o");
  const dsSql = buildOrderDataSourceSql(dataSource, "o");

  return Prisma.sql`
    WITH ranked_items AS (
      SELECT
        oi.id,
        oi.order_id,
        oi.product_id,
        oi.quantity,
        p.category_id,
        o.total_paise,
        o.placed_at,
        o.is_synthetic,
        CASE
          WHEN o.subtotal_paise = 0 THEN 0::bigint
          ELSE COALESCE(
            FLOOR((oi.line_total_paise::numeric * o.total_paise) / o.subtotal_paise),
            0
          )::bigint
        END AS base_rev,
        ROW_NUMBER() OVER (
          PARTITION BY oi.order_id
          ORDER BY oi.line_total_paise DESC, oi.id ASC
        ) AS rn
      FROM order_items oi
      JOIN orders o ON o.id = oi.order_id
      JOIN products p ON p.id = oi.product_id
      WHERE ${excludedSql}
        AND o.placed_at >= ${windowFrom}
        AND o.placed_at < ${windowToExclusive}
        ${dsSql}
    ),
    order_remainders AS (
      SELECT
        order_id,
        (MAX(total_paise) - SUM(base_rev))::bigint AS rem
      FROM ranked_items
      GROUP BY order_id
    ),
    allocated_items AS (
      SELECT
        ri.order_id,
        ri.product_id,
        ri.category_id,
        ri.quantity,
        ri.placed_at,
        ri.is_synthetic,
        (ri.base_rev + CASE WHEN ri.rn = 1 THEN r.rem ELSE 0 END)::bigint AS net_paise
      FROM ranked_items ri
      JOIN order_remainders r ON r.order_id = ri.order_id
    )
  `;
}

export async function resolveAnalyticsParams(
  prisma: PrismaClient,
  parsed: RawAnalyticsQuery,
  rawQuery: Record<string, unknown>,
): Promise<ResolvedAnalyticsParams> {
  const todayIst = formatIstDate(new Date());
  const todayEndExclusive = nextIstDayStart(todayIst);

  let asOf: string;
  if (parsed.asOf) {
    asOf = formatIstDate(parsed.asOf);
    if (asOf > todayIst) {
      throw new AppError(400, "VALIDATION_ERROR", "asOf cannot be in the future");
    }
  } else {
    const dsSql = buildOrderDataSourceSql(parsed.dataSource, "o");
    const excludedSql = buildExcludedStatusesSql("o");
    const rows = await prisma.$queryRaw<Array<{ max_placed_at: Date | null }>>`
      SELECT MAX(o.placed_at) AS max_placed_at
      FROM orders o
      WHERE ${excludedSql}
        ${dsSql}
    `;
    const maxPlacedAt = rows[0]?.max_placed_at;
    asOf = maxPlacedAt ? formatIstDate(maxPlacedAt) : todayIst;
  }

  let toExclusive: Date;
  let defaultFromAnchorIst: string;
  if (parsed.to) {
    if (isDateOnlyString(rawQuery["to"])) {
      const toIst = formatIstDate(parsed.to);
      toExclusive = nextIstDayStart(toIst);
      defaultFromAnchorIst = toIst;
    } else {
      toExclusive = parsed.to;
      defaultFromAnchorIst = formatIstDate(parsed.to);
    }
  } else {
    toExclusive = nextIstDayStart(asOf);
    defaultFromAnchorIst = asOf;
  }

  if (toExclusive.getTime() > todayEndExclusive.getTime()) {
    throw new AppError(400, "VALIDATION_ERROR", "to cannot be in the future");
  }

  const from =
    parsed.from ?? istDateStart(addIstDays(defaultFromAnchorIst, -89));

  if (from.getTime() >= toExclusive.getTime()) {
    throw new AppError(
      400,
      "VALIDATION_ERROR",
      "from must be strictly before to",
    );
  }

  const rangeMs = toExclusive.getTime() - from.getTime();
  if (rangeMs > MAX_RANGE_MS) {
    throw new AppError(
      400,
      "VALIDATION_ERROR",
      "Date range cannot exceed 5 years",
    );
  }

  const prevToExclusive = new Date(from.getTime());
  const prevFrom = new Date(from.getTime() - rangeMs);

  return {
    from,
    toExclusive,
    prevFrom,
    prevToExclusive,
    granularity: parsed.granularity,
    categoryId: parsed.categoryId ?? null,
    productId: parsed.productId ?? null,
    dataSource: parsed.dataSource,
    asOf,
  };
}

export async function resolveInventoryParams(
  prisma: PrismaClient,
  parsed: RawInventoryQuery,
  rawQuery: Record<string, unknown>,
): Promise<ResolvedInventoryParams> {
  const base = await resolveAnalyticsParams(prisma, parsed, rawQuery);
  return {
    ...base,
    threshold: parsed.threshold,
    page: parsed.page,
    pageSize: parsed.pageSize,
  };
}

export function collectDataSources(
  flags: Array<boolean | null | undefined>,
): DataSourceName[] {
  let hasSynthetic = false;
  let hasReal = false;
  for (const flag of flags) {
    if (flag === true) hasSynthetic = true;
    if (flag === false) hasReal = true;
  }
  const result: DataSourceName[] = [];
  if (hasSynthetic) result.push("synthetic");
  if (hasReal) result.push("real");
  return result;
}
