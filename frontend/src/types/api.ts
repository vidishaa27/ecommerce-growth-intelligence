export type Role =
  | "SUPER_ADMIN"
  | "STORE_ADMIN"
  | "DATA_ANALYST"
  | "MARKETING_MANAGER"
  | "CUSTOMER";

export const STAFF_ROLES: readonly Role[] = [
  "SUPER_ADMIN",
  "STORE_ADMIN",
  "DATA_ANALYST",
  "MARKETING_MANAGER",
];

export const ADMIN_ROLES: readonly Role[] = ["SUPER_ADMIN", "STORE_ADMIN"];

export type OrderStatus =
  | "PENDING"
  | "CONFIRMED"
  | "PROCESSING"
  | "SHIPPED"
  | "DELIVERED"
  | "CANCELLED"
  | "RETURNED";

export type PaymentMethod = "UPI" | "CARD" | "NET_BANKING" | "COD";
export type PaymentStatus = "PENDING" | "PAID" | "FAILED" | "REFUNDED";

export const ORDER_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  PENDING: ["CONFIRMED", "CANCELLED"],
  CONFIRMED: ["PROCESSING", "CANCELLED"],
  PROCESSING: ["SHIPPED", "CANCELLED"],
  SHIPPED: ["DELIVERED"],
  DELIVERED: [],
  CANCELLED: [],
  RETURNED: [],
};

export interface AuthUser {
  id: string;
  email: string;
  role: Role;
}

export interface LoginResponse {
  accessToken: string;
  user: AuthUser;
}

export interface MeResponse {
  user: AuthUser;
}

export interface PaginationMeta {
  page: number;
  pageSize: number;
  total: number;
}

export interface ApiSuccessResponse<T> {
  data: T;
  meta?: PaginationMeta;
}

export interface ApiValidationIssue {
  path?: (string | number)[];
  message: string;
}

export interface ApiErrorPayload {
  error: {
    code: string;
    message: string;
    details?: ApiValidationIssue[] | Record<string, unknown>;
  };
}

export interface Category {
  id: string;
  name: string;
  slug: string;
}

export interface Product {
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
  costPricePaise?: number;
  stockQuantity: number;
  imageUrl: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateProductPayload {
  sku: string;
  name: string;
  description: string;
  categoryId: string;
  pricePaise: number;
  costPricePaise: number;
  stockQuantity: number;
  imageUrl?: string | null;
}

export interface UpdateProductPayload {
  sku?: string;
  name?: string;
  description?: string;
  categoryId?: string;
  pricePaise?: number;
  costPricePaise?: number;
  stockQuantity?: number;
  imageUrl?: string | null;
  isActive?: boolean;
}

export const CUSTOMER_SORT_FIELDS = [
  "name",
  "signupDate",
  "totalSpentPaise",
  "orderCount",
  "lastOrderAt",
] as const;

export type CustomerSortField = (typeof CUSTOMER_SORT_FIELDS)[number];

export interface CustomerListItem {
  id: string;
  customerCode: string;
  name: string;
  email: string;
  phone: string | null;
  city: string | null;
  state: string | null;
  signupDate: string;
  isActive: boolean;
  isSynthetic: boolean;
  createdAt: string;
  updatedAt: string;
  totalSpentPaise: number;
  orderCount: number;
  lastOrderAt: string | null;
}

export interface CustomerDetail {
  id: string;
  customerCode: string;
  name: string;
  email: string;
  phone: string | null;
  city: string | null;
  state: string | null;
  signupDate: string;
  isActive: boolean;
}

export interface OrderItem {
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

export interface OrderPayment {
  id: string;
  method: PaymentMethod;
  status: PaymentStatus;
  amountPaise: number;
  paidAt: string | null;
}

export interface Order {
  id: string;
  orderNumber: string;
  customerId: string;
  customer: {
    id: string;
    customerCode: string;
    name?: string;
  };
  status: OrderStatus;
  subtotalPaise: number;
  discountPaise: number;
  totalPaise: number;
  paymentMethod: PaymentMethod;
  shippingState: string;
  placedAt: string;
  isSynthetic: boolean;
  createdAt: string;
  updatedAt: string;
  items: OrderItem[];
  payment: OrderPayment | null;
}
