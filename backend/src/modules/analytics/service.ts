import type { PrismaClient } from "../../generated/prisma/client.js";
import {
  ANALYTICS_CACHE_TTL_SECONDS,
  buildAnalyticsCacheKey,
  cached,
} from "../../lib/cache.js";
import {
  GRANULARITY_STEP_SQL,
  GRANULARITY_TRUNC_SQL,
  UNAVAILABLE_REASONS,
  buildAllocatedItemsCte,
  buildCustomerDataSourceSql,
  buildExcludedStatusesSql,
  buildItemFilterSql,
  buildOrderDataSourceSql,
  collectDataSources,
  computeDeltaPct,
  computeDeltaPoints,
  toNullableNumber,
  toNumber,
  type AnalyticsMeta,
  type KpiComparison,
  type TimeSeriesBucket,
  type UnavailableKpi,
} from "./query.js";
import type { ResolvedAnalyticsParams } from "./schemas.js";

export interface OverviewResponse {
  data: {
    revenue: KpiComparison;
    orders: KpiComparison;
    customers: KpiComparison | UnavailableKpi;
    aov: KpiComparison | UnavailableKpi;
    repeatPurchaseRate: KpiComparison | UnavailableKpi;
    periodRetention: KpiComparison | UnavailableKpi;
    conversionRate: UnavailableKpi;
    cartAbandonmentRate: UnavailableKpi;
  };
  meta: AnalyticsMeta;
}

export interface RevenueSeriesPoint extends TimeSeriesBucket {
  revenuePaise: number;
}

export interface CategoryRevenueRow {
  categoryId: string;
  categoryName: string;
  revenuePaise: number;
}

export interface ProductRevenueRow {
  productId: string;
  sku: string;
  name: string;
  categoryId: string;
  categoryName: string;
  units: number;
  revenuePaise: number;
}

export interface RevenueResponse {
  data: {
    series: RevenueSeriesPoint[];
    growth: {
      currentPaise: number;
      previousPaise: number;
      deltaPct: number | null;
    };
    byCategory: CategoryRevenueRow[];
    topProducts: ProductRevenueRow[];
  };
  meta: AnalyticsMeta;
}

async function queryOrderTotals(
  prisma: PrismaClient,
  windowFrom: Date,
  windowToExclusive: Date,
  params: ResolvedAnalyticsParams,
): Promise<{
  revenuePaise: number;
  orders: number;
  aovPaise: number | null;
  sources: boolean[];
}> {
  const hasItemFilter = params.categoryId !== null || params.productId !== null;

  if (!hasItemFilter) {
    const excludedSql = buildExcludedStatusesSql("o");
    const dsSql = buildOrderDataSourceSql(params.dataSource, "o");
    const rows = await prisma.$queryRaw<
      Array<{
        revenue_paise: bigint;
        orders: bigint;
        aov_paise: bigint | null;
      }>
    >`
      SELECT
        COALESCE(SUM(o.total_paise), 0)::bigint AS revenue_paise,
        COUNT(*)::bigint AS orders,
        CASE
          WHEN COUNT(*) = 0 THEN NULL
          ELSE ROUND(SUM(o.total_paise)::numeric / COUNT(*))::bigint
        END AS aov_paise
      FROM orders o
      WHERE ${excludedSql}
        AND o.placed_at >= ${windowFrom}
        AND o.placed_at < ${windowToExclusive}
        ${dsSql}
    `;
    const sourceRows = await prisma.$queryRaw<Array<{ is_synthetic: boolean }>>`
      SELECT DISTINCT o.is_synthetic
      FROM orders o
      WHERE ${excludedSql}
        AND o.placed_at >= ${windowFrom}
        AND o.placed_at < ${windowToExclusive}
        ${dsSql}
    `;
    const row = rows[0];
    return {
      revenuePaise: toNumber(row?.revenue_paise),
      orders: toNumber(row?.orders),
      aovPaise: toNullableNumber(row?.aov_paise),
      sources: sourceRows.map((r) => r.is_synthetic),
    };
  }

  const cte = buildAllocatedItemsCte(
    windowFrom,
    windowToExclusive,
    params.dataSource,
  );
  const itemFilterSql = buildItemFilterSql(
    params.categoryId,
    params.productId,
    "ai",
  );
  const rows = await prisma.$queryRaw<
    Array<{
      revenue_paise: bigint;
      orders: bigint;
    }>
  >`
    ${cte}
    SELECT
      COALESCE(SUM(ai.net_paise), 0)::bigint AS revenue_paise,
      COUNT(DISTINCT ai.order_id)::bigint AS orders
    FROM allocated_items ai
    WHERE 1 = 1
      ${itemFilterSql}
  `;
  const sourceRows = await prisma.$queryRaw<Array<{ is_synthetic: boolean }>>`
    ${cte}
    SELECT DISTINCT ai.is_synthetic
    FROM allocated_items ai
    WHERE 1 = 1
      ${itemFilterSql}
  `;
  const row = rows[0];
  return {
    revenuePaise: toNumber(row?.revenue_paise),
    orders: toNumber(row?.orders),
    aovPaise: null,
    sources: sourceRows.map((r) => r.is_synthetic),
  };
}

async function queryTotalCustomersAsOf(
  prisma: PrismaClient,
  asOfExclusive: Date,
  params: ResolvedAnalyticsParams,
): Promise<{ count: number; sources: boolean[] }> {
  const dsSql = buildCustomerDataSourceSql(params.dataSource, "c");
  const rows = await prisma.$queryRaw<Array<{ total: bigint }>>`
    SELECT COUNT(*)::bigint AS total
    FROM customers c
    WHERE c.signup_date < ${asOfExclusive}
      ${dsSql}
  `;
  const sourceRows = await prisma.$queryRaw<Array<{ is_synthetic: boolean }>>`
    SELECT DISTINCT c.is_synthetic
    FROM customers c
    WHERE c.signup_date < ${asOfExclusive}
      ${dsSql}
  `;
  return {
    count: toNumber(rows[0]?.total),
    sources: sourceRows.map((r) => r.is_synthetic),
  };
}

async function queryRepeatPurchaseRateAsOf(
  prisma: PrismaClient,
  asOfExclusive: Date,
  params: ResolvedAnalyticsParams,
): Promise<number | null> {
  const excludedSql = buildExcludedStatusesSql("o");
  const dsSql = buildOrderDataSourceSql(params.dataSource, "o");
  const rows = await prisma.$queryRaw<Array<{ rate: string | number | null }>>`
    WITH counts AS (
      SELECT o.customer_id, COUNT(*) AS order_count
      FROM orders o
      WHERE ${excludedSql}
        AND o.placed_at < ${asOfExclusive}
        ${dsSql}
      GROUP BY o.customer_id
    )
    SELECT CASE
      WHEN COUNT(*) = 0 THEN NULL
      ELSE ROUND(
        (COUNT(*) FILTER (WHERE order_count >= 2)::numeric / COUNT(*)) * 100,
        2
      )
    END AS rate
    FROM counts
  `;
  return toNullableNumber(rows[0]?.rate);
}

async function queryPeriodRetention(
  prisma: PrismaClient,
  prevFrom: Date,
  currFrom: Date,
  currToExclusive: Date,
  params: ResolvedAnalyticsParams,
): Promise<number | null> {
  const excludedSql = buildExcludedStatusesSql("o");
  const dsSql = buildOrderDataSourceSql(params.dataSource, "o");
  const rows = await prisma.$queryRaw<Array<{ rate: string | number | null }>>`
    WITH prev_customers AS (
      SELECT DISTINCT o.customer_id
      FROM orders o
      WHERE ${excludedSql}
        AND o.placed_at >= ${prevFrom}
        AND o.placed_at < ${currFrom}
        ${dsSql}
    ),
    curr_customers AS (
      SELECT DISTINCT o.customer_id
      FROM orders o
      WHERE ${excludedSql}
        AND o.placed_at >= ${currFrom}
        AND o.placed_at < ${currToExclusive}
        ${dsSql}
    )
    SELECT CASE
      WHEN (SELECT COUNT(*) FROM prev_customers) = 0 THEN NULL
      ELSE ROUND(
        ((SELECT COUNT(*) FROM prev_customers p JOIN curr_customers c ON c.customer_id = p.customer_id)::numeric
          / (SELECT COUNT(*) FROM prev_customers)) * 100,
        2
      )
    END AS rate
  `;
  return toNullableNumber(rows[0]?.rate);
}

export async function getOverviewAnalytics(
  prisma: PrismaClient,
  params: ResolvedAnalyticsParams,
): Promise<OverviewResponse> {
  const key = await buildAnalyticsCacheKey("overview", params);
  return cached(key, ANALYTICS_CACHE_TTL_SECONDS, async () => {
    const hasItemFilter =
      params.categoryId !== null || params.productId !== null;
    const rangeMs = params.toExclusive.getTime() - params.from.getTime();
    const prevPrevFrom = new Date(params.prevFrom.getTime() - rangeMs);

    const [currTotals, prevTotals] = await Promise.all([
      queryOrderTotals(prisma, params.from, params.toExclusive, params),
      queryOrderTotals(prisma, params.prevFrom, params.prevToExclusive, params),
    ]);

    const revenue: KpiComparison = {
      value: currTotals.revenuePaise,
      previousValue: prevTotals.revenuePaise,
      deltaPct: computeDeltaPct(currTotals.revenuePaise, prevTotals.revenuePaise),
    };

    const orders: KpiComparison = {
      value: currTotals.orders,
      previousValue: prevTotals.orders,
      deltaPct: computeDeltaPct(currTotals.orders, prevTotals.orders),
    };

    if (hasItemFilter) {
      const unavailable: UnavailableKpi = {
        available: false,
        reason: UNAVAILABLE_REASONS.filteredByCategoryOrProduct,
      };
      return {
        data: {
          revenue,
          orders,
          customers: unavailable,
          aov: unavailable,
          repeatPurchaseRate: unavailable,
          periodRetention: unavailable,
          conversionRate: {
            available: false,
            reason: UNAVAILABLE_REASONS.conversionRate,
          },
          cartAbandonmentRate: {
            available: false,
            reason: UNAVAILABLE_REASONS.cartAbandonmentRate,
          },
        },
        meta: {
          asOf: params.asOf,
          dataSources: collectDataSources(currTotals.sources),
        },
      };
    }

    const [
      currCustomers,
      prevCustomers,
      currRepeat,
      prevRepeat,
      currRetention,
      prevRetention,
    ] = await Promise.all([
      queryTotalCustomersAsOf(prisma, params.toExclusive, params),
      queryTotalCustomersAsOf(prisma, params.from, params),
      queryRepeatPurchaseRateAsOf(prisma, params.toExclusive, params),
      queryRepeatPurchaseRateAsOf(prisma, params.from, params),
      queryPeriodRetention(
        prisma,
        params.prevFrom,
        params.from,
        params.toExclusive,
        params,
      ),
      queryPeriodRetention(
        prisma,
        prevPrevFrom,
        params.prevFrom,
        params.prevToExclusive,
        params,
      ),
    ]);

    const allSources = [...currTotals.sources, ...currCustomers.sources];

    return {
      data: {
        revenue,
        orders,
        customers: {
          value: currCustomers.count,
          previousValue: prevCustomers.count,
          deltaPct: computeDeltaPct(currCustomers.count, prevCustomers.count),
        },
        aov: {
          value: currTotals.aovPaise,
          previousValue: prevTotals.aovPaise,
          deltaPct: computeDeltaPct(currTotals.aovPaise, prevTotals.aovPaise),
        },
        repeatPurchaseRate: {
          value: currRepeat,
          previousValue: prevRepeat,
          deltaPct: computeDeltaPct(currRepeat, prevRepeat),
          deltaPoints: computeDeltaPoints(currRepeat, prevRepeat),
        },
        periodRetention: {
          value: currRetention,
          previousValue: prevRetention,
          deltaPct: computeDeltaPct(currRetention, prevRetention),
          deltaPoints: computeDeltaPoints(currRetention, prevRetention),
        },
        conversionRate: {
          available: false,
          reason: UNAVAILABLE_REASONS.conversionRate,
        },
        cartAbandonmentRate: {
          available: false,
          reason: UNAVAILABLE_REASONS.cartAbandonmentRate,
        },
      },
      meta: {
        asOf: params.asOf,
        dataSources: collectDataSources(allSources),
      },
    };
  });
}

export async function getRevenueAnalytics(
  prisma: PrismaClient,
  params: ResolvedAnalyticsParams,
): Promise<RevenueResponse> {
  const key = await buildAnalyticsCacheKey("revenue", params);
  return cached(key, ANALYTICS_CACHE_TTL_SECONDS, async () => {
    const truncSql = GRANULARITY_TRUNC_SQL[params.granularity];
    const stepSql = GRANULARITY_STEP_SQL[params.granularity];
    const hasItemFilter =
      params.categoryId !== null || params.productId !== null;
    const itemFilterSql = buildItemFilterSql(
      params.categoryId,
      params.productId,
      "ai",
    );
    const cte = buildAllocatedItemsCte(
      params.from,
      params.toExclusive,
      params.dataSource,
    );

    const seriesPromise = hasItemFilter
      ? prisma.$queryRaw<
          Array<{
            bucket_start: Date;
            bucket_end: Date;
            revenue_paise: bigint;
          }>
        >`
          ${cte},
          bounds AS (
            SELECT
              date_trunc(${truncSql}, ${params.from} AT TIME ZONE 'Asia/Kolkata') AS start_ist,
              date_trunc(${truncSql}, (${params.toExclusive} - INTERVAL '1 microsecond') AT TIME ZONE 'Asia/Kolkata') AS end_ist
          ),
          buckets AS (
            SELECT
              (gs AT TIME ZONE 'Asia/Kolkata') AS bucket_start,
              ((gs + ${stepSql}) AT TIME ZONE 'Asia/Kolkata') AS bucket_end
            FROM bounds, generate_series(bounds.start_ist, bounds.end_ist, ${stepSql}) AS gs
          ),
          agg AS (
            SELECT
              (date_trunc(${truncSql}, ai.placed_at AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata') AS bucket_start,
              COALESCE(SUM(ai.net_paise), 0)::bigint AS revenue_paise
            FROM allocated_items ai
            WHERE 1 = 1
              ${itemFilterSql}
            GROUP BY 1
          )
          SELECT
            b.bucket_start,
            b.bucket_end,
            COALESCE(a.revenue_paise, 0)::bigint AS revenue_paise
          FROM buckets b
          LEFT JOIN agg a ON a.bucket_start = b.bucket_start
          ORDER BY b.bucket_start ASC
        `
      : prisma.$queryRaw<
          Array<{
            bucket_start: Date;
            bucket_end: Date;
            revenue_paise: bigint;
          }>
        >`
          WITH bounds AS (
            SELECT
              date_trunc(${truncSql}, ${params.from} AT TIME ZONE 'Asia/Kolkata') AS start_ist,
              date_trunc(${truncSql}, (${params.toExclusive} - INTERVAL '1 microsecond') AT TIME ZONE 'Asia/Kolkata') AS end_ist
          ),
          buckets AS (
            SELECT
              (gs AT TIME ZONE 'Asia/Kolkata') AS bucket_start,
              ((gs + ${stepSql}) AT TIME ZONE 'Asia/Kolkata') AS bucket_end
            FROM bounds, generate_series(bounds.start_ist, bounds.end_ist, ${stepSql}) AS gs
          ),
          agg AS (
            SELECT
              (date_trunc(${truncSql}, o.placed_at AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata') AS bucket_start,
              COALESCE(SUM(o.total_paise), 0)::bigint AS revenue_paise
            FROM orders o
            WHERE ${buildExcludedStatusesSql("o")}
              AND o.placed_at >= ${params.from}
              AND o.placed_at < ${params.toExclusive}
              ${buildOrderDataSourceSql(params.dataSource, "o")}
            GROUP BY 1
          )
          SELECT
            b.bucket_start,
            b.bucket_end,
            COALESCE(a.revenue_paise, 0)::bigint AS revenue_paise
          FROM buckets b
          LEFT JOIN agg a ON a.bucket_start = b.bucket_start
          ORDER BY b.bucket_start ASC
        `;

    const byCategoryPromise = prisma.$queryRaw<
      Array<{
        category_id: string;
        category_name: string;
        revenue_paise: bigint;
      }>
    >`
      ${cte}
      SELECT
        c.id AS category_id,
        c.name AS category_name,
        COALESCE(SUM(ai.net_paise), 0)::bigint AS revenue_paise
      FROM allocated_items ai
      JOIN categories c ON c.id = ai.category_id
      WHERE 1 = 1
        ${itemFilterSql}
      GROUP BY c.id, c.name
      ORDER BY revenue_paise DESC, c.id ASC
    `;

    const topProductsPromise = prisma.$queryRaw<
      Array<{
        product_id: string;
        sku: string;
        name: string;
        category_id: string;
        category_name: string;
        units: bigint;
        revenue_paise: bigint;
      }>
    >`
      ${cte}
      SELECT
        p.id AS product_id,
        p.sku,
        p.name,
        c.id AS category_id,
        c.name AS category_name,
        COALESCE(SUM(ai.quantity), 0)::bigint AS units,
        COALESCE(SUM(ai.net_paise), 0)::bigint AS revenue_paise
      FROM allocated_items ai
      JOIN products p ON p.id = ai.product_id
      JOIN categories c ON c.id = ai.category_id
      WHERE 1 = 1
        ${itemFilterSql}
      GROUP BY p.id, p.sku, p.name, c.id, c.name
      ORDER BY revenue_paise DESC, units DESC, p.id ASC
      LIMIT 10
    `;

    const [currTotals, prevTotals, seriesRows, categoryRows, productRows] =
      await Promise.all([
        queryOrderTotals(prisma, params.from, params.toExclusive, params),
        queryOrderTotals(prisma, params.prevFrom, params.prevToExclusive, params),
        seriesPromise,
        byCategoryPromise,
        topProductsPromise,
      ]);

    const series: RevenueSeriesPoint[] = seriesRows.map((row) => ({
      bucketStart: row.bucket_start.toISOString(),
      bucketEnd: row.bucket_end.toISOString(),
      partial:
        row.bucket_start.getTime() < params.from.getTime() ||
        row.bucket_end.getTime() > params.toExclusive.getTime(),
      revenuePaise: toNumber(row.revenue_paise),
    }));

    return {
      data: {
        series,
        growth: {
          currentPaise: currTotals.revenuePaise,
          previousPaise: prevTotals.revenuePaise,
          deltaPct: computeDeltaPct(
            currTotals.revenuePaise,
            prevTotals.revenuePaise,
          ),
        },
        byCategory: categoryRows.map((r) => ({
          categoryId: r.category_id,
          categoryName: r.category_name,
          revenuePaise: toNumber(r.revenue_paise),
        })),
        topProducts: productRows.map((r) => ({
          productId: r.product_id,
          sku: r.sku,
          name: r.name,
          categoryId: r.category_id,
          categoryName: r.category_name,
          units: toNumber(r.units),
          revenuePaise: toNumber(r.revenue_paise),
        })),
      },
      meta: {
        asOf: params.asOf,
        dataSources: collectDataSources(currTotals.sources),
      },
    };
  });
}
