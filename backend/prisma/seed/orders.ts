import {
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
} from "../../src/generated/prisma/enums.js";
import { BEHAVIOUR_SPECS, getSeasonalCategoryLift } from "./behaviour.js";
import type { SeededProduct } from "./catalog.js";
import {
  DAY_MS,
  IST_OFFSET_MS,
  pickWeighted,
  randInt,
  SEED_BATCH_SIZE,
  type DbClient,
  type SeedConfig,
} from "./config.js";
import { deterministicUuid, type PlannedCustomer } from "./customers.js";

export interface GeneratedOrderRecord {
  id: string;
  orderNumber: string;
  customerId: string;
  status: OrderStatus;
  subtotalPaise: number;
  discountPaise: number;
  totalPaise: number;
  paymentMethod: PaymentMethod;
  shippingState: string;
  placedAt: Date;
  createdAt: Date;
  updatedAt: Date;
  isSynthetic: boolean;
}

export interface GeneratedOrderItemRecord {
  id: string;
  orderId: string;
  productId: string;
  quantity: number;
  unitPricePaise: number;
  lineTotalPaise: number;
}

export interface GeneratedPaymentRecord {
  id: string;
  orderId: string;
  method: PaymentMethod;
  status: PaymentStatus;
  amountPaise: number;
  paidAt: Date | null;
}

const PAYMENT_METHOD_WEIGHTS: readonly { value: PaymentMethod; weight: number }[] = [
  { value: PaymentMethod.UPI, weight: 45 },
  { value: PaymentMethod.CARD, weight: 25 },
  { value: PaymentMethod.COD, weight: 20 },
  { value: PaymentMethod.NET_BANKING, weight: 10 },
];

const RECENT_ORDER_STATUS_WEIGHTS: readonly { value: OrderStatus; weight: number }[] = [
  { value: OrderStatus.PENDING, weight: 25 },
  { value: OrderStatus.CONFIRMED, weight: 30 },
  { value: OrderStatus.PROCESSING, weight: 25 },
  { value: OrderStatus.SHIPPED, weight: 20 },
];

// Realistic Indian e-commerce IST hour-of-day weights (0..23)
const IST_HOUR_WEIGHTS: readonly { value: number; weight: number }[] = [
  { value: 0, weight: 2 },
  { value: 1, weight: 1 },
  { value: 2, weight: 1 },
  { value: 3, weight: 1 },
  { value: 4, weight: 1 },
  { value: 5, weight: 1 },
  { value: 6, weight: 2 },
  { value: 7, weight: 3 },
  { value: 8, weight: 5 },
  { value: 9, weight: 7 },
  { value: 10, weight: 9 },
  { value: 11, weight: 10 },
  { value: 12, weight: 11 },
  { value: 13, weight: 10 },
  { value: 14, weight: 9 },
  { value: 15, weight: 8 },
  { value: 16, weight: 8 },
  { value: 17, weight: 9 },
  { value: 18, weight: 11 },
  { value: 19, weight: 13 },
  { value: 20, weight: 15 },
  { value: 21, weight: 15 },
  { value: 22, weight: 12 },
  { value: 23, weight: 6 },
];

function applyIstTimeOfDay(
  rng: () => number,
  baseMs: number,
  minMs: number,
  maxMs: number,
): number {
  const ist = new Date(baseMs + IST_OFFSET_MS);
  const hour = pickWeighted(rng, IST_HOUR_WEIGHTS);
  const minute = randInt(rng, 0, 59);
  const second = randInt(rng, 0, 59);
  ist.setUTCHours(hour, minute, second, 0);
  const utcMs = ist.getTime() - IST_OFFSET_MS;
  return Math.max(minMs, Math.min(maxMs, utcMs));
}

function pickProductForOrder(
  rng: () => number,
  products: readonly SeededProduct[],
  preferredCategories: readonly string[],
  istMonth: number,
  alreadyPicked: ReadonlySet<string>,
): SeededProduct | null {
  const usePreferred =
    preferredCategories.length > 0 && rng() < 0.7;

  let pool = products.filter(
    (p) =>
      !alreadyPicked.has(p.id) &&
      (!usePreferred || preferredCategories.includes(p.categorySlug)),
  );

  if (pool.length === 0) {
    pool = products.filter((p) => !alreadyPicked.has(p.id));
  }
  if (pool.length === 0) {
    return null;
  }

  const weighted = pool.map((p) => ({
    value: p,
    weight: p.popularityWeight * getSeasonalCategoryLift(p.categorySlug, istMonth),
  }));

  return pickWeighted(rng, weighted);
}

export async function allocateOrderNumbers(
  db: DbClient,
  count: number,
): Promise<string[]> {
  if (count <= 0) {
    return [];
  }
  const rows = await db.$queryRaw<Array<{ val: bigint }>>`
    SELECT nextval('order_number_seq') AS val
    FROM generate_series(1, ${count})
  `;
  return rows.map((r) => `ORD-${String(r.val).padStart(6, "0")}`);
}

export function generateOrdersForCustomers(
  config: SeedConfig,
  customers: PlannedCustomer[],
  products: SeededProduct[],
  rng: () => number,
): {
  orders: GeneratedOrderRecord[];
  orderItems: GeneratedOrderItemRecord[];
  payments: GeneratedPaymentRecord[];
} {
  const orders: GeneratedOrderRecord[] = [];
  const orderItems: GeneratedOrderItemRecord[] = [];
  const payments: GeneratedPaymentRecord[] = [];

  const startMs = config.startDate.getTime();
  const endMs = config.endDate.getTime();
  const sevenDaysAgoMs = endMs - 7 * DAY_MS;

  for (const customer of customers) {
    if (!customer.hasOrders) {
      continue;
    }

    const spec = BEHAVIOUR_SPECS[customer.archetype];
    const maxHistoryDays = Math.max(0, Math.floor((endMs - startMs) / DAY_MS));
    const minWindowDays = Math.min(spec.lastOrderWindowDays[0], maxHistoryDays);
    const maxWindowDays = Math.min(
      spec.lastOrderWindowDays[1] ?? maxHistoryDays,
      maxHistoryDays,
    );

    const windowMaxMs = endMs - minWindowDays * DAY_MS;
    const windowMinMs = Math.max(startMs, endMs - maxWindowDays * DAY_MS);

    const rawLastMs =
      windowMaxMs <= windowMinMs
        ? windowMaxMs
        : windowMinMs + Math.floor(rng() * (windowMaxMs - windowMinMs + 1));
    const lastOrderMs = applyIstTimeOfDay(
      rng,
      rawLastMs,
      windowMinMs,
      windowMaxMs,
    );

    const targetOrderCount = randInt(
      rng,
      spec.orderCountRange[0],
      spec.orderCountRange[1],
    );

    const timestamps: number[] = [lastOrderMs];
    let cursorMs = lastOrderMs;
    for (let k = 1; k < targetOrderCount; k++) {
      const gapDays = randInt(rng, spec.gapDaysRange[0], spec.gapDaysRange[1]);
      const candidateMs = cursorMs - gapDays * DAY_MS;
      if (candidateMs < startMs) {
        break;
      }
      const adjustedMs = applyIstTimeOfDay(
        rng,
        candidateMs,
        startMs,
        cursorMs - 60_000,
      );
      timestamps.push(adjustedMs);
      cursorMs = adjustedMs;
    }

    timestamps.sort((a, b) => a - b);

    // signupDate equals the first order's placedAt
    customer.signupDate = new Date(timestamps[0]);

    for (const placedMs of timestamps) {
      const placedAt = new Date(Math.min(placedMs, endMs));
      const istMonth = new Date(placedAt.getTime() + IST_OFFSET_MS).getUTCMonth();
      const orderId = deterministicUuid(rng);

      const itemCount = randInt(
        rng,
        spec.itemsPerOrderRange[0],
        spec.itemsPerOrderRange[1],
      );

      const pickedIds = new Set<string>();
      let subtotalPaise = 0;

      for (let i = 0; i < Math.min(itemCount, products.length); i++) {
        const product = pickProductForOrder(
          rng,
          products,
          customer.preferredCategories,
          istMonth,
          pickedIds,
        );
        if (!product) {
          break;
        }
        pickedIds.add(product.id);

        const quantity = randInt(
          rng,
          spec.quantityPerItemRange[0],
          spec.quantityPerItemRange[1],
        );
        const lineTotalPaise = product.pricePaise * quantity;
        subtotalPaise += lineTotalPaise;

        orderItems.push({
          id: deterministicUuid(rng),
          orderId,
          productId: product.id,
          quantity,
          unitPricePaise: product.pricePaise,
          lineTotalPaise,
        });
      }

      const paymentMethod = pickWeighted(rng, PAYMENT_METHOD_WEIGHTS);
      let status: OrderStatus;
      let paymentStatus: PaymentStatus;
      let paidAt: Date | null;

      if (placedAt.getTime() < sevenDaysAgoMs) {
        // Older than 7 days: ~94% DELIVERED, ~6% CANCELLED
        if (rng() < 0.94) {
          status = OrderStatus.DELIVERED;
          paymentStatus = PaymentStatus.PAID;
          if (paymentMethod === PaymentMethod.COD) {
            const deliveryMs = Math.min(
              endMs,
              placedAt.getTime() + randInt(rng, 2, 5) * DAY_MS,
            );
            paidAt = new Date(deliveryMs);
          } else {
            paidAt = placedAt;
          }
        } else {
          status = OrderStatus.CANCELLED;
          if (paymentMethod === PaymentMethod.COD) {
            paymentStatus = PaymentStatus.FAILED;
          } else {
            paymentStatus =
              rng() < 0.5 ? PaymentStatus.FAILED : PaymentStatus.REFUNDED;
          }
          paidAt = null;
        }
      } else {
        // Last 7 days: PENDING, CONFIRMED, PROCESSING, or SHIPPED
        status = pickWeighted(rng, RECENT_ORDER_STATUS_WEIGHTS);
        if (
          status === OrderStatus.PENDING ||
          paymentMethod === PaymentMethod.COD
        ) {
          paymentStatus = PaymentStatus.PENDING;
          paidAt = null;
        } else {
          paymentStatus = PaymentStatus.PAID;
          paidAt = placedAt;
        }
      }

      orders.push({
        id: orderId,
        orderNumber: "", // populated from order_number_seq before insert
        customerId: customer.id,
        status,
        subtotalPaise,
        discountPaise: 0,
        totalPaise: subtotalPaise,
        paymentMethod,
        shippingState: customer.state,
        placedAt,
        createdAt: placedAt,
        updatedAt: placedAt,
        isSynthetic: true,
      });

      payments.push({
        id: deterministicUuid(rng),
        orderId,
        method: paymentMethod,
        status: paymentStatus,
        amountPaise: subtotalPaise,
        paidAt,
      });
    }
  }

  return { orders, orderItems, payments };
}

export async function insertInBatches<T>(
  rows: readonly T[],
  batchSize: number,
  insertFn: (batch: T[]) => Promise<unknown>,
): Promise<void> {
  for (let i = 0; i < rows.length; i += batchSize) {
    const batch = rows.slice(i, i + batchSize);
    await insertFn(batch);
  }
}

export async function clearSyntheticData(db: DbClient): Promise<void> {
  await db.payment.deleteMany({
    where: { order: { isSynthetic: true } },
  });
  await db.orderItem.deleteMany({
    where: { order: { isSynthetic: true } },
  });
  await db.order.deleteMany({
    where: { isSynthetic: true },
  });
  await db.customer.deleteMany({
    where: { isSynthetic: true },
  });
}

export async function persistCustomersAndOrders(
  db: DbClient,
  customers: PlannedCustomer[],
  orders: GeneratedOrderRecord[],
  orderItems: GeneratedOrderItemRecord[],
  payments: GeneratedPaymentRecord[],
): Promise<void> {
  await insertInBatches(customers, SEED_BATCH_SIZE, (batch) =>
    db.customer.createMany({
      data: batch.map((c) => ({
        id: c.id,
        customerCode: c.customerCode,
        userId: c.userId,
        name: c.name,
        email: c.email,
        phone: c.phone,
        city: c.city,
        state: c.state,
        signupDate: c.signupDate,
        isActive: true,
        isSynthetic: true,
      })),
    }),
  );

  await insertInBatches(orders, SEED_BATCH_SIZE, (batch) =>
    db.order.createMany({ data: batch }),
  );

  await insertInBatches(orderItems, SEED_BATCH_SIZE, (batch) =>
    db.orderItem.createMany({ data: batch }),
  );

  await insertInBatches(payments, SEED_BATCH_SIZE, (batch) =>
    db.payment.createMany({ data: batch }),
  );
}
