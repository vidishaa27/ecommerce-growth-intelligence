import { Prisma, type Category, type PrismaClient } from "../../generated/prisma/client.js";
import { bumpAnalyticsCacheVersion } from "../../lib/cache.js";
import { AppError } from "../../lib/errors.js";
import type { CreateCategoryInput, UpdateCategoryInput } from "./schemas.js";

export interface CategoryResponse {
  id: string;
  name: string;
  slug: string;
}

export function mapCategory(category: Category): CategoryResponse {
  return {
    id: category.id,
    name: category.name,
    slug: category.slug,
  };
}

function generateSlug(name: string): string {
  const slug = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  if (!slug) {
    throw new AppError(
      400,
      "VALIDATION_ERROR",
      "Unable to generate a valid slug from category name; provide a slug explicitly",
    );
  }

  return slug;
}

function handleCategoryUniqueError(err: unknown): never {
  if (
    err instanceof Prisma.PrismaClientKnownRequestError &&
    err.code === "P2002"
  ) {
    const target = JSON.stringify(err.meta ?? {}).toLowerCase();
    if (target.includes("slug")) {
      throw new AppError(409, "CONFLICT", "Category slug already exists");
    }
    if (target.includes("name")) {
      throw new AppError(409, "CONFLICT", "Category name already exists");
    }
    throw new AppError(
      409,
      "CONFLICT",
      "Category with this name or slug already exists",
    );
  }
  throw err;
}

export async function listCategories(
  prisma: PrismaClient,
): Promise<CategoryResponse[]> {
  const categories = await prisma.category.findMany({
    orderBy: [{ name: "asc" }, { id: "asc" }],
  });

  return categories.map(mapCategory);
}

export async function createCategory(
  prisma: PrismaClient,
  input: CreateCategoryInput,
): Promise<CategoryResponse> {
  const slug = input.slug ?? generateSlug(input.name);

  try {
    const category = await prisma.category.create({
      data: {
        name: input.name,
        slug,
      },
    });
    const result = mapCategory(category);
    await bumpAnalyticsCacheVersion();
    return result;
  } catch (err) {
    handleCategoryUniqueError(err);
  }
}

export async function updateCategory(
  prisma: PrismaClient,
  id: string,
  input: UpdateCategoryInput,
): Promise<CategoryResponse> {
  const existing = await prisma.category.findUnique({ where: { id } });
  if (!existing) {
    throw new AppError(404, "CATEGORY_NOT_FOUND", "Category not found");
  }

  try {
    const updated = await prisma.category.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.slug !== undefined ? { slug: input.slug } : {}),
      },
    });
    const result = mapCategory(updated);
    await bumpAnalyticsCacheVersion();
    return result;
  } catch (err) {
    handleCategoryUniqueError(err);
  }
}
