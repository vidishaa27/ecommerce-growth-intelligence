import { z } from "zod";

const SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const categoryIdParamSchema = z
  .object({
    id: z.string().uuid("Invalid category ID"),
  })
  .strict();

export const createCategorySchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, "Category name is required")
      .max(100, "Category name must be at most 100 characters"),
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .min(1, "Slug cannot be empty")
      .max(120, "Slug must be at most 120 characters")
      .regex(
        SLUG_REGEX,
        "Slug must contain only lowercase letters, numbers, and hyphens",
      )
      .optional(),
  })
  .strict();

export const updateCategorySchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, "Category name cannot be empty")
      .max(100, "Category name must be at most 100 characters")
      .optional(),
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .min(1, "Slug cannot be empty")
      .max(120, "Slug must be at most 120 characters")
      .regex(
        SLUG_REGEX,
        "Slug must contain only lowercase letters, numbers, and hyphens",
      )
      .optional(),
  })
  .strict()
  .refine(
    (data) => data.name !== undefined || data.slug !== undefined,
    "At least one field (name or slug) must be provided",
  );

export type CreateCategoryInput = z.infer<typeof createCategorySchema>;
export type UpdateCategoryInput = z.infer<typeof updateCategorySchema>;
