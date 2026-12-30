import {
  Prisma,
  Role,
  type PrismaClient,
} from "../../generated/prisma/client.js";
import { bumpAnalyticsCacheVersion } from "../../lib/cache.js";
import { AppError } from "../../lib/errors.js";
import type {
  CreateProductInput,
  ListProductsQuery,
  ProductDetailQuery,
  UpdateProductInput,
} from "./schemas.js";

const productWithCategorySelect = {
  id: true,
  sku: true,
  name: true,
  description: true,
  categoryId: true,
  pricePaise: true,
  costPricePaise: true,
  stockQuantity: true,
  imageUrl: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
  category: {
    select: {
      id: true,
      name: true,
    },
  },
} satisfies Prisma.ProductSelect;

type ProductWithCategory = Prisma.ProductGetPayload<{
  select: typeof productWithCategorySelect;
}>;

export interface CustomerProductResponse {
  id: string;
  sku: string;
  name: string;
  description: string;
  categoryId: string;
  category: {
    id: string;
    name: string;
  };
  pricePaise: number;
  stockQuantity: number;
  imageUrl: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface StaffProductResponse extends CustomerProductResponse {
  costPricePaise: number;
}

export type ProductResponse = CustomerProductResponse | StaffProductResponse;

export function mapProduct(
  product: ProductWithCategory,
  role: Role,
): ProductResponse {
  const base: CustomerProductResponse = {
    id: product.id,
    sku: product.sku,
    name: product.name,
    description: product.description,
    categoryId: product.categoryId,
    category: {
      id: product.category.id,
      name: product.category.name,
    },
    pricePaise: product.pricePaise,
    stockQuantity: product.stockQuantity,
    imageUrl: product.imageUrl,
    isActive: product.isActive,
    createdAt: product.createdAt,
    updatedAt: product.updatedAt,
  };

  if (role === Role.CUSTOMER) {
    return base;
  }

  return {
    ...base,
    costPricePaise: product.costPricePaise,
  };
}

function isAdminRole(role: Role): boolean {
  return role === Role.SUPER_ADMIN || role === Role.STORE_ADMIN;
}

function handleProductUniqueError(err: unknown): never {
  if (
    err instanceof Prisma.PrismaClientKnownRequestError &&
    err.code === "P2002"
  ) {
    throw new AppError(409, "CONFLICT", "Product with this SKU already exists");
  }
  throw err;
}

export async function listProducts(
  prisma: PrismaClient,
  query: ListProductsQuery,
  role: Role,
): Promise<{
  data: ProductResponse[];
  meta: { page: number; pageSize: number; total: number };
}> {
  if (
    role === Role.CUSTOMER &&
    (query.includeInactive !== undefined ||
      query.lowStock !== undefined ||
      query.stockStatus !== undefined)
  ) {
    throw new AppError(403, "FORBIDDEN", "Insufficient permissions");
  }

  const andConditions: Prisma.ProductWhereInput[] = [];

  if (!(isAdminRole(role) && query.includeInactive === true)) {
    andConditions.push({ isActive: true });
  }

  if (query.categoryId) {
    andConditions.push({ categoryId: query.categoryId });
  }

  if (query.search) {
    andConditions.push({
      OR: [
        { name: { contains: query.search, mode: "insensitive" } },
        { sku: { contains: query.search, mode: "insensitive" } },
      ],
    });
  }

  if (query.lowStock === true) {
    andConditions.push({
      stockQuantity: { lte: query.lowStockThreshold },
    });
  }

  if (query.stockStatus === "out") {
    andConditions.push({
      stockQuantity: 0,
    });
  }

  const where: Prisma.ProductWhereInput =
    andConditions.length > 0 ? { AND: andConditions } : {};

  const orderBy: Prisma.ProductOrderByWithRelationInput[] = [
    { [query.sortBy]: query.sortOrder },
    { id: "asc" },
  ];

  const skip = (query.page - 1) * query.pageSize;

  const [products, total] = await Promise.all([
    prisma.product.findMany({
      where,
      orderBy,
      skip,
      take: query.pageSize,
      select: productWithCategorySelect,
    }),
    prisma.product.count({ where }),
  ]);

  return {
    data: products.map((product) => mapProduct(product, role)),
    meta: {
      page: query.page,
      pageSize: query.pageSize,
      total,
    },
  };
}

export async function getProductById(
  prisma: PrismaClient,
  id: string,
  query: ProductDetailQuery,
  role: Role,
): Promise<ProductResponse> {
  if (role === Role.CUSTOMER && query.includeInactive !== undefined) {
    throw new AppError(403, "FORBIDDEN", "Insufficient permissions");
  }

  const product = await prisma.product.findUnique({
    where: { id },
    select: productWithCategorySelect,
  });

  if (!product) {
    throw new AppError(404, "PRODUCT_NOT_FOUND", "Product not found");
  }

  const canSeeInactive = isAdminRole(role) && query.includeInactive === true;
  if (!product.isActive && !canSeeInactive) {
    throw new AppError(404, "PRODUCT_NOT_FOUND", "Product not found");
  }

  return mapProduct(product, role);
}

export async function createProduct(
  prisma: PrismaClient,
  input: CreateProductInput,
  role: Role,
): Promise<ProductResponse> {
  const category = await prisma.category.findUnique({
    where: { id: input.categoryId },
    select: { id: true },
  });

  if (!category) {
    throw new AppError(404, "CATEGORY_NOT_FOUND", "Category not found");
  }

  try {
    const product = await prisma.product.create({
      data: {
        sku: input.sku,
        name: input.name,
        description: input.description,
        categoryId: input.categoryId,
        pricePaise: input.pricePaise,
        costPricePaise: input.costPricePaise,
        stockQuantity: input.stockQuantity,
        imageUrl: input.imageUrl ?? null,
        isActive: input.isActive ?? true,
      },
      select: productWithCategorySelect,
    });

    const result = mapProduct(product, role);
    await bumpAnalyticsCacheVersion();
    return result;
  } catch (err) {
    handleProductUniqueError(err);
  }
}

export async function updateProduct(
  prisma: PrismaClient,
  id: string,
  input: UpdateProductInput,
  role: Role,
): Promise<ProductResponse> {
  const existing = await prisma.product.findUnique({
    where: { id },
    select: { id: true },
  });

  if (!existing) {
    throw new AppError(404, "PRODUCT_NOT_FOUND", "Product not found");
  }

  if (input.categoryId !== undefined) {
    const category = await prisma.category.findUnique({
      where: { id: input.categoryId },
      select: { id: true },
    });

    if (!category) {
      throw new AppError(404, "CATEGORY_NOT_FOUND", "Category not found");
    }
  }

  try {
    const updated = await prisma.product.update({
      where: { id },
      data: {
        ...(input.sku !== undefined ? { sku: input.sku } : {}),
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined
          ? { description: input.description }
          : {}),
        ...(input.categoryId !== undefined
          ? { categoryId: input.categoryId }
          : {}),
        ...(input.pricePaise !== undefined
          ? { pricePaise: input.pricePaise }
          : {}),
        ...(input.costPricePaise !== undefined
          ? { costPricePaise: input.costPricePaise }
          : {}),
        ...(input.stockQuantity !== undefined
          ? { stockQuantity: input.stockQuantity }
          : {}),
        ...(input.imageUrl !== undefined ? { imageUrl: input.imageUrl } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      },
      select: productWithCategorySelect,
    });

    const result = mapProduct(updated, role);
    await bumpAnalyticsCacheVersion();
    return result;
  } catch (err) {
    handleProductUniqueError(err);
  }
}

export async function softDeleteProduct(
  prisma: PrismaClient,
  id: string,
): Promise<void> {
  const existing = await prisma.product.findUnique({
    where: { id },
    select: { id: true },
  });

  if (!existing) {
    throw new AppError(404, "PRODUCT_NOT_FOUND", "Product not found");
  }

  await prisma.product.update({
    where: { id },
    data: { isActive: false },
  });
  await bumpAnalyticsCacheVersion();
}
