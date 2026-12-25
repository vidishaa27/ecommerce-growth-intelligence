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
import {
  CUSTOMER_SORT_FIELDS,
  type ApiSuccessResponse,
  type CustomerListItem,
  type CustomerSortField,
} from "../../types/api";

const PAGE_SIZE = 20;

function isValidSortField(val: string | null): val is CustomerSortField {
  return (
    val !== null &&
    (CUSTOMER_SORT_FIELDS as readonly string[]).includes(val)
  );
}

export function CustomersPage() {
  const [searchParams, setSearchParams] = useSearchParams();

  const urlSearch = searchParams.get("search") ?? "";
  const rawSortBy = searchParams.get("sortBy");
  const sortBy: CustomerSortField = isValidSortField(rawSortBy)
    ? rawSortBy
    : "signupDate";
  const sortOrder = searchParams.get("sortOrder") === "asc" ? "asc" : "desc";
  const page = Math.max(1, Number(searchParams.get("page") ?? "1") || 1);

  const [searchInput, setSearchInput] = useState(urlSearch);
  const debouncedSearch = useDebounce(searchInput, 300);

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

  const customersQuery = useQuery({
    queryKey: [
      "customers",
      { page, pageSize: PAGE_SIZE, search: urlSearch, sortBy, sortOrder },
    ],
    queryFn: () => {
      const qs = new URLSearchParams({
        page: String(page),
        pageSize: String(PAGE_SIZE),
        sortBy,
        sortOrder,
      });
      if (urlSearch) {
        qs.set("search", urlSearch);
      }
      return apiFetch<ApiSuccessResponse<CustomerListItem[]>>(
        `/api/customers?${qs.toString()}`,
      );
    },
  });

  function toggleSort(field: CustomerSortField) {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (sortBy === field) {
        next.set("sortOrder", sortOrder === "asc" ? "desc" : "asc");
      } else {
        next.set("sortBy", field);
        next.set("sortOrder", field === "name" ? "asc" : "desc");
      }
      next.set("page", "1");
      return next;
    });
  }

  function getAriaSort(
    field: CustomerSortField,
  ): "ascending" | "descending" | "none" {
    if (sortBy !== field) {
      return "none";
    }
    return sortOrder === "asc" ? "ascending" : "descending";
  }

  function sortIndicator(field: CustomerSortField): string {
    if (sortBy !== field) {
      return "";
    }
    return sortOrder === "asc" ? " ↑" : " ↓";
  }

  const customers = customersQuery.data?.data ?? [];
  const meta = customersQuery.data?.meta;

  return (
    <section aria-labelledby="customers-heading">
      <div>
        <h1 id="customers-heading" className="text-2xl font-semibold">
          Customers
        </h1>
        <p className="mt-1 text-sm text-[var(--color-text-muted)]">
          Customer directory with non-cancelled order totals and recency.
        </p>
      </div>

      <div className="mt-6 flex flex-wrap items-end gap-4 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4">
        <div className="min-w-[240px] flex-1">
          <label
            htmlFor="customers-search"
            className="block text-xs font-medium text-[var(--color-text-muted)]"
          >
            Search customers
          </label>
          <input
            id="customers-search"
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Name, email, or customer code…"
            className="mt-1 w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-sm focus:border-[var(--color-accent)] focus:outline-none"
          />
        </div>
      </div>

      <div className="mt-6">
        {customersQuery.isLoading ? (
          <LoadingState message="Loading customers…" />
        ) : customersQuery.isError ? (
          <ErrorState
            message={
              customersQuery.error instanceof Error
                ? customersQuery.error.message
                : "Failed to load customers."
            }
            onRetry={() => void customersQuery.refetch()}
          />
        ) : customers.length === 0 ? (
          <EmptyState
            title="No customers found"
            description="Try adjusting your search query."
          />
        ) : (
          <>
            <div className="overflow-x-auto rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)]">
              <table className="w-full border-collapse text-left text-sm">
                <caption className="sr-only">Customers directory</caption>
                <thead className="border-b border-[var(--color-border)] bg-[var(--color-surface-elevated)] text-xs uppercase text-[var(--color-text-muted)]">
                  <tr>
                    <th scope="col" aria-sort={getAriaSort("name")} className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => toggleSort("name")}
                        className="font-semibold hover:text-[var(--color-text)]"
                      >
                        Name{sortIndicator("name")}
                      </button>
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Code
                    </th>
                    <th scope="col" className="px-4 py-3">
                      City
                    </th>
                    <th scope="col" aria-sort={getAriaSort("orderCount")} className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => toggleSort("orderCount")}
                        className="font-semibold hover:text-[var(--color-text)]"
                      >
                        Orders{sortIndicator("orderCount")}
                      </button>
                    </th>
                    <th scope="col" aria-sort={getAriaSort("totalSpentPaise")} className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => toggleSort("totalSpentPaise")}
                        className="font-semibold hover:text-[var(--color-text)]"
                      >
                        Total Spent{sortIndicator("totalSpentPaise")}
                      </button>
                    </th>
                    <th scope="col" aria-sort={getAriaSort("lastOrderAt")} className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => toggleSort("lastOrderAt")}
                        className="font-semibold hover:text-[var(--color-text)]"
                      >
                        Last Order{sortIndicator("lastOrderAt")}
                      </button>
                    </th>
                    <th scope="col" aria-sort={getAriaSort("signupDate")} className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => toggleSort("signupDate")}
                        className="font-semibold hover:text-[var(--color-text)]"
                      >
                        Signup Date{sortIndicator("signupDate")}
                      </button>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border)]">
                  {customers.map((customer) => (
                    <tr key={customer.id}>
                      <td className="px-4 py-3">
                        <div className="font-medium">{customer.name}</div>
                        <div className="text-xs text-[var(--color-text-muted)]">
                          {customer.email}
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-[var(--color-text-muted)]">
                        {customer.customerCode}
                      </td>
                      <td className="px-4 py-3">{customer.city ?? "—"}</td>
                      <td className="px-4 py-3">{customer.orderCount}</td>
                      <td className="px-4 py-3 font-medium">
                        {formatPaiseToInr(customer.totalSpentPaise)}
                      </td>
                      <td className="px-4 py-3 text-xs text-[var(--color-text-muted)]">
                        {formatDateIst(customer.lastOrderAt)}
                      </td>
                      <td className="px-4 py-3 text-xs text-[var(--color-text-muted)]">
                        {formatDateIst(customer.signupDate)}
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
                  setSearchParams((prev) => {
                    const next = new URLSearchParams(prev);
                    next.set("page", String(nextPage));
                    return next;
                  })
                }
              />
            )}
          </>
        )}
      </div>
    </section>
  );
}
