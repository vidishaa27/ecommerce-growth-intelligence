# Analytics Metrics Specification

Single source of truth for all backend analytics definitions, timezone handling, filtering semantics, and unavailable KPIs.

## Global Rules

- **Currency**: All monetary values are integer **paise** (`1 INR = 100 paise`). Formatting happens only in the UI.
- **Timezone**: All timestamps are stored in UTC (`timestamptz`). All date-range boundaries and time-series buckets (`day`, `week`, `month`) are computed in **`Asia/Kolkata` (IST, UTC+05:30)**. Weeks start on **Monday** (`date_trunc('week', ...)` in PostgreSQL).
- **Half-Open Windows `[from, toExclusive)`**:
  - Every time-window query uses `placed_at >= $from AND placed_at < $toExclusive` (never `BETWEEN`, never `- 1 ms`).
  - `asOf` is an IST calendar date (`YYYY-MM-DD`), validated to be on or before today's IST date (`400` if in the future). It defaults to the IST date of the latest non-cancelled order (matching `dataSource` if specified, or overall), or today's IST date when no non-cancelled orders exist.
  - `asOf` only supplies the default `to`; an explicit `to` wins. If `to` (date or timestamp) is after today's IST date (i.e. `> today_IST_end`), the request returns `400`.
  - Date-only `from` (`YYYY-MM-DD`) means `00:00:00.000+05:30` of that date. Date-only `to` (`YYYY-MM-DD`) means `toExclusive = (to + 1 IST day) at 00:00:00.000+05:30`. Full ISO-8601 timestamps with offset are used as given.
  - Default `to` = `asOf` (date-only). Default `from` = `00:00:00.000+05:30` 89 IST calendar days before `to` (90 IST days total when `to` is a date; or `toExclusive - 90 days` when `to` is a timestamp).
  - Maximum range: 5 years (`1827` days). `from >= toExclusive` returns `400`.
  - **Previous period**: Equal-length half-open window immediately preceding `from`: `[from - length, from)` where `length = toExclusive - from`. `previousValue` uses the exact same formula on this previous window (or as of `from` for cumulative-as-of metrics).
- **Time-Series Buckets**:
  - Granularity (`day` | `week` | `month`) is mapped to a whitelisted fixed SQL fragment, never a bound parameter.
  - Every bucket includes `bucketStart` (ISO-8601 inclusive start), `bucketEnd` (ISO-8601 exclusive end), and `partial` (`true` when `bucketStart < from || bucketEnd > toExclusive`, `false` otherwise).
  - All time series are zero-filled with `generate_series` in `Asia/Kolkata` so no bucket in `[from, toExclusive)` is skipped.
- **Metadata**:
  - Every analytics response includes `meta.asOf` (`YYYY-MM-DD` IST) and `meta.dataSources` (distinct sources from rows that contributed to the result: `["synthetic"]`, `["real"]`, `["synthetic", "real"]`, or `[]` if none).
  - `/api/analytics/inventory` also includes `meta.snapshotAt` (ISO-8601 timestamp of the current stock snapshot).
- **Filters**:
  - `dataSource`: `all` (default), `synthetic` (`is_synthetic = true`), or `real` (`is_synthetic = false`), applied in every query using the row's own `is_synthetic` flag (`orders.is_synthetic` for order-based queries, `customers.is_synthetic` for customer signup/total queries).
  - `categoryId` & `productId`: Combined with `AND` when both are supplied. Allocation runs over **all lines of an order first**, then `categoryId`/`productId` filters are applied in the outer query. When either is supplied:
    - `revenue`, `orders`, and `units` refer to **matching lines** (`revenue` = pro-rata allocated net item revenue of matching lines; `orders` = distinct non-cancelled orders containing at least one matching line; `units` = sum of `quantity` of matching lines).
    - `aov`, `customers`, `repeatPurchaseRate`, `periodRetention`, `newVsReturning`, `acquisitionTrend`, and `repeatFrequencyDistribution` return `{ available: false, reason }`.

---

## Revenue Semantics

- **Booked Revenue**: Revenue is recognized at order placement (`placed_at`) and includes all non-cancelled orders, including in-flight statuses (`PENDING`, `CONFIRMED`, `PROCESSING`, `SHIPPED`, `DELIVERED`, `RETURNED`).
- **Excluded Statuses**: Orders in `REVENUE_EXCLUDED_STATUSES` (`['CANCELLED']`) are excluded from revenue, order counts, AOV, category/product/state/payment breakdowns, and customer purchase metrics.
- **Refunds & Returns**: Refunds are reflected only when an order transitions to `CANCELLED`. Item-level return workflows and return-rate analytics arrive in MVP 4.
- **Category Attribution Limitation**: Category revenue is grouped by each product's **current** `products.category_id`. Historical category reassignments are not snapshotted on `order_items`.

---

## Metric Definitions

### 1. Revenue (`revenuePaise`)
- **Plain words**: Sum of `total_paise` across non-cancelled orders in `[from, toExclusive)`. When filtered by `categoryId` and/or `productId`, sum of pro-rata allocated `net_paise` across matching `order_items` (allocated across all lines of each order first).
- **SQL idea** (unfiltered):
  ```sql
  SELECT COALESCE(SUM(o.total_paise), 0)::bigint AS revenue_paise
  FROM orders o
  WHERE o.status <> 'CANCELLED'
    AND o.placed_at >= $from
    AND o.placed_at < $toExclusive;
  ```

### 2. Orders (`orders`)
- **Plain words**: Count of non-cancelled orders in `[from, toExclusive)`. When filtered by `categoryId` and/or `productId`, count of distinct non-cancelled orders containing at least one matching item.
- **SQL idea**:
  ```sql
  SELECT COUNT(DISTINCT o.id)::bigint AS orders
  FROM orders o
  WHERE o.status <> 'CANCELLED'
    AND o.placed_at >= $from
    AND o.placed_at < $toExclusive;
  ```

### 3. Average Order Value (`aovPaise`)
- **Plain words**: `revenuePaise / orders`, rounded to the nearest integer paisa. Returns `null` when `orders = 0`. Returns `{ available: false, reason }` when filtered by `categoryId` or `productId`.
- **SQL idea**:
  ```sql
  SELECT CASE
    WHEN COUNT(*) = 0 THEN NULL
    ELSE ROUND(SUM(o.total_paise)::numeric / COUNT(*))::bigint
  END AS aov_paise
  FROM orders o
  WHERE o.status <> 'CANCELLED'
    AND o.placed_at >= $from
    AND o.placed_at < $toExclusive;
  ```

### 4. Total Customers (`customers`)
- **Plain words**: Count of **all** customers with `signup_date < $toExclusive`, **regardless of `is_active`** (deactivated customers remain counted). `previousValue` uses the same formula as of `from` (`signup_date < $from`). Filtered by `customers.is_synthetic` when `dataSource` is `synthetic` or `real`. Returns `{ available: false, reason }` when filtered by `categoryId` or `productId`.
- **SQL idea**:
  ```sql
  SELECT COUNT(*)::bigint AS total_customers
  FROM customers c
  WHERE c.signup_date < $toExclusive;
  ```

### 5. New Customers vs Returning Customers (`newVsReturning`)
- **Plain words**: For each IST bucket (`day` | `week` | `month`) in `[from, toExclusive)`, consider distinct customers who placed at least one non-cancelled order in that bucket:
  - **New (`newCustomers`)**: The customer's first-ever non-cancelled order (`MIN(placed_at)`) falls inside that bucket.
  - **Returning (`returningCustomers`)**: The customer's first-ever non-cancelled order occurred strictly before that bucket (`< bucketStart`).
  - Returns `{ available: false, reason }` when filtered by `categoryId` or `productId`.
- **SQL idea**:
  ```sql
  WITH first_orders AS (
    SELECT customer_id, MIN(placed_at) AS first_placed_at
    FROM orders
    WHERE status <> 'CANCELLED' AND placed_at < $toExclusive
    GROUP BY customer_id
  ),
  bucket_customers AS (
    SELECT DISTINCT
      (date_trunc('day', o.placed_at AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata') AS bucket_start,
      o.customer_id,
      fo.first_placed_at
    FROM orders o
    JOIN first_orders fo ON fo.customer_id = o.customer_id
    WHERE o.status <> 'CANCELLED'
      AND o.placed_at >= $from
      AND o.placed_at < $toExclusive
  )
  SELECT
    bucket_start,
    COUNT(*) FILTER (
      WHERE (date_trunc('day', first_placed_at AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata') = bucket_start
    )::bigint AS new_customers,
    COUNT(*) FILTER (
      WHERE (date_trunc('day', first_placed_at AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata') < bucket_start
    )::bigint AS returning_customers
  FROM bucket_customers
  GROUP BY bucket_start;
  ```

### 6. Acquisition Trend (`acquisitionTrend`)
- **Plain words**: Count of customer signups (`customers.signup_date`) per IST bucket in `[from, toExclusive)`, regardless of `is_active` and regardless of whether they have placed an order. Distinct from `newCustomers`, which counts first-ever *purchases*. Returns `{ available: false, reason }` when filtered by `categoryId` or `productId`.
- **SQL idea**:
  ```sql
  SELECT
    (date_trunc('day', c.signup_date AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata') AS bucket_start,
    COUNT(*)::bigint AS new_signups
  FROM customers c
  WHERE c.signup_date >= $from
    AND c.signup_date < $toExclusive
  GROUP BY bucket_start;
  ```

### 7. Repeat Purchase Rate (`repeatPurchaseRate`)
- **Plain words**: Percentage (`0`–`100`, rounded to 2 decimal places) of customers with at least 2 lifetime non-cancelled orders as of `toExclusive` (`placed_at < $toExclusive`), divided by customers with at least 1 non-cancelled order as of `toExclusive`. `previousValue` uses the same formula as of `from` (`placed_at < $from`). Returns `null` when the denominator is `0`. Includes `deltaPoints` (`value - previousValue`). Returns `{ available: false, reason }` when filtered by `categoryId` or `productId`.
- **SQL idea**:
  ```sql
  WITH counts AS (
    SELECT customer_id, COUNT(*) AS order_count
    FROM orders
    WHERE status <> 'CANCELLED' AND placed_at < $toExclusive
    GROUP BY customer_id
  )
  SELECT CASE
    WHEN COUNT(*) = 0 THEN NULL
    ELSE ROUND(
      (COUNT(*) FILTER (WHERE order_count >= 2)::numeric / COUNT(*)) * 100,
      2
    )
  END AS repeat_purchase_rate
  FROM counts;
  ```

### 8. Repeat Frequency Distribution (`repeatFrequencyDistribution`)
- **Plain words**: Distribution of lifetime non-cancelled order counts as of `toExclusive` (`placed_at < $toExclusive`) across customers with at least 1 non-cancelled order, grouped into buckets: `"1"`, `"2"`, `"3"`, `"4"`, `"5+"`. Returns `{ available: false, reason }` when filtered by `categoryId` or `productId`.
- **SQL idea**:
  ```sql
  WITH counts AS (
    SELECT customer_id, COUNT(*) AS order_count
    FROM orders
    WHERE status <> 'CANCELLED' AND placed_at < $toExclusive
    GROUP BY customer_id
  )
  SELECT
    CASE WHEN order_count >= 5 THEN '5+' ELSE order_count::text END AS bucket,
    COUNT(*)::bigint AS customers
  FROM counts
  GROUP BY 1;
  ```

### 9. Period Retention (`periodRetention`)
- **Plain words**: Percentage (`0`–`100`, rounded to 2 decimal places) of customers who placed at least one non-cancelled order in `[prevFrom, from)` and also placed at least one non-cancelled order in `[from, toExclusive)`, divided by all customers who ordered in `[prevFrom, from)`. `previousValue` uses the same formula comparing `[prevFrom - length, prevFrom)` to `[prevFrom, from)`. Returns `null` when the denominator is `0`. Includes `deltaPoints` (`value - previousValue`). Returns `{ available: false, reason }` when filtered by `categoryId` or `productId`.
- **SQL idea**:
  ```sql
  WITH prev_customers AS (
    SELECT DISTINCT customer_id
    FROM orders
    WHERE status <> 'CANCELLED' AND placed_at >= $prevFrom AND placed_at < $from
  ),
  curr_customers AS (
    SELECT DISTINCT customer_id
    FROM orders
    WHERE status <> 'CANCELLED' AND placed_at >= $from AND placed_at < $toExclusive
  )
  SELECT CASE
    WHEN (SELECT COUNT(*) FROM prev_customers) = 0 THEN NULL
    ELSE ROUND(
      ((SELECT COUNT(*) FROM prev_customers p JOIN curr_customers c ON c.customer_id = p.customer_id)::numeric
        / (SELECT COUNT(*) FROM prev_customers)) * 100,
      2
    )
  END AS period_retention;
  ```

### 10. Growth vs Previous Period (`deltaPct`, `deltaPoints`)
- **Plain words**: Percentage change between `value` (on `[from, toExclusive)`) and `previousValue` (on `[from - length, from)`): `((value - previousValue) / previousValue) * 100`, rounded to 2 decimal places. Returns `null` when `previousValue` is `0` or `null`, or when `value` is `null`. Rate KPIs (`repeatPurchaseRate`, `periodRetention`) also return `deltaPoints` (`value - previousValue`, rounded to 2 decimal places, or `null` if either is `null`).

### 11. Shared Pro-Rata Allocated Items CTE (Category Revenue, Product Revenue, Top Products)
- **Plain words**: One shared `allocated_items` CTE allocates each order's `total_paise` across **all** of its `order_items` first, in proportion to `line_total_paise`:
  - `COALESCE` / `CASE` guard: if `subtotal_paise = 0`, `base_rev = 0`.
  - Otherwise `base_rev = FLOOR((line_total_paise::numeric * total_paise) / subtotal_paise)::bigint`.
  - Any integer remainder (`total_paise - SUM(base_rev)`) is added to the order's largest line (`line_total_paise DESC, order_item.id ASC`), guaranteeing that category revenues and product revenues both sum to total revenue to the exact paisa.
  - `categoryId` and `productId` filters are applied **after** allocation in the outer query.
- **SQL idea**:
  ```sql
  WITH ranked_items AS (
    SELECT
      oi.id,
      oi.order_id,
      oi.product_id,
      oi.quantity,
      p.category_id,
      o.total_paise,
      CASE
        WHEN o.subtotal_paise = 0 THEN 0::bigint
        ELSE COALESCE(FLOOR((oi.line_total_paise::numeric * o.total_paise) / o.subtotal_paise), 0)::bigint
      END AS base_rev,
      ROW_NUMBER() OVER (
        PARTITION BY oi.order_id
        ORDER BY oi.line_total_paise DESC, oi.id ASC
      ) AS rn
    FROM order_items oi
    JOIN orders o ON o.id = oi.order_id
    JOIN products p ON p.id = oi.product_id
    WHERE o.status <> 'CANCELLED'
      AND o.placed_at >= $from
      AND o.placed_at < $toExclusive
  ),
  order_remainders AS (
    SELECT order_id, (MAX(total_paise) - SUM(base_rev))::bigint AS rem
    FROM ranked_items
    GROUP BY order_id
  ),
  allocated_items AS (
    SELECT
      ri.order_id,
      ri.product_id,
      ri.category_id,
      ri.quantity,
      (ri.base_rev + CASE WHEN ri.rn = 1 THEN r.rem ELSE 0 END)::bigint AS net_paise
    FROM ranked_items ri
    JOIN order_remainders r ON r.order_id = ri.order_id
  )
  ```

### 12. Units, Most Frequently Purchased, Top & Low Performers
- **Units (`units`)**: Sum of `order_items.quantity` across non-cancelled orders in `[from, toExclusive)`.
- **Top Products (`topProducts`, `topByUnits`, `topByRevenue`) & Most Frequently Purchased (`mostFrequentlyPurchased`)**: Include **any product with sales** in `[from, toExclusive)`, regardless of `products.is_active` status. `mostFrequentlyPurchased` ranks by `COUNT(DISTINCT order_id) DESC, units DESC, product_id ASC`.
- **Low Performers (`lowByUnits`, `lowByRevenue`)**: **Active products only** (`products.is_active = true`) with `products.created_at < $toExclusive`, bottom 10 including products with zero sales in `[from, toExclusive)`:
  - `lowByUnits`: ordered by `units ASC, revenuePaise ASC, p.id ASC`.
  - `lowByRevenue`: ordered by `revenuePaise ASC, units ASC, p.id ASC`.

### 13. Inventory Summary & Turnover Approximation
- **Stock Summary** (active products only, `is_active = true`, filtered by `categoryId` / `productId` if provided; `dataSource` affects COGS only):
  - `totalUnits`: `COALESCE(SUM(stock_quantity), 0)::bigint`
  - `totalValueAtCostPaise`: `COALESCE(SUM(stock_quantity::bigint * cost_price_paise::bigint), 0)::bigint` (cast to `bigint` before multiplying to prevent 32-bit integer overflow).
  - `lowStock`: active products with `0 < stock_quantity <= threshold` (default `threshold = 10`). **Excludes out-of-stock (`0`)**. Paginated via `page` and `pageSize` (max `100`) with `id ASC` tiebreak. *(Note: the separate `/api/products?lowStock=true` catalog filter includes `stock_quantity = 0`.)*
  - `outOfStock`: active products with `stock_quantity = 0`, paginated via `page` and `pageSize` (max `100`) with `id ASC` tiebreak.
- **Inventory Turnover Approximation (`turnoverApproximation`)**:
  - Because `products.cost_price_paise` and `products.stock_quantity` are current snapshots rather than historical ledger values, turnover is **explicitly marked as an approximation** (`isApproximation: true`):
  - `cogsPaise`: `COALESCE(SUM(oi.quantity::bigint * p.cost_price_paise::bigint), 0)::bigint` for non-cancelled orders in `[from, toExclusive)` (matching `dataSource`, `categoryId`, `productId`, cast to `bigint` before multiplying).
  - `rangeDays`: `(toExclusive - from) / 86400000`.
  - `annualizedTurnover`: `(cogsPaise / totalValueAtCostPaise) * (365 / rangeDays)`, rounded to 2 decimal places (`null` if `totalValueAtCostPaise = 0`).

---

## Unavailable PRD KPIs

The following PRD KPIs are **not yet computable** in MVP 2 because the schema does not yet store storefront session/cart events or return workflows (scheduled for MVP 4). API endpoints return them as `{ "available": false, "reason": "<explanation>" }` and **never** as `0`:

| KPI | Endpoint | Reason |
| --- | --- | --- |
| `conversionRate` | `/api/analytics/overview` | Requires storefront session/visit and checkout funnel events (MVP 4). |
| `cartAbandonmentRate` | `/api/analytics/overview` | Requires cart creation and checkout abandonment events (MVP 4). |
| `returnRate` | `/api/analytics/products` | Requires item-level return request and RMA workflow data (MVP 4). |
