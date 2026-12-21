import { BEHAVIOUR_SPECS, type CustomerArchetype } from "./behaviour.js";
import { DAY_MS, type DbClient } from "./config.js";

export interface MonthlyRevenueRow {
  month: string;
  orders: number;
  revenuePaise: bigint;
}

export interface RecencyBucketRow {
  bucket: string;
  customers: number;
}

export interface SeedSummary {
  counts: {
    categories: number;
    products: number;
    lowStockProducts: number;
    outOfStockProducts: number;
    users: number;
    customers: number;
    zeroOrderCustomers: number;
    orders: number;
    orderItems: number;
    payments: number;
  };
  monthlyRevenue: MonthlyRevenueRow[];
  recencyDistribution: RecencyBucketRow[];
}

export async function validateSeededData(
  db: DbClient,
  endDate: Date,
  customerGroupMap?: ReadonlyMap<string, CustomerArchetype>,
): Promise<void> {
  const [negStock] = await db.$queryRaw<{ cnt: number }[]>`
    SELECT COUNT(*)::int AS cnt
    FROM products
    WHERE stock_quantity < 0
  `;
  if ((negStock?.cnt ?? 0) > 0) {
    throw new Error(
      `Validation failed: ${negStock.cnt} product(s) have negative stock`,
    );
  }

  const [emptyOrders] = await db.$queryRaw<{ cnt: number }[]>`
    SELECT COUNT(*)::int AS cnt
    FROM orders o
    LEFT JOIN order_items oi ON oi.order_id = o.id
    WHERE o.is_synthetic = true
      AND oi.id IS NULL
  `;
  if ((emptyOrders?.cnt ?? 0) > 0) {
    throw new Error(
      `Validation failed: ${emptyOrders.cnt} synthetic order(s) have no items`,
    );
  }

  const [totalMismatch] = await db.$queryRaw<{ cnt: number }[]>`
    SELECT COUNT(*)::int AS cnt
    FROM orders o
    JOIN (
      SELECT order_id, COALESCE(SUM(line_total_paise), 0)::bigint AS items_sum
      FROM order_items
      GROUP BY order_id
    ) oi ON oi.order_id = o.id
    WHERE o.is_synthetic = true
      AND o.total_paise <> (oi.items_sum - o.discount_paise)::int
  `;
  if ((totalMismatch?.cnt ?? 0) > 0) {
    throw new Error(
      `Validation failed: ${totalMismatch.cnt} synthetic order(s) have totalPaise != sum(items)`,
    );
  }

  const [beforeSignup] = await db.$queryRaw<{ cnt: number }[]>`
    SELECT COUNT(*)::int AS cnt
    FROM customers c
    JOIN (
      SELECT customer_id, MIN(placed_at) AS first_order_at
      FROM orders
      WHERE is_synthetic = true
      GROUP BY customer_id
    ) fo ON fo.customer_id = c.id
    WHERE c.is_synthetic = true
      AND fo.first_order_at < c.signup_date
  `;
  if ((beforeSignup?.cnt ?? 0) > 0) {
    throw new Error(
      `Validation failed: ${beforeSignup.cnt} customer(s) have an order before signupDate`,
    );
  }

  const [afterEnd] = await db.$queryRaw<{ cnt: number }[]>`
    SELECT COUNT(*)::int AS cnt
    FROM orders
    WHERE is_synthetic = true
      AND placed_at > ${endDate}
  `;
  if ((afterEnd?.cnt ?? 0) > 0) {
    throw new Error(
      `Validation failed: ${afterEnd.cnt} synthetic order(s) placed after SEED_END_DATE`,
    );
  }

  // Payment state matches order status & one payment per order
  const [missingPayments] = await db.$queryRaw<{ cnt: number }[]>`
    SELECT COUNT(*)::int AS cnt
    FROM orders o
    LEFT JOIN payments p ON p.order_id = o.id
    WHERE o.is_synthetic = true
      AND p.id IS NULL
  `;
  if ((missingPayments?.cnt ?? 0) > 0) {
    throw new Error(
      `Validation failed: ${missingPayments.cnt} synthetic order(s) missing payment`,
    );
  }

  const [badPaymentState] = await db.$queryRaw<{ cnt: number }[]>`
    SELECT COUNT(*)::int AS cnt
    FROM orders o
    JOIN payments p ON p.order_id = o.id
    WHERE o.is_synthetic = true
      AND NOT (
        (o.status = 'DELIVERED' AND p.status = 'PAID')
        OR (o.status IN ('CONFIRMED', 'PROCESSING', 'SHIPPED') AND o.payment_method <> 'COD' AND p.status = 'PAID')
        OR (o.status IN ('CONFIRMED', 'PROCESSING', 'SHIPPED') AND o.payment_method = 'COD' AND p.status = 'PENDING')
        OR (o.status = 'PENDING' AND p.status = 'PENDING')
        OR (o.status = 'CANCELLED' AND o.payment_method = 'COD' AND p.status = 'FAILED')
        OR (o.status = 'CANCELLED' AND o.payment_method <> 'COD' AND p.status IN ('FAILED', 'REFUNDED'))
      )
  `;
  if ((badPaymentState?.cnt ?? 0) > 0) {
    throw new Error(
      `Validation failed: ${badPaymentState.cnt} synthetic order(s) have mismatched payment status`,
    );
  }

  // Delivered or paid orders have paidAt; unpaid orders have paidAt IS NULL
  const [badPaidAt] = await db.$queryRaw<{ cnt: number }[]>`
    SELECT COUNT(*)::int AS cnt
    FROM orders o
    JOIN payments p ON p.order_id = o.id
    WHERE o.is_synthetic = true
      AND (
        ((o.status = 'DELIVERED' OR p.status = 'PAID') AND p.paid_at IS NULL)
        OR (p.status <> 'PAID' AND p.paid_at IS NOT NULL)
      )
  `;
  if ((badPaidAt?.cnt ?? 0) > 0) {
    throw new Error(
      `Validation failed: ${badPaidAt.cnt} synthetic payment(s) have invalid paidAt`,
    );
  }

  // About 3% zero-order customers
  const [custCounts] = await db.$queryRaw<
    { total: number; zero_orders: number }[]
  >`
    SELECT
      COUNT(*)::int AS total,
      COUNT(*) FILTER (WHERE o.customer_id IS NULL)::int AS zero_orders
    FROM customers c
    LEFT JOIN (
      SELECT DISTINCT customer_id
      FROM orders
      WHERE is_synthetic = true
    ) o ON o.customer_id = c.id
    WHERE c.is_synthetic = true
  `;
  const totalCustomers = custCounts?.total ?? 0;
  const zeroOrders = custCounts?.zero_orders ?? 0;
  if (totalCustomers >= 500) {
    const pct = (zeroOrders / totalCustomers) * 100;
    if (pct < 1.5 || pct > 5.0) {
      throw new Error(
        `Validation failed: zero-order customer share ${pct.toFixed(2)}% outside [1.5%, 5.0%]`,
      );
    }
  } else if (totalCustomers >= 10) {
    if (zeroOrders > Math.ceil(totalCustomers * 0.15)) {
      throw new Error(
        `Validation failed: zero-order customer count ${zeroOrders} too high for ${totalCustomers} customers`,
      );
    }
  }

  // Group recency window check
  if (customerGroupMap && customerGroupMap.size > 0) {
    const recencyRows = await db.$queryRaw<
      { customer_id: string; last_order_at: Date }[]
    >`
      SELECT customer_id, MAX(placed_at) AS last_order_at
      FROM orders
      WHERE is_synthetic = true
      GROUP BY customer_id
    `;
    const endMs = endDate.getTime();
    for (const row of recencyRows) {
      const group = customerGroupMap.get(row.customer_id);
      if (!group) {
        continue;
      }
      const [minD, maxD] = BEHAVIOUR_SPECS[group].lastOrderWindowDays;
      const daysSince = (endMs - row.last_order_at.getTime()) / DAY_MS;
      if (daysSince < minD - 1e-6 || (maxD !== null && daysSince > maxD + 1e-6)) {
        throw new Error(
          `Validation failed: customer ${row.customer_id} (${group}) recency ${daysSince.toFixed(2)}d outside [${minD}, ${maxD ?? "∞"}]`,
        );
      }
    }
  }

  // Sequences are ahead of (or at) the highest seeded code
  const [seqCheck] = await db.$queryRaw<
    {
      cust_seq: bigint;
      max_cust: bigint;
      ord_seq: bigint;
      max_ord: bigint;
    }[]
  >`
    SELECT
      (SELECT last_value FROM customer_code_seq) AS cust_seq,
      COALESCE((
        SELECT MAX(SUBSTRING(customer_code FROM 6)::bigint)
        FROM customers
        WHERE is_synthetic = true AND customer_code ~ '^CUST-[0-9]+$'
      ), 0) AS max_cust,
      (SELECT last_value FROM order_number_seq) AS ord_seq,
      COALESCE((
        SELECT MAX(SUBSTRING(order_number FROM 5)::bigint)
        FROM orders
        WHERE is_synthetic = true AND order_number ~ '^ORD-[0-9]+$'
      ), 0) AS max_ord
  `;
  if (seqCheck) {
    if (seqCheck.cust_seq < seqCheck.max_cust) {
      throw new Error(
        `Validation failed: customer_code_seq (${seqCheck.cust_seq}) behind max seeded code (${seqCheck.max_cust})`,
      );
    }
    if (seqCheck.ord_seq < seqCheck.max_ord) {
      throw new Error(
        `Validation failed: order_number_seq (${seqCheck.ord_seq}) behind max seeded code (${seqCheck.max_ord})`,
      );
    }
  }
}

export async function buildSeedSummary(
  db: DbClient,
  endDate: Date,
): Promise<SeedSummary> {
  const [
    categories,
    products,
    lowStockProducts,
    outOfStockProducts,
    users,
    customers,
    orders,
    orderItems,
    payments,
  ] = await Promise.all([
    db.category.count(),
    db.product.count(),
    db.product.count({
      where: { stockQuantity: { gt: 0, lte: 9 } },
    }),
    db.product.count({ where: { stockQuantity: 0 } }),
    db.user.count(),
    db.customer.count({ where: { isSynthetic: true } }),
    db.order.count({ where: { isSynthetic: true } }),
    db.orderItem.count({ where: { order: { isSynthetic: true } } }),
    db.payment.count({ where: { order: { isSynthetic: true } } }),
  ]);

  const [zeroOrderRow] = await db.$queryRaw<{ cnt: number }[]>`
    SELECT COUNT(*)::int AS cnt
    FROM customers c
    LEFT JOIN orders o ON o.customer_id = c.id AND o.is_synthetic = true
    WHERE c.is_synthetic = true
      AND o.id IS NULL
  `;

  const monthlyRevenue = await db.$queryRaw<MonthlyRevenueRow[]>`
    SELECT
      TO_CHAR(placed_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') AS month,
      COUNT(*)::int AS orders,
      COALESCE(SUM(total_paise), 0)::bigint AS revenue_paise
    FROM orders
    WHERE is_synthetic = true
      AND status <> 'CANCELLED'
    GROUP BY 1
    ORDER BY 1
  `;

  // Normalize snake_case alias from raw query
  const normalizedMonthly: MonthlyRevenueRow[] = monthlyRevenue.map((row) => {
    const raw = row as unknown as {
      month: string;
      orders: number;
      revenue_paise: bigint;
    };
    return {
      month: raw.month,
      orders: Number(raw.orders),
      revenuePaise: BigInt(raw.revenue_paise),
    };
  });

  const recencyRows = await db.$queryRaw<
    { bucket: string; customers: number }[]
  >`
    WITH customer_recency AS (
      SELECT
        c.id,
        EXTRACT(EPOCH FROM (${endDate}::timestamptz - MAX(o.placed_at))) / 86400.0 AS days_since
      FROM customers c
      LEFT JOIN orders o ON o.customer_id = c.id AND o.is_synthetic = true
      WHERE c.is_synthetic = true
      GROUP BY c.id
    )
    SELECT
      CASE
        WHEN days_since IS NULL THEN 'Never ordered'
        WHEN days_since <= 30 THEN '0-30d (Active)'
        WHEN days_since <= 60 THEN '31-60d (Recent)'
        WHEN days_since <= 120 THEN '61-120d (At Risk)'
        WHEN days_since <= 240 THEN '121-240d (Hibernating)'
        ELSE '241+d (Lost)'
      END AS bucket,
      COUNT(*)::int AS customers
    FROM customer_recency
    GROUP BY 1
    ORDER BY MIN(COALESCE(days_since, 999999))
  `;

  return {
    counts: {
      categories,
      products,
      lowStockProducts,
      outOfStockProducts,
      users,
      customers,
      zeroOrderCustomers: zeroOrderRow?.cnt ?? 0,
      orders,
      orderItems,
      payments,
    },
    monthlyRevenue: normalizedMonthly,
    recencyDistribution: recencyRows,
  };
}

function formatInr(paise: bigint): string {
  const rupees = Number(paise) / 100;
  return `₹${rupees.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function printSeedSummary(summary: SeedSummary): void {
  console.log("\n=== Seed Summary ===");
  console.log("Counts:", summary.counts);

  console.log("\nMonthly Revenue (IST, excluding CANCELLED):");
  for (const row of summary.monthlyRevenue) {
    console.log(
      `  ${row.month}: ${String(row.orders).padStart(5)} orders | ${formatInr(row.revenuePaise)}`,
    );
  }

  console.log("\nCustomer Recency Distribution:");
  for (const row of summary.recencyDistribution) {
    const pct =
      summary.counts.customers > 0
        ? ((row.customers / summary.counts.customers) * 100).toFixed(1)
        : "0.0";
    console.log(
      `  ${row.bucket.padEnd(26)} ${String(row.customers).padStart(5)} (${pct}%)`,
    );
  }
  console.log("====================\n");
}
