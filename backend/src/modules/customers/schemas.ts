import { z } from "zod";

export const CUSTOMER_SORT_FIELDS = [
  "name",
  "signupDate",
  "totalSpentPaise",
  "orderCount",
  "lastOrderAt",
] as const;

const booleanQueryParam = z
  .enum(["true", "false"])
  .transform((val) => val === "true");

export const customerIdParamSchema = z
  .object({
    id: z.string().uuid("Invalid customer ID"),
  })
  .strict();

export const listCustomersQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
    sortBy: z.enum(CUSTOMER_SORT_FIELDS).default("signupDate"),
    sortOrder: z.enum(["asc", "desc"]).default("desc"),
    search: z
      .string()
      .trim()
      .max(100, "Search query must be at most 100 characters")
      .optional(),
    isActive: booleanQueryParam.optional(),
  })
  .strict();

export const customerOrdersQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();

export type CustomerSortField = (typeof CUSTOMER_SORT_FIELDS)[number];
export type ListCustomersQuery = z.infer<typeof listCustomersQuerySchema>;
export type CustomerOrdersQuery = z.infer<typeof customerOrdersQuerySchema>;
