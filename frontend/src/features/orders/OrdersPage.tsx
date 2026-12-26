import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  EmptyState,
  ErrorState,
  LoadingState,
  PaginationControls,
} from "../../components/StateFeedback";
import { useDebounce } from "../../hooks/useDebounce";
import { apiFetch } from "../../lib/api";
import { formatDateIst, formatPaiseToInr } from "../../lib/format";
import type { ApiSuccessResponse, Order, OrderStatus } from "../../types/api";
import { OrderDetailDialog } from "./OrderDetailDialog";

const PAGE_SIZE = 20;

const ORDER_STATUS_OPTIONS: readonly OrderStatus[] = [
  "PENDING",
  "CONFIRMED",
  "PROCESSING",
  "SHIPPED",
  "DELIVERED",
  "CANCELLED",
  "RETURNED",
];

export function OrdersPage() {
  const [searchParams, setSearchParams] = useSearchParams();

  const urlSearch = searchParams.get("search") ?? "";
  const status = searchParams.get("status") ?? "";
  const from = searchParams.get("from") ?? "";
  const to = searchParams.get("to") ?? "";
  const page = Math.max(1, Number(searchParams.get("page") ?? "1") || 1);

  const [searchInput, setSearchInput] = useState(urlSearch);
  const debouncedSearch = useDebounce(searchInput, 300);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);

  useEffect(() => {
    if (debouncedSearch !== urlSearch) {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (debouncedSearch.trim()) {
            next.set("search", debouncedSearch.trim());
          } else {
            next.delete("search");
          }
          next.set("page", "1");
          return next;
        },
        { replace: true },
      );
    }
  }, [debouncedSearch, urlSearch, setSearchParams]);

  const dateRangeInvalid = Boolean(from && to && from > to);

  const ordersQuery = useQuery({
    queryKey: [
      "orders",
      { page, pageSize: PAGE_SIZE, search: urlSearch, status, from, to },
    ],
    enabled: !dateRangeInvalid,
    queryFn: () => {
      const qs = new URLSearchParams({
        page: String(page),
        pageSize: String(PAGE_SIZE),
      });
      if (urlSearch) {
        qs.set("search", urlSearch);
      }
      if (status) {
        qs.set("status", status);
      }
      if (from) {
        qs.set("from", from);
      }
      if (to) {
        qs.set("to", to);
      }
      return apiFetch<ApiSuccessResponse<Order[]>>(
        `/api/orders?${qs.toString()}`,
      );
    },
  });

  function updateParam(key: string, value: string | null) {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (value) {
        next.set(key, value);
      } else {
        next.delete(key);
      }
      if (key !== "page") {
        next.set("page", "1");
      }
      return next;
    });
  }

  const orders = ordersQuery.data?.data ?? [];
  const meta = ordersQuery.data?.meta;

  return (
    <section aria-labelledby="orders-heading">
      <div>
        <h1 id="orders-heading" className="text-2xl font-semibold">
          Orders
        </h1>
        <p className="mt-1 text-sm text-[var(--color-text-muted)]">
          Manage customer orders, inspect line items, and advance order status.
        </p>
      </div>

      <div className="mt-6 flex flex-wrap items-end gap-4 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4">
        <div className="min-w-[200px] flex-1">
          <label
            htmlFor="orders-search"
            className="block text-xs font-medium text-[var(--color-text-muted)]"
          >
            Search orders
          </label>
          <input
            id="orders-search"
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Order number or customer…"
            className="mt-1 w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-sm focus:border-[var(--color-accent)] focus:outline-none"
          />
        </div>

        <div className="w-44">
          <label
            htmlFor="orders-status"
            className="block text-xs font-medium text-[var(--color-text-muted)]"
          >
            Status
          </label>
          <select
            id="orders-status"
            value={status}
            onChange={(e) => updateParam("status", e.target.value || null)}
            className="mt-1 w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-sm focus:border-[var(--color-accent)] focus:outline-none"
          >
            <option value="">All statuses</option>
            {ORDER_STATUS_OPTIONS.map((opt) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label
            htmlFor="orders-from"
            className="block text-xs font-medium text-[var(--color-text-muted)]"
          >
            From (IST)
          </label>
          <input
            id="orders-from"
            type="date"
            value={from}
            onChange={(e) => updateParam("from", e.target.value || null)}
            className="mt-1 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-sm focus:border-[var(--color-accent)] focus:outline-none"
          />
        </div>

        <div>
          <label
            htmlFor="orders-to"
            className="block text-xs font-medium text-[var(--color-text-muted)]"
          >
            To (IST)
          </label>
          <input
            id="orders-to"
            type="date"
            value={to}
            onChange={(e) => updateParam("to", e.target.value || null)}
            className="mt-1 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-sm focus:border-[var(--color-accent)] focus:outline-none"
          />
        </div>
      </div>

      {dateRangeInvalid && (
        <div className="mt-4">
          <ErrorState message="'From' date must not be after 'To' date." />
        </div>
      )}

      <div className="mt-6">
        {dateRangeInvalid ? null : ordersQuery.isLoading ? (
          <LoadingState message="Loading orders…" />
        ) : ordersQuery.isError ? (
          <ErrorState
            message={
              ordersQuery.error instanceof Error
                ? ordersQuery.error.message
                : "Failed to load orders."
            }
            onRetry={() => void ordersQuery.refetch()}
          />
        ) : orders.length === 0 ? (
          <EmptyState
            title="No orders found"
            description="Try adjusting your status or date range filters."
          />
        ) : (
          <>
            <div className="overflow-x-auto rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)]">
              <table className="w-full border-collapse text-left text-sm">
                <caption className="sr-only">Orders list</caption>
                <thead className="border-b border-[var(--color-border)] bg-[var(--color-surface-elevated)] text-xs uppercase text-[var(--color-text-muted)]">
                  <tr>
                    <th scope="col" className="px-4 py-3">
                      Order #
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Customer
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Status
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Payment
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Total
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Placed At
                    </th>
                    <th scope="col" className="px-4 py-3 text-right">
                      Details
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border)]">
                  {orders.map((order) => (
                    <tr key={order.id}>
                      <td className="px-4 py-3 font-mono text-xs font-medium">
                        {order.orderNumber}
                      </td>
                      <td className="px-4 py-3">
                        <div>{order.customer.name ?? order.customer.customerCode}</div>
                        <div className="text-xs text-[var(--color-text-muted)]">
                          {order.customer.customerCode}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <span className="rounded bg-[var(--color-surface-elevated)] px-2 py-0.5 text-xs font-medium">
                          {order.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs text-[var(--color-text-muted)]">
                        {order.paymentMethod} ({order.payment?.status ?? "—"})
                      </td>
                      <td className="px-4 py-3 font-medium">
                        {formatPaiseToInr(order.totalPaise)}
                      </td>
                      <td className="px-4 py-3 text-xs text-[var(--color-text-muted)]">
                        {formatDateIst(order.placedAt)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => setSelectedOrderId(order.id)}
                          className="rounded border border-[var(--color-border)] px-2.5 py-1 text-xs font-medium hover:border-[var(--color-accent)]"
                        >
                          View
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {meta && (
              <PaginationControls
                page={meta.page}
                pageSize={meta.pageSize}
                total={meta.total}
                onPageChange={(nextPage) =>
                  updateParam("page", String(nextPage))
                }
              />
            )}
          </>
        )}
      </div>

      <OrderDetailDialog
        orderId={selectedOrderId}
        onClose={() => setSelectedOrderId(null)}
      />
    </section>
  );
}
