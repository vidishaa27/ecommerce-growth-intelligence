import { z } from "zod";

const MAX_INT32 = 2_147_483_647;
const SKU_REGEX = /^[A-Z0-9-]+$/;

export const PRODUCT_SORT_FIELDS = [
  "name",
  "pricePaise",
  "createdAt",
  "stockQuantity",
] as const;

const booleanQueryParam = z
  .enum(["true", "false"])
  .transform((val) => val === "true");

const httpUrlSchema = z
  .string()
  .trim()
  .max(2048, "imageUrl must be at most 2048 characters")
  .url("imageUrl must be a valid URL")
  .refine((val) => {
    try {
      const protocol = new URL(val).protocol;
      return protocol === "http:" || protocol === "https:";
    } catch {
      return false;
    }
  }, "imageUrl must use http or https protocol");

const skuSchema = z
  .string()
  .trim()
  .toUpperCase()
  .min(1, "SKU is required")
  .max(64, "SKU must be at most 64 characters")
  .regex(
    SKU_REGEX,
    "SKU must contain only uppercase letters, numbers, and hyphens",
  );

export const productIdParamSchema = z
  .object({
    id: z.string().uuid("Invalid product ID"),
  })
  .strict();

export const productDetailQuerySchema = z
  .object({
    includeInactive: booleanQueryParam.optional(),
  })
  .strict();

export const listProductsQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
    sortBy: z.enum(PRODUCT_SORT_FIELDS).default("createdAt"),
    sortOrder: z.enum(["asc", "desc"]).default("desc"),
    search: z
      .string()
      .trim()
      .max(100, "Search query must be at most 100 characters")
      .optional(),
    categoryId: z.string().uuid("Invalid categoryId").optional(),
    includeInactive: booleanQueryParam.optional(),
    lowStock: booleanQueryParam.optional(),
    lowStockThreshold: z.coerce
      .number()
      .int()
      .min(0)
      .max(MAX_INT32)
      .default(10),
    stockStatus: z.enum(["out"]).optional(),
  })
  .strict();

export const createProductSchema = z
  .object({
    sku: skuSchema,
    name: z
      .string()
      .trim()
      .min(1, "Product name is required")
      .max(200, "Product name must be at most 200 characters"),
    description: z
      .string()
      .trim()
      .max(5000, "Description must be at most 5000 characters")
      .default(""),
    categoryId: z.string().uuid("Invalid categoryId"),
    pricePaise: z
      .number()
      .int("pricePaise must be an integer")
      .min(0, "pricePaise cannot be negative")
      .max(MAX_INT32, `pricePaise cannot exceed ${MAX_INT32}`),
    costPricePaise: z
      .number()
      .int("costPricePaise must be an integer")
      .min(0, "costPricePaise cannot be negative")
      .max(MAX_INT32, `costPricePaise cannot exceed ${MAX_INT32}`),
    stockQuantity: z
      .number()
      .int("stockQuantity must be an integer")
      .min(0, "stockQuantity cannot be negative")
      .max(MAX_INT32, `stockQuantity cannot exceed ${MAX_INT32}`),
    imageUrl: httpUrlSchema.nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .strict();

export const updateProductSchema = z
  .object({
    sku: skuSchema.optional(),
    name: z
      .string()
      .trim()
      .min(1, "Product name cannot be empty")
      .max(200, "Product name must be at most 200 characters")
      .optional(),
    description: z
      .string()
      .trim()
      .max(5000, "Description must be at most 5000 characters")
      .optional(),
    categoryId: z.string().uuid("Invalid categoryId").optional(),
    pricePaise: z
      .number()
      .int("pricePaise must be an integer")
      .min(0, "pricePaise cannot be negative")
      .max(MAX_INT32, `pricePaise cannot exceed ${MAX_INT32}`)
      .optional(),
    costPricePaise: z
      .number()
      .int("costPricePaise must be an integer")
      .min(0, "costPricePaise cannot be negative")
      .max(MAX_INT32, `costPricePaise cannot exceed ${MAX_INT32}`)
      .optional(),
    stockQuantity: z
      .number()
      .int("stockQuantity must be an integer")
      .min(0, "stockQuantity cannot be negative")
      .max(MAX_INT32, `stockQuantity cannot exceed ${MAX_INT32}`)
      .optional(),
    imageUrl: httpUrlSchema.nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .strict()
  .refine(
    (data) => Object.values(data).some((value) => value !== undefined),
    "At least one field must be provided",
  );

export type ListProductsQuery = z.infer<typeof listProductsQuerySchema>;
export type ProductDetailQuery = z.infer<typeof productDetailQuerySchema>;
export type CreateProductInput = z.infer<typeof createProductSchema>;
export type UpdateProductInput = z.infer<typeof updateProductSchema>;
