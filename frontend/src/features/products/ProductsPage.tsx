import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ConfirmDialog } from "../../components/Dialog";
import {
  EmptyState,
  ErrorState,
  LoadingState,
  PaginationControls,
} from "../../components/StateFeedback";
import { useDebounce } from "../../hooks/useDebounce";
import { ApiError, apiFetch } from "../../lib/api";
import { formatPaiseToInr, isSafeHttpUrl } from "../../lib/format";
import { useAuthStore } from "../../stores/authStore";
import type {
  ApiSuccessResponse,
  Category,
  CreateProductPayload,
  Product,
  UpdateProductPayload,
} from "../../types/api";
import { ProductFormDialog } from "./ProductFormDialog";

const PAGE_SIZE = 20;

export function ProductsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const isAdmin =
    user?.role === "SUPER_ADMIN" || user?.role === "STORE_ADMIN";

  const urlSearch = searchParams.get("search") ?? "";
  const categoryId = searchParams.get("categoryId") ?? "";
  const includeInactive =
    isAdmin && searchParams.get("includeInactive") === "true";
  const page = Math.max(1, Number(searchParams.get("page") ?? "1") || 1);

  const [searchInput, setSearchInput] = useState(urlSearch);
  const debouncedSearch = useDebounce(searchInput, 300);

  const [formOpen, setFormOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [deactivatingProduct, setDeactivatingProduct] =
    useState<Product | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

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

  const categoriesQuery = useQuery({
    queryKey: ["categories"],
    queryFn: () =>
      apiFetch<ApiSuccessResponse<Category[]>>("/api/categories"),
  });

  const productsQuery = useQuery({
    queryKey: [
      "products",
      { page, pageSize: PAGE_SIZE, search: urlSearch, categoryId, includeInactive },
    ],
    queryFn: () => {
      const qs = new URLSearchParams({
        page: String(page),
        pageSize: String(PAGE_SIZE),
      });
      if (urlSearch) {
        qs.set("search", urlSearch);
      }
      if (categoryId) {
        qs.set("categoryId", categoryId);
      }
      if (includeInactive) {
        qs.set("includeInactive", "true");
      }
      return apiFetch<ApiSuccessResponse<Product[]>>(
        `/api/products?${qs.toString()}`,
      );
    },
  });

  const createMutation = useMutation({
    mutationFn: (payload: CreateProductPayload) =>
      apiFetch<ApiSuccessResponse<Product>>("/api/products", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["products"] });
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: string;
      payload: UpdateProductPayload;
    }) =>
      apiFetch<ApiSuccessResponse<Product>>(`/api/products/${id}`, {
        method: "PUT",
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["products"] });
    },
  });

  const deactivateMutation = useMutation({
    mutationFn: (id: string) =>
      apiFetch<void>(`/api/products/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      setDeactivatingProduct(null);
      void queryClient.invalidateQueries({ queryKey: ["products"] });
    },
    onError: (err) => {
      setDeactivatingProduct(null);
      setActionError(
        err instanceof ApiError ? err.message : "Failed to deactivate product.",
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

  const products = productsQuery.data?.data ?? [];
  const meta = productsQuery.data?.meta;
  const categories = categoriesQuery.data?.data ?? [];

  return (
    <section aria-labelledby="products-heading">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 id="products-heading" className="text-2xl font-semibold">
            Products
          </h1>
          <p className="mt-1 text-sm text-[var(--color-text-muted)]">
            Catalog inventory, pricing, and stock status.
          </p>
        </div>

        {isAdmin && (
          <button
            type="button"
            onClick={() => {
              setActionError(null);
              setEditingProduct(null);
              setFormOpen(true);
            }}
            className="rounded-lg bg-[var(--color-accent)] px-4 py-2 text-sm font-semibold text-slate-950 hover:opacity-90 focus-visible:outline-2 focus-visible:outline-[var(--color-accent)]"
          >
            New product
          </button>
        )}
      </div>

      <div className="mt-6 flex flex-wrap items-end gap-4 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4">
        <div className="min-w-[220px] flex-1">
          <label htmlFor="products-search" className="block text-xs font-medium text-[var(--color-text-muted)]">
            Search products
          </label>
          <input
            id="products-search"
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Name or SKU…"
            className="mt-1 w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-sm focus:border-[var(--color-accent)] focus:outline-none"
          />
        </div>

        <div className="w-56">
          <label htmlFor="products-category" className="block text-xs font-medium text-[var(--color-text-muted)]">
            Category
          </label>
          <select
            id="products-category"
            value={categoryId}
            onChange={(e) => updateParam("categoryId", e.target.value || null)}
            className="mt-1 w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-sm focus:border-[var(--color-accent)] focus:outline-none"
          >
            <option value="">All categories</option>
            {categories.map((cat) => (
              <option key={cat.id} value={cat.id}>
                {cat.name}
              </option>
            ))}
          </select>
        </div>

        {isAdmin && (
          <label className="flex cursor-pointer items-center gap-2 pb-2 text-sm">
            <input
              type="checkbox"
              checked={includeInactive}
              onChange={(e) =>
                updateParam("includeInactive", e.target.checked ? "true" : null)
              }
              className="h-4 w-4 accent-[var(--color-accent)]"
            />
            <span>Show inactive</span>
          </label>
        )}
      </div>

      {actionError && (
        <div className="mt-4">
          <ErrorState message={actionError} />
        </div>
      )}

      <div className="mt-6">
        {productsQuery.isLoading ? (
          <LoadingState message="Loading products…" />
        ) : productsQuery.isError ? (
          <ErrorState
            message={
              productsQuery.error instanceof Error
                ? productsQuery.error.message
                : "Failed to load products."
            }
            onRetry={() => void productsQuery.refetch()}
          />
        ) : products.length === 0 ? (
          <EmptyState
            title="No products found"
            description="Try adjusting your search or category filter."
          />
        ) : (
          <>
            <div className="overflow-x-auto rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)]">
              <table className="w-full border-collapse text-left text-sm">
                <caption className="sr-only">Products catalog</caption>
                <thead className="border-b border-[var(--color-border)] bg-[var(--color-surface-elevated)] text-xs uppercase text-[var(--color-text-muted)]">
                  <tr>
                    <th scope="col" className="px-4 py-3">
                      Product
                    </th>
                    <th scope="col" className="px-4 py-3">
                      SKU
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Category
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Price
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Stock
                    </th>
                    {isAdmin && (
                      <th scope="col" className="px-4 py-3 text-right">
                        Actions
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border)]">
                  {products.map((product) => (
                    <tr
                      key={product.id}
                      className={product.isActive ? "" : "opacity-60"}
                    >
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          {isSafeHttpUrl(product.imageUrl) && (
                            <img
                              src={product.imageUrl!}
                              alt=""
                              className="h-9 w-9 rounded object-cover"
                            />
                          )}
                          <div>
                            <div className="font-medium">{product.name}</div>
                            {!product.isActive && (
                              <span className="mt-0.5 inline-block rounded bg-[var(--color-danger)]/20 px-1.5 py-0.5 text-[11px] font-medium text-[var(--color-danger)]">
                                Inactive
                              </span>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-[var(--color-text-muted)]">
                        {product.sku}
                      </td>
                      <td className="px-4 py-3">{product.category.name}</td>
                      <td className="px-4 py-3 font-medium">
                        {formatPaiseToInr(product.pricePaise)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <span>{product.stockQuantity}</span>
                          {product.stockQuantity === 0 ? (
                            <span className="rounded bg-[var(--color-danger)]/20 px-2 py-0.5 text-xs font-medium text-[var(--color-danger)]">
                              Out of stock
                            </span>
                          ) : product.stockQuantity <= 10 ? (
                            <span className="rounded bg-[var(--color-warning)]/20 px-2 py-0.5 text-xs font-medium text-[var(--color-warning)]">
                              Low stock
                            </span>
                          ) : null}
                        </div>
                      </td>
                      {isAdmin && (
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setActionError(null);
                                setEditingProduct(product);
                                setFormOpen(true);
                              }}
                              className="rounded border border-[var(--color-border)] px-2.5 py-1 text-xs font-medium hover:border-[var(--color-accent)]"
                            >
                              Edit
                            </button>
                            {product.isActive ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setActionError(null);
                                  setDeactivatingProduct(product);
                                }}
                                className="rounded border border-[var(--color-danger)]/40 px-2.5 py-1 text-xs font-medium text-[var(--color-danger)] hover:bg-[var(--color-danger)]/10"
                              >
                                Deactivate
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={async () => {
                                  setActionError(null);
                                  try {
                                    await updateMutation.mutateAsync({
                                      id: product.id,
                                      payload: { isActive: true },
                                    });
                                  } catch (err) {
                                    setActionError(
                                      err instanceof ApiError
                                        ? err.message
                                        : "Failed to reactivate product.",
                                    );
                                  }
                                }}
                                className="rounded border border-[var(--color-success)]/40 px-2.5 py-1 text-xs font-medium text-[var(--color-success)] hover:bg-[var(--color-success)]/10"
                              >
                                Reactivate
                              </button>
                            )}
                          </div>
                        </td>
                      )}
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

      {formOpen && (
        <ProductFormDialog
          key={editingProduct?.id ?? "new"}
          open={formOpen}
          onClose={() => {
            setFormOpen(false);
            setEditingProduct(null);
          }}
          categories={categories}
          product={editingProduct}
          isPending={createMutation.isPending || updateMutation.isPending}
          onSubmit={async (payload) => {
            if (editingProduct) {
              await updateMutation.mutateAsync({
                id: editingProduct.id,
                payload: payload as UpdateProductPayload,
              });
            } else {
              await createMutation.mutateAsync(payload as CreateProductPayload);
            }
          }}
        />
      )}

      <ConfirmDialog
        open={deactivatingProduct !== null}
        onClose={() => setDeactivatingProduct(null)}
        onConfirm={() => {
          if (deactivatingProduct) {
            deactivateMutation.mutate(deactivatingProduct.id);
          }
        }}
        title="Deactivate product"
        message={`Are you sure you want to deactivate "${deactivatingProduct?.name ?? ""}"? It will be hidden from active catalog views.`}
        confirmLabel="Deactivate"
        isPending={deactivateMutation.isPending}
      />
    </section>
  );
}
