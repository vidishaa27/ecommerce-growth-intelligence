# Analytics Performance & Scaling Notes

Baseline uncached query timings, `EXPLAIN (ANALYZE, BUFFERS)` observations, seed timings, and concurrency load-test results for the backend analytics endpoints (`/api/analytics/*`).

## Database Pool & Query Concurrency

- `pg.Pool` is configured via environment variables in `backend/src/lib/prisma.ts`:
  - `DB_POOL_MAX` (default `20`)
  - `DB_POOL_CONNECTION_TIMEOUT_MS` (default `5000`)
- Each analytics request bounds its internal sub-queries via `runBounded(..., 4)` (max 4 concurrent queries per request) so parallel sub-queries do not exhaust the pool under concurrent load.

---

## Single-Client Uncached Endpoint Timings

Measured with Redis disabled (`REDIS_URL` unset) on local Docker PostgreSQL 18.7:

| Endpoint | 3k Customers Cold | 3k Customers Warm (median of 5) | 30k Customers Cold | 30k Customers Warm (median of 5) |
| --- | ---: | ---: | ---: | ---: |
| `/api/analytics/overview` | 174 ms | 51 ms | 223 ms | 94 ms |
| `/api/analytics/revenue` | 257 ms | 90 ms | 529 ms | 527 ms |
| `/api/analytics/sales` | 57 ms | 50 ms | 575 ms | 615 ms |
| `/api/analytics/products` | 100 ms | 101 ms | 758 ms | 757 ms |
| `/api/analytics/customers` | 64 ms | 37 ms | 169 ms | 173 ms |
| `/api/analytics/inventory` | 19 ms | 24 ms | 126 ms | 76 ms |

> [!NOTE]
> The 30k benchmark was run on a throwaway `ecom_bench` database (`30,000` customers, `123,968` orders, `283,307` order items) before adding `runBounded(4)` and `DB_POOL_MAX`. `overview` already ran all 8 independent sub-queries in a single `Promise.all`.

---

## 10-Client Concurrent Load Test (3k Seed, Uncached)

All 6 analytics endpoints requested concurrently by 10 simultaneous clients (`60` total uncached requests, `DB_POOL_MAX=20`, `DB_POOL_CONNECTION_TIMEOUT_MS=5000`, `MAX_QUERY_CONCURRENCY=4`):

- **Total requests**: `60` (`60` succeeded, `0` errors, `0` timeouts / pool errors)
- **Wall time**: `1566 ms`
- **Overall**: `p50 = 1301 ms`, `p95 = 1559 ms`, `max = 1566 ms`

| Endpoint | p50 | p95 | max |
| --- | ---: | ---: | ---: |
| `/api/analytics/overview` | 1498 ms | 1525 ms | 1525 ms |
| `/api/analytics/revenue` | 1384 ms | 1532 ms | 1532 ms |
| `/api/analytics/sales` | 1177 ms | 1426 ms | 1426 ms |
| `/api/analytics/products` | 1476 ms | 1566 ms | 1566 ms |
| `/api/analytics/customers` | 1181 ms | 1375 ms | 1375 ms |
| `/api/analytics/inventory` | 1152 ms | 1373 ms | 1373 ms |

---

## `EXPLAIN (ANALYZE, BUFFERS)` & `products`-Query Spill Observation

On `ecom_bench` (30,000 customers, 123,968 orders, 283,307 order items):

1. **`overview` (`queryRepeatPurchaseRateAsOf`)**:
   - Execution time: `62.866 ms` (`Buffers: shared hit=2118`).
   - Postgres chose `Seq Scan on orders` because `placed_at < '2026-12-01'` matched `116,633 / 123,968` rows (~94% of the table). An index would not beat a sequential scan at 94% selectivity.
2. **`products` (`allocated_items` -> `mostFrequentlyPurchased`)**:
   - Execution time: `468.724 ms` (`Buffers: shared hit=5567, temp read=2180 written=2182`).
   - `orders` used `Bitmap Index Scan on orders_placed_at_idx` (`8.540 ms`); `order_items` used `Parallel Seq Scan` (`10.187 ms`) + `Parallel Hash Join` because `83,297 / 283,307` items (~29%) fell in the 90-day window.
   - **Spill observation**: The `WindowAgg` sort (`Sort Method: external merge Disk: 3088kB`) and `CTE Scan` (`temp read=2180 written=2182`) spilled to disk, and `getProductsAnalytics` executed `allocated_items` **5 separate times** (`topByUnits`, `topByRevenue`, `lowByUnits`, `lowByRevenue`, `mostFrequentlyPurchased`), causing `products` to reach `757 ms` median at 30k customers.
   - **Planned fix**: Aggregate `allocated_items` **once per product per request** (computing `units`, `revenue_paise`, and `order_count` in a single SQL query across all matching/active products), then derive `topByUnits`, `topByRevenue`, `lowByUnits`, `lowByRevenue`, and `mostFrequentlyPurchased` in TypeScript from that single result set.

---

## Seed Phase Timings

Transaction timeout is configurable via `SEED_TX_TIMEOUT_MS` (default `120000`).

| Phase | 3k Customers (`ms`) | 30k Customers (`ms`) |
| --- | ---: | ---: |
| `clearSyntheticData` | 1298 | 83 |
| `catalogAndUsers` | 697 | 656 |
| `planAndGenerate` | 1029 | 3360 |
| `persistCustomersAndOrders` | 24031 | 126537 |
| `validateAndSummary` | 280 | 1548 |

`persistCustomersAndOrders` dominates (~88% at 3k, ~96% at 30k) due to sequential 1,000-row `createMany` batches across `customers`, `orders`, `order_items`, and `payments`.
