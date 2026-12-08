import {
  OrderStatus,
  PaymentStatus,
  Prisma,
  Role,
  type PrismaClient,
} from "../../generated/prisma/client.js";
import { AppError } from "../../lib/errors.js";
import type { AuthenticatedUser } from "../../middleware/auth.js";
import {
  MAX_ORDER_ITEM_QUANTITY,
  type CreateOrderInput,
  type ListOrdersQuery,
} from "./schemas.js";

const orderSelect = {
  id: true,
  orderNumber: true,
  customerId: true,
  status: true,
  subtotalPaise: true,
  discountPaise: true,
  totalPaise: true,
  paymentMethod: true,
  shippingState: true,
  placedAt: true,
  isSynthetic: true,
  createdAt: true,
  updatedAt: true,
  customer: {
    select: {
      id: true,
      customerCode: true,
      name: true,
      userId: true,
    },
  },
  items: {
    select: {
      id: true,
      productId: true,
      quantity: true,
      unitPricePaise: true,
      lineTotalPaise: true,
      product: {
        select: {
          id: true,
          name: true,
          sku: true,
        },
      },
    },
    orderBy: {
      id: "asc",
    },
  },
  payment: {
    select: {
      id: true,
      method: true,
      status: true,
      amountPaise: true,
      paidAt: true,
    },
  },
} satisfies Prisma.OrderSelect;

type OrderRecord = Prisma.OrderGetPayload<{ select: typeof orderSelect }>;

export interface OrderItemResponse {
  id: string;
  productId: string;
  quantity: number;
  unitPricePaise: number;
  lineTotalPaise: number;
  product: {
    id: string;
    name: string;
    sku: string;
  };
}

export interface OrderPaymentResponse {
  id: string;
  method: string;
  status: PaymentStatus;
  amountPaise: number;
  paidAt: Date | null;
}

export interface OrderResponse {
  id: string;
  orderNumber: string;
  customerId: string;
  customer: {
    id: string;
    customerCode: string;
    name: string;
  };
  status: OrderStatus;
  subtotalPaise: number;
  discountPaise: number;
  totalPaise: number;
  paymentMethod: string;
  shippingState: string;
  placedAt: Date;
  isSynthetic: boolean;
  createdAt: Date;
  updatedAt: Date;
  items: OrderItemResponse[];
  payment: OrderPaymentResponse | null;
}

export function mapOrder(order: OrderRecord): OrderResponse {
  return {
    id: order.id,
    orderNumber: order.orderNumber,
    customerId: order.customerId,
    customer: {
      id: order.customer.id,
      customerCode: order.customer.customerCode,
      name: order.customer.name,
    },
    status: order.status,
    subtotalPaise: order.subtotalPaise,
    discountPaise: order.discountPaise,
    totalPaise: order.totalPaise,
    paymentMethod: order.paymentMethod,
    shippingState: order.shippingState,
    placedAt: order.placedAt,
    isSynthetic: order.isSynthetic,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
    items: order.items.map((item) => ({
      id: item.id,
      productId: item.productId,
      quantity: item.quantity,
      unitPricePaise: item.unitPricePaise,
      lineTotalPaise: item.lineTotalPaise,
      product: {
        id: item.product.id,
        name: item.product.name,
        sku: item.product.sku,
      },
    })),
    payment: order.payment
      ? {
          id: order.payment.id,
          method: order.payment.method,
          status: order.payment.status,
          amountPaise: order.payment.amountPaise,
          paidAt: order.payment.paidAt,
        }
      : null,
  };
}

function mergeOrderItems(
  items: CreateOrderInput["items"],
): Array<{ productId: string; quantity: number }> {
  const merged = new Map<string, number>();
  for (const item of items) {
    merged.set(item.productId, (merged.get(item.productId) ?? 0) + item.quantity);
  }

  const result: Array<{ productId: string; quantity: number }> = [];
  for (const [productId, quantity] of merged.entries()) {
    if (quantity > MAX_ORDER_ITEM_QUANTITY) {
      throw new AppError(
        400,
        "VALIDATION_ERROR",
        `Combined quantity for product ${productId} cannot exceed ${MAX_ORDER_ITEM_QUANTITY}`,
      );
    }
    result.push({ productId, quantity });
  }

  // Deterministic order prevents lock-order deadlocks under concurrent orders
  result.sort((a, b) => a.productId.localeCompare(b.productId));
  return result;
}

async function resolveTargetCustomerId(
  prisma: PrismaClient,
  inputCustomerId: string | undefined,
  actor: AuthenticatedUser,
): Promise<string> {
  if (actor.role === Role.CUSTOMER) {
    const customer = await prisma.customer.findUnique({
      where: { userId: actor.id },
      select: { id: true, isActive: true },
    });
    if (!customer) {
      throw new AppError(404, "NOT_FOUND", "Customer profile not found");
    }
    if (inputCustomerId !== undefined && inputCustomerId !== customer.id) {
      throw new AppError(
        403,
        "FORBIDDEN",
        "Customers can only place orders for themselves",
      );
    }
    if (!customer.isActive) {
      throw new AppError(
        403,
        "FORBIDDEN",
        "Inactive customers cannot place orders",
      );
    }
    return customer.id;
  }

  if (!inputCustomerId) {
    throw new AppError(
      400,
      "VALIDATION_ERROR",
      "customerId is required when placing an order as admin",
    );
  }

  const customer = await prisma.customer.findUnique({
    where: { id: inputCustomerId },
    select: { id: true, isActive: true },
  });
  if (!customer) {
    throw new AppError(404, "NOT_FOUND", "Customer not found");
  }
  if (!customer.isActive) {
    throw new AppError(
      403,
      "FORBIDDEN",
      "Inactive customers cannot place orders",
    );
  }
  return customer.id;
}

export async function createOrder(
  prisma: PrismaClient,
  input: CreateOrderInput,
  actor: AuthenticatedUser,
): Promise<OrderResponse> {
  const customerId = await resolveTargetCustomerId(
    prisma,
    input.customerId,
    actor,
  );
  const mergedItems = mergeOrderItems(input.items);
  const productIds = mergedItems.map((item) => item.productId);

  const createdOrder = await prisma.$transaction(async (tx) => {
    const products = await tx.product.findMany({
      where: { id: { in: productIds } },
      select: {
        id: true,
        pricePaise: true,
        isActive: true,
      },
    });

    if (products.length !== productIds.length) {
      throw new AppError(
        404,
        "NOT_FOUND",
        "One or more products were not found",
      );
    }

    const inactiveProductIds = products
      .filter((p) => !p.isActive)
      .map((p) => p.id);
    if (inactiveProductIds.length > 0) {
      throw new AppError(
        400,
        "BAD_REQUEST",
        "Inactive products cannot be ordered",
        { productIds: inactiveProductIds },
      );
    }

    const productPriceById = new Map(
      products.map((p) => [p.id, p.pricePaise]),
    );

    const insufficientProductIds: string[] = [];
    for (const item of mergedItems) {
      const updated = await tx.product.updateMany({
        where: {
          id: item.productId,
          isActive: true,
          stockQuantity: { gte: item.quantity },
        },
        data: {
          stockQuantity: { decrement: item.quantity },
        },
      });
      if (updated.count !== 1) {
        insufficientProductIds.push(item.productId);
      }
    }

    if (insufficientProductIds.length > 0) {
      throw new AppError(
        409,
        "CONFLICT",
        "Insufficient stock for one or more products",
        { productIds: insufficientProductIds },
      );
    }

    const seqRows = await tx.$queryRaw<Array<{ nextval: bigint }>>`
      SELECT nextval('order_number_seq')
    `;
    const nextVal = seqRows[0]?.nextval;
    if (nextVal === undefined) {
      throw new Error("Failed to generate order number sequence");
    }
    const orderNumber = `ORD-${String(nextVal).padStart(6, "0")}`;

    let subtotalPaise = 0;
    const itemCreates = mergedItems.map((item) => {
      const unitPricePaise = productPriceById.get(item.productId)!;
      const lineTotalPaise = unitPricePaise * item.quantity;
      subtotalPaise += lineTotalPaise;
      return {
        productId: item.productId,
        quantity: item.quantity,
        unitPricePaise,
        lineTotalPaise,
      };
    });

    const discountPaise = 0;
    const totalPaise = subtotalPaise;
    const placedAt = new Date();

    return tx.order.create({
      data: {
        orderNumber,
        customerId,
        status: OrderStatus.PENDING,
        subtotalPaise,
        discountPaise,
        totalPaise,
        paymentMethod: input.paymentMethod,
        shippingState: input.shippingState,
        placedAt,
        isSynthetic: false,
        items: {
          create: itemCreates,
        },
        payment: {
          create: {
            method: input.paymentMethod,
            status: PaymentStatus.PENDING,
            amountPaise: totalPaise,
          },
        },
      },
      select: orderSelect,
    });
  });

  return mapOrder(createdOrder);
}

export async function listOrders(
  prisma: PrismaClient,
  query: ListOrdersQuery,
  actor: AuthenticatedUser,
): Promise<{
  data: OrderResponse[];
  meta: { page: number; pageSize: number; total: number };
}> {
  const where: Prisma.OrderWhereInput = {};

  if (actor.role === Role.CUSTOMER) {
    const customer = await prisma.customer.findUnique({
      where: { userId: actor.id },
      select: { id: true },
    });
    if (!customer) {
      return {
        data: [],
        meta: { page: query.page, pageSize: query.pageSize, total: 0 },
      };
    }
    where.customerId = customer.id;
  }

  if (query.status) {
    where.status = query.status;
  }

  if (query.from || query.to) {
    where.placedAt = {
      ...(query.from ? { gte: query.from } : {}),
      ...(query.to ? { lte: query.to } : {}),
    };
  }

  if (query.search) {
    where.OR = [
      { orderNumber: { contains: query.search, mode: "insensitive" } },
      { customer: { name: { contains: query.search, mode: "insensitive" } } },
    ];
  }

  const skip = (query.page - 1) * query.pageSize;

  const [orders, total] = await Promise.all([
    prisma.order.findMany({
      where,
      select: orderSelect,
      orderBy: [{ placedAt: "desc" }, { id: "desc" }],
      skip,
      take: query.pageSize,
    }),
    prisma.order.count({ where }),
  ]);

  return {
    data: orders.map(mapOrder),
    meta: {
      page: query.page,
      pageSize: query.pageSize,
      total,
    },
  };
}

export async function getOrderById(
  prisma: PrismaClient,
  id: string,
  actor: AuthenticatedUser,
): Promise<OrderResponse> {
  const order = await prisma.order.findUnique({
    where: { id },
    select: orderSelect,
  });

  if (!order) {
    throw new AppError(404, "NOT_FOUND", "Order not found");
  }

  if (actor.role === Role.CUSTOMER && order.customer.userId !== actor.id) {
    throw new AppError(404, "NOT_FOUND", "Order not found");
  }

  return mapOrder(order);
}
