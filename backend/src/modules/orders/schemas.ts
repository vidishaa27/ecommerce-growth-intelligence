import { z } from "zod";
import { OrderStatus, PaymentMethod } from "../../generated/prisma/enums.js";
import { INDIAN_STATES_AND_UTS } from "../../lib/constants.js";
import { dateQuerySchema } from "../../lib/dates.js";

export const MAX_ORDER_LINE_ITEMS = 50;
export const MAX_ORDER_ITEM_QUANTITY = 100;

export const orderItemInputSchema = z.object({
  productId: z.string().uuid("Invalid productId"),
  quantity: z
    .number()
    .int("Quantity must be an integer")
    .min(1, "Quantity must be at least 1")
    .max(
      MAX_ORDER_ITEM_QUANTITY,
      `Quantity cannot exceed ${MAX_ORDER_ITEM_QUANTITY} per line`,
    ),
});

export const createOrderSchema = z.object({
  items: z
    .array(orderItemInputSchema)
    .min(1, "Order must contain at least 1 item")
    .max(
      MAX_ORDER_LINE_ITEMS,
      `Order cannot exceed ${MAX_ORDER_LINE_ITEMS} line items`,
    ),
  paymentMethod: z.nativeEnum(PaymentMethod),
  shippingState: z.enum(INDIAN_STATES_AND_UTS),
  customerId: z.string().uuid("Invalid customerId").optional(),
});

export const orderIdParamSchema = z
  .object({
    id: z.string().uuid("Invalid order ID"),
  })
  .strict();

export const listOrdersQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
    status: z.nativeEnum(OrderStatus).optional(),
    from: dateQuerySchema("start").optional(),
    to: dateQuerySchema("end").optional(),
    search: z
      .string()
      .trim()
      .max(100, "Search query must be at most 100 characters")
      .optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.from && data.to && data.from.getTime() > data.to.getTime()) {
      ctx.addIssue({
        code: "custom",
        path: ["from"],
        message: "'from' date must not be after 'to' date",
      });
    }
  });

export const updateOrderStatusSchema = z
  .object({
    status: z.nativeEnum(OrderStatus),
  })
  .strict();

export type CreateOrderInput = z.infer<typeof createOrderSchema>;
export type ListOrdersQuery = z.infer<typeof listOrdersQuerySchema>;
export type UpdateOrderStatusInput = z.infer<typeof updateOrderStatusSchema>;
