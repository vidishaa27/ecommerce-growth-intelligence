import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ConfirmDialog, Dialog } from "../../components/Dialog";
import { ErrorState, LoadingState } from "../../components/StateFeedback";
import { ApiError, apiFetch } from "../../lib/api";
import { formatDateIst, formatPaiseToInr } from "../../lib/format";
import { useAuthStore } from "../../stores/authStore";
import {
  ORDER_TRANSITIONS,
  type ApiSuccessResponse,
  type CustomerDetail,
  type Order,
  type OrderStatus,
} from "../../types/api";

interface OrderDetailDialogProps {
  orderId: string | null;
  onClose: () => void;
}

export function OrderDetailDialog({ orderId, onClose }: OrderDetailDialogProps) {
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const isAdmin =
    user?.role === "SUPER_ADMIN" || user?.role === "STORE_ADMIN";

  const [selectedNextStatus, setSelectedNextStatus] = useState<string>("");
  const [confirmCancelOpen, setConfirmCancelOpen] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);

  const orderQuery = useQuery({
    queryKey: ["orders", "detail", orderId],
    enabled: Boolean(orderId),
    queryFn: () =>
      apiFetch<ApiSuccessResponse<Order>>(`/api/orders/${orderId}`),
  });

  const order = orderQuery.data?.data;

  const customerFallbackQuery = useQuery({
    queryKey: ["customers", "detail", order?.customerId],
    enabled: Boolean(order && !order.customer.name),
    queryFn: () =>
      apiFetch<ApiSuccessResponse<CustomerDetail>>(
        `/api/customers/${order!.customerId}`,
      ),
  });

  const statusMutation = useMutation({
    mutationFn: (nextStatus: OrderStatus) =>
      apiFetch<ApiSuccessResponse<Order>>(`/api/orders/${orderId}/status`, {
        method: "PUT",
        body: JSON.stringify({ status: nextStatus }),
      }),
    onSuccess: () => {
      setStatusError(null);
      setSelectedNextStatus("");
      setConfirmCancelOpen(false);
      void queryClient.invalidateQueries({ queryKey: ["orders"] });
    },
    onError: (err) => {
      setConfirmCancelOpen(false);
      if (err instanceof ApiError && err.status === 409) {
        setStatusError(
          err.message || "Order status changed concurrently. Refetched latest state.",
        );
        void queryClient.invalidateQueries({ queryKey: ["orders"] });
        void orderQuery.refetch();
      } else {
        setStatusError(
          err instanceof ApiError ? err.message : "Failed to update order status.",
        );
      }
    },
  });

  const nextStatuses = order ? ORDER_TRANSITIONS[order.status] : [];
  const customerDisplay =
    order?.customer.name ??
    customerFallbackQuery.data?.data.name ??
    order?.customer.customerCode ??
    "—";

  return (
    <>
      <Dialog
        open={Boolean(orderId)}
        onClose={() => {
          setStatusError(null);
          setSelectedNextStatus("");
          onClose();
        }}
        title={order ? `Order ${order.orderNumber}` : "Order Details"}
        titleId="order-detail-title"
      >
        {orderQuery.isLoading ? (
          <LoadingState message="Loading order details…" />
        ) : orderQuery.isError || !order ? (
          <ErrorState
            message={
              orderQuery.error instanceof Error
                ? orderQuery.error.message
                : "Failed to load order details."
            }
            onRetry={() => void orderQuery.refetch()}
          />
        ) : (
          <div className="space-y-5 text-sm">
            {statusError && (
              <div
                role="alert"
                className="rounded-lg border border-[var(--color-danger)]/40 bg-[var(--color-danger)]/10 px-3.5 py-2.5 text-sm text-[var(--color-danger)]"
              >
                {statusError}
              </div>
            )}

            <dl className="grid grid-cols-2 gap-3 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] p-4">
              <div>
                <dt className="text-xs text-[var(--color-text-muted)]">Customer</dt>
                <dd className="mt-0.5 font-medium">{customerDisplay}</dd>
              </div>
              <div>
                <dt className="text-xs text-[var(--color-text-muted)]">Status</dt>
                <dd className="mt-0.5 font-semibold text-[var(--color-accent)]">
                  {order.status}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[var(--color-text-muted)]">Placed At</dt>
                <dd className="mt-0.5 text-xs">{formatDateIst(order.placedAt)}</dd>
              </div>
              <div>
                <dt className="text-xs text-[var(--color-text-muted)]">
                  Shipping State
                </dt>
                <dd className="mt-0.5">{order.shippingState}</dd>
              </div>
              <div>
                <dt className="text-xs text-[var(--color-text-muted)]">Payment</dt>
                <dd className="mt-0.5">
                  {order.paymentMethod} ({order.payment?.status ?? "—"})
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[var(--color-text-muted)]">Total</dt>
                <dd className="mt-0.5 font-semibold">
                  {formatPaiseToInr(order.totalPaise)}
                </dd>
              </div>
            </dl>

            {isAdmin && nextStatuses.length > 0 && (
              <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] p-4">
                <label
                  htmlFor="order-next-status"
                  className="block text-xs font-medium text-[var(--color-text-muted)]"
                >
                  Update status
                </label>
                <div className="mt-2 flex items-center gap-3">
                  <select
                    id="order-next-status"
                    value={selectedNextStatus}
                    onChange={(e) => setSelectedNextStatus(e.target.value)}
                    disabled={statusMutation.isPending}
                    className="flex-1 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-sm focus:border-[var(--color-accent)] focus:outline-none"
                  >
                    <option value="">Select next status…</option>
                    {nextStatuses.map((status) => (
                      <option key={status} value={status}>
                        {status}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={!selectedNextStatus || statusMutation.isPending}
                    onClick={() => {
                      if (!selectedNextStatus) {
                        return;
                      }
                      if (selectedNextStatus === "CANCELLED") {
                        setConfirmCancelOpen(true);
                      } else {
                        statusMutation.mutate(selectedNextStatus as OrderStatus);
                      }
                    }}
                    className="rounded-lg bg-[var(--color-accent)] px-4 py-2 text-sm font-semibold text-slate-950 hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {statusMutation.isPending ? "Updating…" : "Apply"}
                  </button>
                </div>
              </div>
            )}

            <div>
              <h3 className="text-xs font-semibold tracking-wide text-[var(--color-text-muted)] uppercase">
                Line Items
              </h3>
              <div className="mt-2 overflow-x-auto rounded-lg border border-[var(--color-border)]">
                <table className="w-full border-collapse text-left text-xs">
                  <caption className="sr-only">Order line items</caption>
                  <thead className="border-b border-[var(--color-border)] bg-[var(--color-surface-elevated)] text-[var(--color-text-muted)]">
                    <tr>
                      <th scope="col" className="px-3 py-2">
                        Item
                      </th>
                      <th scope="col" className="px-3 py-2">
                        Qty
                      </th>
                      <th scope="col" className="px-3 py-2">
                        Unit Price
                      </th>
                      <th scope="col" className="px-3 py-2 text-right">
                        Line Total
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--color-border)]">
                    {order.items.map((item) => (
                      <tr key={item.id}>
                        <td className="px-3 py-2">
                          <div className="font-medium">{item.product.name}</div>
                          <div className="font-mono text-[11px] text-[var(--color-text-muted)]">
                            {item.product.sku}
                          </div>
                        </td>
                        <td className="px-3 py-2">{item.quantity}</td>
                        <td className="px-3 py-2">
                          {formatPaiseToInr(item.unitPricePaise)}
                        </td>
                        <td className="px-3 py-2 text-right font-medium">
                          {formatPaiseToInr(item.lineTotalPaise)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </Dialog>

      <ConfirmDialog
        open={confirmCancelOpen}
        onClose={() => setConfirmCancelOpen(false)}
        onConfirm={() => statusMutation.mutate("CANCELLED")}
        title="Confirm order cancellation"
        message={`Are you sure you want to cancel order ${order?.orderNumber ?? ""}? Stock will be restored and payment status updated.`}
        confirmLabel="Confirm cancel"
        isPending={statusMutation.isPending}
      />
    </>
  );
}
