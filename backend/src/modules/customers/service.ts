import {
  Prisma,
  Role,
  type PrismaClient,
} from "../../generated/prisma/client.js";
import { REVENUE_EXCLUDED_STATUSES } from "../../lib/constants.js";
import { AppError } from "../../lib/errors.js";
import type { AuthenticatedUser } from "../../middleware/auth.js";
import { mapOrder, orderSelect, type OrderResponse } from "../orders/service.js";
import type {
  CustomerOrdersQuery,
  CustomerSortField,
  ListCustomersQuery,
} from "./schemas.js";

const SORT_EXPRESSION_MAP: Record<CustomerSortField, string> = {
  name: "c.name",
  signupDate: "c.signup_date",
  totalSpentPaise: '"totalSpentPaise"',
  orderCount: '"orderCount"',
  lastOrderAt: '"lastOrderAt"',
};

interface CustomerListSqlRow {
  id: string;
  customerCode: string;
  name: string;
  email: string;
  phone: string | null;
  city: string | null;
  state: string | null;
  signupDate: Date;
  isActive: boolean;
  isSynthetic: boolean;
  createdAt: Date;
  updatedAt: Date;
  totalSpentPaise: bigint;
  orderCount: bigint;
  lastOrderAt: Date | null;
}

export interface CustomerListItemResponse {
  id: string;
  customerCode: string;
  name: string;
  email: string;
  phone: string | null;
  city: string | null;
  state: string | null;
  signupDate: Date;
  isActive: boolean;
  isSynthetic: boolean;
  createdAt: Date;
  updatedAt: Date;
  totalSpentPaise: number;
  orderCount: number;
  lastOrderAt: Date | null;
}

export interface CustomerDetailResponse {
  id: string;
  customerCode: string;
  name: string;
  email: string;
  phone: string | null;
  city: string | null;
  state: string | null;
  signupDate: Date;
  isActive: boolean;
  isSynthetic: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface CustomerAnalyticsResponse {
  customerId: string;
  totalSpentPaise: number;
  orderCount: number;
  averageOrderValuePaise: number;
  firstOrderAt: Date | null;
  lastOrderAt: Date | null;
  ordersPerMonth: Array<{
    month: string;
    orderCount: number;
    totalSpentPaise: number;
  }>;
}

function excludedStatusesSql(): Prisma.Sql {
  return Prisma.join(
    REVENUE_EXCLUDED_STATUSES.map((status) => Prisma.sql`${status}::"OrderStatus"`),
  );
}

async function assertCustomerAccess(
  prisma: PrismaClient,
  customerId: string,
  actor: AuthenticatedUser,
): Promise<CustomerDetailResponse> {
  const customer = await prisma.customer.findUnique({
    where: { id: customerId },
    select: {
      id: true,
      userId: true,
      customerCode: true,
      name: true,
      email: true,
      phone: true,
      city: true,
      state: true,
      signupDate: true,
      isActive: true,
      isSynthetic: true,
      createdAt: true,
      updatedAt: true,
    },
  });

  if (!customer) {
    throw new AppError(404, "NOT_FOUND", "Customer not found");
  }

  if (actor.role === Role.CUSTOMER && customer.userId !== actor.id) {
    throw new AppError(404, "NOT_FOUND", "Customer not found");
  }

  return {
    id: customer.id,
    customerCode: customer.customerCode,
    name: customer.name,
    email: customer.email,
    phone: customer.phone,
    city: customer.city,
    state: customer.state,
    signupDate: customer.signupDate,
    isActive: customer.isActive,
    isSynthetic: customer.isSynthetic,
    createdAt: customer.createdAt,
    updatedAt: customer.updatedAt,
  };
}

export async function listCustomers(
  prisma: PrismaClient,
  query: ListCustomersQuery,
): Promise<{
  data: CustomerListItemResponse[];
  meta: { page: number; pageSize: number; total: number };
}> {
  const whereClauses: Prisma.Sql[] = [];

  if (query.isActive !== undefined) {
    whereClauses.push(Prisma.sql`c.is_active = ${query.isActive}`);
  }

  if (query.search) {
    const pattern = `%${query.search}%`;
    whereClauses.push(
      Prisma.sql`(c.name ILIKE ${pattern} OR c.email ILIKE ${pattern} OR c.customer_code ILIKE ${pattern})`,
    );
  }

  const whereSql =
    whereClauses.length > 0
      ? Prisma.sql`WHERE ${Prisma.join(whereClauses, " AND ")}`
      : Prisma.empty;

  const sortExpr = SORT_EXPRESSION_MAP[query.sortBy];
  const sortDir = query.sortOrder === "asc" ? "ASC" : "DESC";
  const nullsOrder =
    query.sortBy === "lastOrderAt"
      ? query.sortOrder === "asc"
        ? " NULLS LAST"
        : " NULLS LAST"
      : "";
  const orderBySql = Prisma.raw(
    `ORDER BY ${sortExpr} ${sortDir}${nullsOrder}, c.id ASC`,
  );

  const offset = (query.page - 1) * query.pageSize;

  const [rows, countRows] = await Promise.all([
    prisma.$queryRaw<CustomerListSqlRow[]>`
      SELECT
        c.id,
        c.customer_code AS "customerCode",
        c.name,
        c.email,
        c.phone,
        c.city,
        c.state,
        c.signup_date AS "signupDate",
        c.is_active AS "isActive",
        c.is_synthetic AS "isSynthetic",
        c.created_at AS "createdAt",
        c.updated_at AS "updatedAt",
        COALESCE(SUM(o.total_paise), 0)::bigint AS "totalSpentPaise",
        COUNT(o.id)::bigint AS "orderCount",
        MAX(o.placed_at) AS "lastOrderAt"
      FROM customers c
      LEFT JOIN orders o
        ON o.customer_id = c.id
        AND o.status NOT IN (${excludedStatusesSql()})
      ${whereSql}
      GROUP BY c.id
      ${orderBySql}
      LIMIT ${query.pageSize}
      OFFSET ${offset}
    `,
    prisma.$queryRaw<Array<{ total: bigint }>>`
      SELECT COUNT(*)::bigint AS total
      FROM customers c
      ${whereSql}
    `,
  ]);

  const total = Number(countRows[0]?.total ?? 0n);

  return {
    data: rows.map((row) => ({
      id: row.id,
      customerCode: row.customerCode,
      name: row.name,
      email: row.email,
      phone: row.phone,
      city: row.city,
      state: row.state,
      signupDate: row.signupDate,
      isActive: row.isActive,
      isSynthetic: row.isSynthetic,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      totalSpentPaise: Number(row.totalSpentPaise),
      orderCount: Number(row.orderCount),
      lastOrderAt: row.lastOrderAt,
    })),
    meta: {
      page: query.page,
      pageSize: query.pageSize,
      total,
    },
  };
}

export async function getCustomerById(
  prisma: PrismaClient,
  id: string,
  actor: AuthenticatedUser,
): Promise<CustomerDetailResponse> {
  return assertCustomerAccess(prisma, id, actor);
}

export async function getCustomerOrders(
  prisma: PrismaClient,
  id: string,
  query: CustomerOrdersQuery,
  actor: AuthenticatedUser,
): Promise<{
  data: OrderResponse[];
  meta: { page: number; pageSize: number; total: number };
}> {
  await assertCustomerAccess(prisma, id, actor);

  const where: Prisma.OrderWhereInput = { customerId: id };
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

export async function getCustomerAnalytics(
  prisma: PrismaClient,
  id: string,
  actor: AuthenticatedUser,
): Promise<CustomerAnalyticsResponse> {
  await assertCustomerAccess(prisma, id, actor);

  const [summaryRows, monthlyRows] = await Promise.all([
    prisma.$queryRaw<
      Array<{
        totalSpentPaise: bigint;
        orderCount: bigint;
        firstOrderAt: Date | null;
        lastOrderAt: Date | null;
      }>
    >`
      SELECT
        COALESCE(SUM(total_paise), 0)::bigint AS "totalSpentPaise",
        COUNT(*)::bigint AS "orderCount",
        MIN(placed_at) AS "firstOrderAt",
        MAX(placed_at) AS "lastOrderAt"
      FROM orders
      WHERE customer_id = ${id}::uuid
        AND status NOT IN (${excludedStatusesSql()})
    `,
    prisma.$queryRaw<
      Array<{
        month: string;
        orderCount: bigint;
        totalSpentPaise: bigint;
      }>
    >`
      SELECT
        to_char(placed_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') AS month,
        COUNT(*)::bigint AS "orderCount",
        COALESCE(SUM(total_paise), 0)::bigint AS "totalSpentPaise"
      FROM orders
      WHERE customer_id = ${id}::uuid
        AND status NOT IN (${excludedStatusesSql()})
      GROUP BY 1
      ORDER BY 1 ASC
    `,
  ]);

  const summary = summaryRows[0];
  const totalSpentPaise = Number(summary?.totalSpentPaise ?? 0n);
  const orderCount = Number(summary?.orderCount ?? 0n);
  const averageOrderValuePaise =
    orderCount > 0 ? Math.round(totalSpentPaise / orderCount) : 0;

  return {
    customerId: id,
    totalSpentPaise,
    orderCount,
    averageOrderValuePaise,
    firstOrderAt: summary?.firstOrderAt ?? null,
    lastOrderAt: summary?.lastOrderAt ?? null,
    ordersPerMonth: monthlyRows.map((row) => ({
      month: row.month,
      orderCount: Number(row.orderCount),
      totalSpentPaise: Number(row.totalSpentPaise),
    })),
  };
}
