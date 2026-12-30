import { Prisma, type PrismaClient } from "../../generated/prisma/client.js";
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
import type {
  ResolvedAnalyticsParams,
  ResolvedInventoryParams,
} from "./schemas.js";

const MAX_QUERY_CONCURRENCY = 4;

async function runBounded<T extends readonly (() => Promise<unknown>)[]>(
  tasks: T,
  limit = MAX_QUERY_CONCURRENCY,
): Promise<{ [K in keyof T]: Awaited<ReturnType<T[K]>> }> {
  const results = new Array<unknown>(tasks.length);
  let nextIndex = 0;

  async function worker(): Promise<void> {
    while (nextIndex < tasks.length) {
      const current = nextIndex++;
      results[current] = await tasks[current]();
    }
  }

  const workerCount = Math.min(limit, tasks.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results as { [K in keyof T]: Awaited<ReturnType<T[K]>> };
}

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

    if (hasItemFilter) {
      const [currTotals, prevTotals] = await Promise.all([
        queryOrderTotals(prisma, params.from, params.toExclusive, params),
        queryOrderTotals(prisma, params.prevFrom, params.prevToExclusive, params),
      ]);
      const unavailable: UnavailableKpi = {
        available: false,
        reason: UNAVAILABLE_REASONS.filteredByCategoryOrProduct,
      };
      return {
        data: {
          revenue: {
            value: currTotals.revenuePaise,
            previousValue: prevTotals.revenuePaise,
            deltaPct: computeDeltaPct(
              currTotals.revenuePaise,
              prevTotals.revenuePaise,
            ),
          },
          orders: {
            value: currTotals.orders,
            previousValue: prevTotals.orders,
            deltaPct: computeDeltaPct(currTotals.orders, prevTotals.orders),
          },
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
      currTotals,
      prevTotals,
      currCustomers,
      prevCustomers,
      currRepeat,
      prevRepeat,
      currRetention,
      prevRetention,
    ] = await runBounded([
      () => queryOrderTotals(prisma, params.from, params.toExclusive, params),
      () =>
        queryOrderTotals(
          prisma,
          params.prevFrom,
          params.prevToExclusive,
          params,
        ),
      () => queryTotalCustomersAsOf(prisma, params.toExclusive, params),
      () => queryTotalCustomersAsOf(prisma, params.from, params),
      () => queryRepeatPurchaseRateAsOf(prisma, params.toExclusive, params),
      () => queryRepeatPurchaseRateAsOf(prisma, params.from, params),
      () =>
        queryPeriodRetention(
          prisma,
          params.prevFrom,
          params.from,
          params.toExclusive,
          params,
        ),
      () =>
        queryPeriodRetention(
          prisma,
          prevPrevFrom,
          params.prevFrom,
          params.prevToExclusive,
          params,
        ),
    ] as const);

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

    const seriesPromise = () =>
      hasItemFilter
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
              date_trunc(${truncSql}, (${params.toExclusive}::timestamptz - INTERVAL '1 microsecond') AT TIME ZONE 'Asia/Kolkata') AS end_ist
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
              date_trunc(${truncSql}, (${params.toExclusive}::timestamptz - INTERVAL '1 microsecond') AT TIME ZONE 'Asia/Kolkata') AS end_ist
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

    const byCategoryPromise = () =>
      prisma.$queryRaw<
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

    const topProductsPromise = () =>
      prisma.$queryRaw<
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
      await runBounded([
        () => queryOrderTotals(prisma, params.from, params.toExclusive, params),
        () =>
          queryOrderTotals(
            prisma,
            params.prevFrom,
            params.prevToExclusive,
            params,
          ),
        () => seriesPromise(),
        () => byCategoryPromise(),
        () => topProductsPromise(),
      ] as const);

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

export interface SalesSeriesPoint extends TimeSeriesBucket {
  orders: number;
}

export interface CategorySalesRow {
  categoryId: string;
  categoryName: string;
  orders: number;
  units: number;
  revenuePaise: number;
}

export interface ShippingStateSalesRow {
  shippingState: string;
  orders: number;
  revenuePaise: number;
}

export interface PaymentMethodSalesRow {
  paymentMethod: string;
  orders: number;
  revenuePaise: number;
}

export interface SalesResponse {
  data: {
    series: SalesSeriesPoint[];
    topProducts: ProductRevenueRow[];
    byCategory: CategorySalesRow[];
    byShippingState: ShippingStateSalesRow[];
    byPaymentMethod: PaymentMethodSalesRow[];
  };
  meta: AnalyticsMeta;
}

export interface ProductPerformanceRow extends ProductRevenueRow {
  isActive: boolean;
}

export interface ProductFrequencyRow extends ProductPerformanceRow {
  orderCount: number;
}

export interface ProductsResponse {
  data: {
    topByUnits: ProductPerformanceRow[];
    topByRevenue: ProductPerformanceRow[];
    lowByUnits: ProductPerformanceRow[];
    lowByRevenue: ProductPerformanceRow[];
    mostFrequentlyPurchased: ProductFrequencyRow[];
    returnRate: UnavailableKpi;
  };
  meta: AnalyticsMeta;
}

export interface NewVsReturningPoint extends TimeSeriesBucket {
  newCustomers: number;
  returningCustomers: number;
}

export interface AcquisitionTrendPoint extends TimeSeriesBucket {
  newSignups: number;
}

export interface RepeatFrequencyBucket {
  bucket: "1" | "2" | "3" | "4" | "5+";
  customers: number;
}

export interface CustomersResponse {
  data: {
    newVsReturning: NewVsReturningPoint[] | UnavailableKpi;
    acquisitionTrend: AcquisitionTrendPoint[] | UnavailableKpi;
    repeatFrequencyDistribution: RepeatFrequencyBucket[] | UnavailableKpi;
  };
  meta: AnalyticsMeta;
}

export async function getSalesAnalytics(
  prisma: PrismaClient,
  params: ResolvedAnalyticsParams,
): Promise<SalesResponse> {
  const key = await buildAnalyticsCacheKey("sales", params);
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
    const excludedSql = buildExcludedStatusesSql("o");
    const dsSql = buildOrderDataSourceSql(params.dataSource, "o");

    const seriesPromise = () =>
      hasItemFilter
        ? prisma.$queryRaw<
          Array<{
            bucket_start: Date;
            bucket_end: Date;
            orders: bigint;
          }>
        >`
          ${cte},
          bounds AS (
            SELECT
              date_trunc(${truncSql}, ${params.from} AT TIME ZONE 'Asia/Kolkata') AS start_ist,
              date_trunc(${truncSql}, (${params.toExclusive}::timestamptz - INTERVAL '1 microsecond') AT TIME ZONE 'Asia/Kolkata') AS end_ist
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
              COUNT(DISTINCT ai.order_id)::bigint AS orders
            FROM allocated_items ai
            WHERE 1 = 1
              ${itemFilterSql}
            GROUP BY 1
          )
          SELECT
            b.bucket_start,
            b.bucket_end,
            COALESCE(a.orders, 0)::bigint AS orders
          FROM buckets b
          LEFT JOIN agg a ON a.bucket_start = b.bucket_start
          ORDER BY b.bucket_start ASC
        `
      : prisma.$queryRaw<
          Array<{
            bucket_start: Date;
            bucket_end: Date;
            orders: bigint;
          }>
        >`
          WITH bounds AS (
            SELECT
              date_trunc(${truncSql}, ${params.from} AT TIME ZONE 'Asia/Kolkata') AS start_ist,
              date_trunc(${truncSql}, (${params.toExclusive}::timestamptz - INTERVAL '1 microsecond') AT TIME ZONE 'Asia/Kolkata') AS end_ist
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
              COUNT(*)::bigint AS orders
            FROM orders o
            WHERE ${excludedSql}
              AND o.placed_at >= ${params.from}
              AND o.placed_at < ${params.toExclusive}
              ${dsSql}
            GROUP BY 1
          )
          SELECT
            b.bucket_start,
            b.bucket_end,
            COALESCE(a.orders, 0)::bigint AS orders
          FROM buckets b
          LEFT JOIN agg a ON a.bucket_start = b.bucket_start
          ORDER BY b.bucket_start ASC
        `;

    const topProductsPromise = () =>
      prisma.$queryRaw<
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
      ORDER BY units DESC, revenue_paise DESC, p.id ASC
      LIMIT 10
    `;

    const byCategoryPromise = () =>
      prisma.$queryRaw<
      Array<{
        category_id: string;
        category_name: string;
        orders: bigint;
        units: bigint;
        revenue_paise: bigint;
      }>
    >`
      ${cte}
      SELECT
        c.id AS category_id,
        c.name AS category_name,
        COUNT(DISTINCT ai.order_id)::bigint AS orders,
        COALESCE(SUM(ai.quantity), 0)::bigint AS units,
        COALESCE(SUM(ai.net_paise), 0)::bigint AS revenue_paise
      FROM allocated_items ai
      JOIN categories c ON c.id = ai.category_id
      WHERE 1 = 1
        ${itemFilterSql}
      GROUP BY c.id, c.name
      ORDER BY revenue_paise DESC, c.id ASC
    `;

    const byStatePromise = () =>
      hasItemFilter
        ? prisma.$queryRaw<
          Array<{
            shipping_state: string;
            orders: bigint;
            revenue_paise: bigint;
          }>
        >`
          ${cte}
          SELECT
            o.shipping_state,
            COUNT(DISTINCT ai.order_id)::bigint AS orders,
            COALESCE(SUM(ai.net_paise), 0)::bigint AS revenue_paise
          FROM allocated_items ai
          JOIN orders o ON o.id = ai.order_id
          WHERE 1 = 1
            ${itemFilterSql}
          GROUP BY o.shipping_state
          ORDER BY revenue_paise DESC, o.shipping_state ASC
        `
      : prisma.$queryRaw<
          Array<{
            shipping_state: string;
            orders: bigint;
            revenue_paise: bigint;
          }>
        >`
          SELECT
            o.shipping_state,
            COUNT(*)::bigint AS orders,
            COALESCE(SUM(o.total_paise), 0)::bigint AS revenue_paise
          FROM orders o
          WHERE ${excludedSql}
            AND o.placed_at >= ${params.from}
            AND o.placed_at < ${params.toExclusive}
            ${dsSql}
          GROUP BY o.shipping_state
          ORDER BY revenue_paise DESC, o.shipping_state ASC
        `;

    const byPaymentPromise = () =>
      hasItemFilter
        ? prisma.$queryRaw<
          Array<{
            payment_method: string;
            orders: bigint;
            revenue_paise: bigint;
          }>
        >`
          ${cte}
          SELECT
            o.payment_method::text AS payment_method,
            COUNT(DISTINCT ai.order_id)::bigint AS orders,
            COALESCE(SUM(ai.net_paise), 0)::bigint AS revenue_paise
          FROM allocated_items ai
          JOIN orders o ON o.id = ai.order_id
          WHERE 1 = 1
            ${itemFilterSql}
          GROUP BY o.payment_method
          ORDER BY revenue_paise DESC, o.payment_method ASC
        `
      : prisma.$queryRaw<
          Array<{
            payment_method: string;
            orders: bigint;
            revenue_paise: bigint;
          }>
        >`
          SELECT
            o.payment_method::text AS payment_method,
            COUNT(*)::bigint AS orders,
            COALESCE(SUM(o.total_paise), 0)::bigint AS revenue_paise
          FROM orders o
          WHERE ${excludedSql}
            AND o.placed_at >= ${params.from}
            AND o.placed_at < ${params.toExclusive}
            ${dsSql}
          GROUP BY o.payment_method
          ORDER BY revenue_paise DESC, o.payment_method ASC
        `;

    const [
      currTotals,
      seriesRows,
      topProductRows,
      categoryRows,
      stateRows,
      paymentRows,
    ] = await runBounded([
      () => queryOrderTotals(prisma, params.from, params.toExclusive, params),
      () => seriesPromise(),
      () => topProductsPromise(),
      () => byCategoryPromise(),
      () => byStatePromise(),
      () => byPaymentPromise(),
    ] as const);

    return {
      data: {
        series: seriesRows.map((row) => ({
          bucketStart: row.bucket_start.toISOString(),
          bucketEnd: row.bucket_end.toISOString(),
          partial:
            row.bucket_start.getTime() < params.from.getTime() ||
            row.bucket_end.getTime() > params.toExclusive.getTime(),
          orders: toNumber(row.orders),
        })),
        topProducts: topProductRows.map((r) => ({
          productId: r.product_id,
          sku: r.sku,
          name: r.name,
          categoryId: r.category_id,
          categoryName: r.category_name,
          units: toNumber(r.units),
          revenuePaise: toNumber(r.revenue_paise),
        })),
        byCategory: categoryRows.map((r) => ({
          categoryId: r.category_id,
          categoryName: r.category_name,
          orders: toNumber(r.orders),
          units: toNumber(r.units),
          revenuePaise: toNumber(r.revenue_paise),
        })),
        byShippingState: stateRows.map((r) => ({
          shippingState: r.shipping_state,
          orders: toNumber(r.orders),
          revenuePaise: toNumber(r.revenue_paise),
        })),
        byPaymentMethod: paymentRows.map((r) => ({
          paymentMethod: r.payment_method,
          orders: toNumber(r.orders),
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

export async function getProductsAnalytics(
  prisma: PrismaClient,
  params: ResolvedAnalyticsParams,
): Promise<ProductsResponse> {
  const key = await buildAnalyticsCacheKey("products", params);
  return cached(key, ANALYTICS_CACHE_TTL_SECONDS, async () => {
    const cte = buildAllocatedItemsCte(
      params.from,
      params.toExclusive,
      params.dataSource,
    );
    const itemFilterSql = buildItemFilterSql(
      params.categoryId,
      params.productId,
      "ai",
    );
    const productFilterSql = buildItemFilterSql(
      params.categoryId,
      params.productId,
      "p",
    );

    const productCatFilterSql = params.categoryId
      ? Prisma.sql`AND p.category_id = ${params.categoryId}::uuid`
      : Prisma.empty;
    const productIdFilterSql = params.productId
      ? Prisma.sql`AND p.id = ${params.productId}::uuid`
      : Prisma.empty;
    void productFilterSql;

    const topByUnitsPromise = () =>
      prisma.$queryRaw<
      Array<{
        product_id: string;
        sku: string;
        name: string;
        category_id: string;
        category_name: string;
        is_active: boolean;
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
        p.is_active,
        COALESCE(SUM(ai.quantity), 0)::bigint AS units,
        COALESCE(SUM(ai.net_paise), 0)::bigint AS revenue_paise
      FROM allocated_items ai
      JOIN products p ON p.id = ai.product_id
      JOIN categories c ON c.id = p.category_id
      WHERE 1 = 1
        ${itemFilterSql}
      GROUP BY p.id, p.sku, p.name, c.id, c.name, p.is_active
      ORDER BY units DESC, revenue_paise DESC, p.id ASC
      LIMIT 10
    `;

    const topByRevenuePromise = () =>
      prisma.$queryRaw<
      Array<{
        product_id: string;
        sku: string;
        name: string;
        category_id: string;
        category_name: string;
        is_active: boolean;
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
        p.is_active,
        COALESCE(SUM(ai.quantity), 0)::bigint AS units,
        COALESCE(SUM(ai.net_paise), 0)::bigint AS revenue_paise
      FROM allocated_items ai
      JOIN products p ON p.id = ai.product_id
      JOIN categories c ON c.id = p.category_id
      WHERE 1 = 1
        ${itemFilterSql}
      GROUP BY p.id, p.sku, p.name, c.id, c.name, p.is_active
      ORDER BY revenue_paise DESC, units DESC, p.id ASC
      LIMIT 10
    `;

    const lowByUnitsPromise = () =>
      prisma.$queryRaw<
      Array<{
        product_id: string;
        sku: string;
        name: string;
        category_id: string;
        category_name: string;
        is_active: boolean;
        units: bigint;
        revenue_paise: bigint;
      }>
    >`
      ${cte},
      product_sales AS (
        SELECT
          ai.product_id,
          COALESCE(SUM(ai.quantity), 0)::bigint AS units,
          COALESCE(SUM(ai.net_paise), 0)::bigint AS revenue_paise
        FROM allocated_items ai
        GROUP BY ai.product_id
      )
      SELECT
        p.id AS product_id,
        p.sku,
        p.name,
        c.id AS category_id,
        c.name AS category_name,
        p.is_active,
        COALESCE(ps.units, 0)::bigint AS units,
        COALESCE(ps.revenue_paise, 0)::bigint AS revenue_paise
      FROM products p
      JOIN categories c ON c.id = p.category_id
      LEFT JOIN product_sales ps ON ps.product_id = p.id
      WHERE p.is_active = true
        AND p.created_at < ${params.toExclusive}
        ${productCatFilterSql}
        ${productIdFilterSql}
      ORDER BY units ASC, revenue_paise ASC, p.id ASC
      LIMIT 10
    `;

    const lowByRevenuePromise = () =>
      prisma.$queryRaw<
      Array<{
        product_id: string;
        sku: string;
        name: string;
        category_id: string;
        category_name: string;
        is_active: boolean;
        units: bigint;
        revenue_paise: bigint;
      }>
    >`
      ${cte},
      product_sales AS (
        SELECT
          ai.product_id,
          COALESCE(SUM(ai.quantity), 0)::bigint AS units,
          COALESCE(SUM(ai.net_paise), 0)::bigint AS revenue_paise
        FROM allocated_items ai
        GROUP BY ai.product_id
      )
      SELECT
        p.id AS product_id,
        p.sku,
        p.name,
        c.id AS category_id,
        c.name AS category_name,
        p.is_active,
        COALESCE(ps.units, 0)::bigint AS units,
        COALESCE(ps.revenue_paise, 0)::bigint AS revenue_paise
      FROM products p
      JOIN categories c ON c.id = p.category_id
      LEFT JOIN product_sales ps ON ps.product_id = p.id
      WHERE p.is_active = true
        AND p.created_at < ${params.toExclusive}
        ${productCatFilterSql}
        ${productIdFilterSql}
      ORDER BY revenue_paise ASC, units ASC, p.id ASC
      LIMIT 10
    `;

    const frequentPromise = () =>
      prisma.$queryRaw<
      Array<{
        product_id: string;
        sku: string;
        name: string;
        category_id: string;
        category_name: string;
        is_active: boolean;
        order_count: bigint;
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
        p.is_active,
        COUNT(DISTINCT ai.order_id)::bigint AS order_count,
        COALESCE(SUM(ai.quantity), 0)::bigint AS units,
        COALESCE(SUM(ai.net_paise), 0)::bigint AS revenue_paise
      FROM allocated_items ai
      JOIN products p ON p.id = ai.product_id
      JOIN categories c ON c.id = p.category_id
      WHERE 1 = 1
        ${itemFilterSql}
      GROUP BY p.id, p.sku, p.name, c.id, c.name, p.is_active
      ORDER BY order_count DESC, units DESC, p.id ASC
      LIMIT 10
    `;

    const [
      currTotals,
      topUnitsRows,
      topRevRows,
      lowUnitsRows,
      lowRevRows,
      frequentRows,
    ] = await runBounded([
      () => queryOrderTotals(prisma, params.from, params.toExclusive, params),
      () => topByUnitsPromise(),
      () => topByRevenuePromise(),
      () => lowByUnitsPromise(),
      () => lowByRevenuePromise(),
      () => frequentPromise(),
    ] as const);

    const mapPerfRow = (r: {
      product_id: string;
      sku: string;
      name: string;
      category_id: string;
      category_name: string;
      is_active: boolean;
      units: bigint;
      revenue_paise: bigint;
    }): ProductPerformanceRow => ({
      productId: r.product_id,
      sku: r.sku,
      name: r.name,
      categoryId: r.category_id,
      categoryName: r.category_name,
      isActive: r.is_active,
      units: toNumber(r.units),
      revenuePaise: toNumber(r.revenue_paise),
    });

    return {
      data: {
        topByUnits: topUnitsRows.map(mapPerfRow),
        topByRevenue: topRevRows.map(mapPerfRow),
        lowByUnits: lowUnitsRows.map(mapPerfRow),
        lowByRevenue: lowRevRows.map(mapPerfRow),
        mostFrequentlyPurchased: frequentRows.map((r) => ({
          ...mapPerfRow(r),
          orderCount: toNumber(r.order_count),
        })),
        returnRate: {
          available: false,
          reason: UNAVAILABLE_REASONS.returnRate,
        },
      },
      meta: {
        asOf: params.asOf,
        dataSources: collectDataSources(currTotals.sources),
      },
    };
  });
}

export async function getCustomersAnalytics(
  prisma: PrismaClient,
  params: ResolvedAnalyticsParams,
): Promise<CustomersResponse> {
  const key = await buildAnalyticsCacheKey("customers", params);
  return cached(key, ANALYTICS_CACHE_TTL_SECONDS, async () => {
    const hasItemFilter =
      params.categoryId !== null || params.productId !== null;
    if (hasItemFilter) {
      const unavailable: UnavailableKpi = {
        available: false,
        reason: UNAVAILABLE_REASONS.filteredByCategoryOrProduct,
      };
      const currTotals = await queryOrderTotals(
        prisma,
        params.from,
        params.toExclusive,
        params,
      );
      return {
        data: {
          newVsReturning: unavailable,
          acquisitionTrend: unavailable,
          repeatFrequencyDistribution: unavailable,
        },
        meta: {
          asOf: params.asOf,
          dataSources: collectDataSources(currTotals.sources),
        },
      };
    }

    const truncSql = GRANULARITY_TRUNC_SQL[params.granularity];
    const stepSql = GRANULARITY_STEP_SQL[params.granularity];
    const excludedSql = buildExcludedStatusesSql("o");
    const orderDsSql = buildOrderDataSourceSql(params.dataSource, "o");
    const custDsSql = buildCustomerDataSourceSql(params.dataSource, "c");

    const newVsRetPromise = () =>
      prisma.$queryRaw<
      Array<{
        bucket_start: Date;
        bucket_end: Date;
        new_customers: bigint;
        returning_customers: bigint;
      }>
    >`
      WITH bounds AS (
        SELECT
          date_trunc(${truncSql}, ${params.from} AT TIME ZONE 'Asia/Kolkata') AS start_ist,
          date_trunc(${truncSql}, (${params.toExclusive}::timestamptz - INTERVAL '1 microsecond') AT TIME ZONE 'Asia/Kolkata') AS end_ist
      ),
      buckets AS (
        SELECT
          (gs AT TIME ZONE 'Asia/Kolkata') AS bucket_start,
          ((gs + ${stepSql}) AT TIME ZONE 'Asia/Kolkata') AS bucket_end
        FROM bounds, generate_series(bounds.start_ist, bounds.end_ist, ${stepSql}) AS gs
      ),
      first_orders AS (
        SELECT o.customer_id, MIN(o.placed_at) AS first_placed_at
        FROM orders o
        WHERE ${excludedSql}
          AND o.placed_at < ${params.toExclusive}
          ${orderDsSql}
        GROUP BY o.customer_id
      ),
      bucket_customers AS (
        SELECT DISTINCT
          (date_trunc(${truncSql}, o.placed_at AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata') AS bucket_start,
          o.customer_id,
          (date_trunc(${truncSql}, fo.first_placed_at AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata') AS first_bucket_start
        FROM orders o
        JOIN first_orders fo ON fo.customer_id = o.customer_id
        WHERE ${excludedSql}
          AND o.placed_at >= ${params.from}
          AND o.placed_at < ${params.toExclusive}
          ${orderDsSql}
      ),
      agg AS (
        SELECT
          bucket_start,
          COUNT(*) FILTER (WHERE first_bucket_start = bucket_start)::bigint AS new_customers,
          COUNT(*) FILTER (WHERE first_bucket_start < bucket_start)::bigint AS returning_customers
        FROM bucket_customers
        GROUP BY bucket_start
      )
      SELECT
        b.bucket_start,
        b.bucket_end,
        COALESCE(a.new_customers, 0)::bigint AS new_customers,
        COALESCE(a.returning_customers, 0)::bigint AS returning_customers
      FROM buckets b
      LEFT JOIN agg a ON a.bucket_start = b.bucket_start
      ORDER BY b.bucket_start ASC
    `;

    const acquisitionPromise = () =>
      prisma.$queryRaw<
      Array<{
        bucket_start: Date;
        bucket_end: Date;
        new_signups: bigint;
      }>
    >`
      WITH bounds AS (
        SELECT
          date_trunc(${truncSql}, ${params.from} AT TIME ZONE 'Asia/Kolkata') AS start_ist,
          date_trunc(${truncSql}, (${params.toExclusive}::timestamptz - INTERVAL '1 microsecond') AT TIME ZONE 'Asia/Kolkata') AS end_ist
      ),
      buckets AS (
        SELECT
          (gs AT TIME ZONE 'Asia/Kolkata') AS bucket_start,
          ((gs + ${stepSql}) AT TIME ZONE 'Asia/Kolkata') AS bucket_end
        FROM bounds, generate_series(bounds.start_ist, bounds.end_ist, ${stepSql}) AS gs
      ),
      agg AS (
        SELECT
          (date_trunc(${truncSql}, c.signup_date AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata') AS bucket_start,
          COUNT(*)::bigint AS new_signups
        FROM customers c
        WHERE c.signup_date >= ${params.from}
          AND c.signup_date < ${params.toExclusive}
          ${custDsSql}
        GROUP BY 1
      )
      SELECT
        b.bucket_start,
        b.bucket_end,
        COALESCE(a.new_signups, 0)::bigint AS new_signups
      FROM buckets b
      LEFT JOIN agg a ON a.bucket_start = b.bucket_start
      ORDER BY b.bucket_start ASC
    `;

    const freqPromise = () =>
      prisma.$queryRaw<
      Array<{
        bucket: string;
        customers: bigint;
      }>
    >`
      WITH counts AS (
        SELECT o.customer_id, COUNT(*) AS order_count
        FROM orders o
        WHERE ${excludedSql}
          AND o.placed_at < ${params.toExclusive}
          ${orderDsSql}
        GROUP BY o.customer_id
      )
      SELECT
        CASE WHEN order_count >= 5 THEN '5+' ELSE order_count::text END AS bucket,
        COUNT(*)::bigint AS customers
      FROM counts
      GROUP BY 1
    `;

    const [
      currTotals,
      currCustomers,
      newVsRetRows,
      acquisitionRows,
      freqRows,
    ] = await runBounded([
      () => queryOrderTotals(prisma, params.from, params.toExclusive, params),
      () => queryTotalCustomersAsOf(prisma, params.toExclusive, params),
      () => newVsRetPromise(),
      () => acquisitionPromise(),
      () => freqPromise(),
    ] as const);

    const freqMap = new Map<string, number>();
    for (const row of freqRows) {
      freqMap.set(row.bucket, toNumber(row.customers));
    }
    const buckets: Array<"1" | "2" | "3" | "4" | "5+"> = [
      "1",
      "2",
      "3",
      "4",
      "5+",
    ];

    return {
      data: {
        newVsReturning: newVsRetRows.map((row) => ({
          bucketStart: row.bucket_start.toISOString(),
          bucketEnd: row.bucket_end.toISOString(),
          partial:
            row.bucket_start.getTime() < params.from.getTime() ||
            row.bucket_end.getTime() > params.toExclusive.getTime(),
          newCustomers: toNumber(row.new_customers),
          returningCustomers: toNumber(row.returning_customers),
        })),
        acquisitionTrend: acquisitionRows.map((row) => ({
          bucketStart: row.bucket_start.toISOString(),
          bucketEnd: row.bucket_end.toISOString(),
          partial:
            row.bucket_start.getTime() < params.from.getTime() ||
            row.bucket_end.getTime() > params.toExclusive.getTime(),
          newSignups: toNumber(row.new_signups),
        })),
        repeatFrequencyDistribution: buckets.map((bucket) => ({
          bucket,
          customers: freqMap.get(bucket) ?? 0,
        })),
      },
      meta: {
        asOf: params.asOf,
        dataSources: collectDataSources([
          ...currTotals.sources,
          ...currCustomers.sources,
        ]),
      },
    };
  });
}

export interface InventoryItemRow {
  productId: string;
  sku: string;
  name: string;
  categoryId: string;
  categoryName: string;
  stockQuantity: number;
  costPricePaise: number;
  stockValueAtCostPaise: number;
}

export interface PaginatedInventoryList {
  items: InventoryItemRow[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface InventoryResponse {
  data: {
    summary: {
      totalProducts: number;
      totalUnits: number;
      totalValueAtCostPaise: number;
      lowStockCount: number;
      outOfStockCount: number;
      threshold: number;
    };
    lowStock: PaginatedInventoryList;
    outOfStock: PaginatedInventoryList;
    turnoverApproximation: {
      cogsPaise: number;
      currentInventoryValuePaise: number;
      rangeDays: number;
      annualizedTurnover: number | null;
      isApproximation: true;
      note: string;
    };
  };
  meta: AnalyticsMeta;
}

export async function getInventoryAnalytics(
  prisma: PrismaClient,
  params: ResolvedInventoryParams,
): Promise<InventoryResponse> {
  const key = await buildAnalyticsCacheKey("inventory", params);
  return cached(key, ANALYTICS_CACHE_TTL_SECONDS, async () => {
    const snapshotAt = new Date().toISOString();
    const catFilterSql = params.categoryId
      ? Prisma.sql`AND p.category_id = ${params.categoryId}::uuid`
      : Prisma.empty;
    const prodFilterSql = params.productId
      ? Prisma.sql`AND p.id = ${params.productId}::uuid`
      : Prisma.empty;
    const offset = (params.page - 1) * params.pageSize;

    const excludedSql = buildExcludedStatusesSql("o");
    const orderDsSql = buildOrderDataSourceSql(params.dataSource, "o");

    const summaryPromise = () =>
      prisma.$queryRaw<
      Array<{
        total_products: bigint;
        total_units: bigint;
        total_value_paise: bigint;
        low_stock_count: bigint;
        out_of_stock_count: bigint;
      }>
    >`
      SELECT
        COUNT(*)::bigint AS total_products,
        COALESCE(SUM(p.stock_quantity), 0)::bigint AS total_units,
        COALESCE(SUM(p.stock_quantity::bigint * p.cost_price_paise::bigint), 0)::bigint AS total_value_paise,
        COUNT(*) FILTER (WHERE p.stock_quantity > 0 AND p.stock_quantity <= ${params.threshold})::bigint AS low_stock_count,
        COUNT(*) FILTER (WHERE p.stock_quantity = 0)::bigint AS out_of_stock_count
      FROM products p
      WHERE p.is_active = true
        ${catFilterSql}
        ${prodFilterSql}
    `;

    const lowStockPromise = () =>
      prisma.$queryRaw<
      Array<{
        product_id: string;
        sku: string;
        name: string;
        category_id: string;
        category_name: string;
        stock_quantity: number;
        cost_price_paise: number;
        stock_value_paise: bigint;
      }>
    >`
      SELECT
        p.id AS product_id,
        p.sku,
        p.name,
        c.id AS category_id,
        c.name AS category_name,
        p.stock_quantity,
        p.cost_price_paise,
        (p.stock_quantity::bigint * p.cost_price_paise::bigint)::bigint AS stock_value_paise
      FROM products p
      JOIN categories c ON c.id = p.category_id
      WHERE p.is_active = true
        AND p.stock_quantity > 0
        AND p.stock_quantity <= ${params.threshold}
        ${catFilterSql}
        ${prodFilterSql}
      ORDER BY p.stock_quantity ASC, p.id ASC
      LIMIT ${params.pageSize}
      OFFSET ${offset}
    `;

    const outOfStockPromise = () =>
      prisma.$queryRaw<
      Array<{
        product_id: string;
        sku: string;
        name: string;
        category_id: string;
        category_name: string;
        stock_quantity: number;
        cost_price_paise: number;
        stock_value_paise: bigint;
      }>
    >`
      SELECT
        p.id AS product_id,
        p.sku,
        p.name,
        c.id AS category_id,
        c.name AS category_name,
        p.stock_quantity,
        p.cost_price_paise,
        (p.stock_quantity::bigint * p.cost_price_paise::bigint)::bigint AS stock_value_paise
      FROM products p
      JOIN categories c ON c.id = p.category_id
      WHERE p.is_active = true
        AND p.stock_quantity = 0
        ${catFilterSql}
        ${prodFilterSql}
      ORDER BY p.id ASC
      LIMIT ${params.pageSize}
      OFFSET ${offset}
    `;

    const cogsPromise = () => prisma.$queryRaw<Array<{ cogs_paise: bigint }>>`
      SELECT
        COALESCE(SUM(oi.quantity::bigint * p.cost_price_paise::bigint), 0)::bigint AS cogs_paise
      FROM order_items oi
      JOIN orders o ON o.id = oi.order_id
      JOIN products p ON p.id = oi.product_id
      WHERE ${excludedSql}
        AND o.placed_at >= ${params.from}
        AND o.placed_at < ${params.toExclusive}
        ${orderDsSql}
        ${catFilterSql}
        ${prodFilterSql}
    `;

    const cogsSourcesPromise = () =>
      prisma.$queryRaw<Array<{ is_synthetic: boolean }>>`
      SELECT DISTINCT o.is_synthetic
      FROM order_items oi
      JOIN orders o ON o.id = oi.order_id
      JOIN products p ON p.id = oi.product_id
      WHERE ${excludedSql}
        AND o.placed_at >= ${params.from}
        AND o.placed_at < ${params.toExclusive}
        ${orderDsSql}
        ${catFilterSql}
        ${prodFilterSql}
    `;

    const [summaryRows, lowStockRows, outOfStockRows, cogsRows, cogsSources] =
      await runBounded([
        () => summaryPromise(),
        () => lowStockPromise(),
        () => outOfStockPromise(),
        () => cogsPromise(),
        () => cogsSourcesPromise(),
      ] as const);

    const s = summaryRows[0];
    const totalProducts = toNumber(s?.total_products);
    const totalUnits = toNumber(s?.total_units);
    const totalValueAtCostPaise = toNumber(s?.total_value_paise);
    const lowStockCount = toNumber(s?.low_stock_count);
    const outOfStockCount = toNumber(s?.out_of_stock_count);
    const cogsPaise = toNumber(cogsRows[0]?.cogs_paise);

    const rangeDays =
      (params.toExclusive.getTime() - params.from.getTime()) / 86_400_000;
    const annualizedTurnover =
      totalValueAtCostPaise === 0
        ? null
        : Number(
            ((cogsPaise / totalValueAtCostPaise) * (365 / rangeDays)).toFixed(
              2,
            ),
          );

    const mapItem = (r: {
      product_id: string;
      sku: string;
      name: string;
      category_id: string;
      category_name: string;
      stock_quantity: number;
      cost_price_paise: number;
      stock_value_paise: bigint;
    }): InventoryItemRow => ({
      productId: r.product_id,
      sku: r.sku,
      name: r.name,
      categoryId: r.category_id,
      categoryName: r.category_name,
      stockQuantity: r.stock_quantity,
      costPricePaise: r.cost_price_paise,
      stockValueAtCostPaise: toNumber(r.stock_value_paise),
    });

    return {
      data: {
        summary: {
          totalProducts,
          totalUnits,
          totalValueAtCostPaise,
          lowStockCount,
          outOfStockCount,
          threshold: params.threshold,
        },
        lowStock: {
          items: lowStockRows.map(mapItem),
          total: lowStockCount,
          page: params.page,
          pageSize: params.pageSize,
          totalPages: Math.ceil(lowStockCount / params.pageSize),
        },
        outOfStock: {
          items: outOfStockRows.map(mapItem),
          total: outOfStockCount,
          page: params.page,
          pageSize: params.pageSize,
          totalPages: Math.ceil(outOfStockCount / params.pageSize),
        },
        turnoverApproximation: {
          cogsPaise,
          currentInventoryValuePaise: totalValueAtCostPaise,
          rangeDays,
          annualizedTurnover,
          isApproximation: true,
          note: "Approximation using current product costPricePaise and current stockQuantity snapshot rather than historical inventory ledger values.",
        },
      },
      meta: {
        asOf: params.asOf,
        dataSources: collectDataSources(cogsSources.map((r) => r.is_synthetic)),
        snapshotAt,
      },
    };
  });
}

