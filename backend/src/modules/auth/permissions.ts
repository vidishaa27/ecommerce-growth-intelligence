import { Role } from "../../generated/prisma/enums.js";

export type Permission =
  | "users:create"
  | "users:read"
  | "products:write"
  | "products:read"
  | "orders:read"
  | "orders:write"
  | "customers:read"
  | "analytics:read"
  | "customer-intelligence:read"
  | "campaigns:write"
  | "campaigns:read"
  | "profile:read";

export const STAFF_ROLES = [
  Role.SUPER_ADMIN,
  Role.STORE_ADMIN,
  Role.DATA_ANALYST,
  Role.MARKETING_MANAGER,
] as const;

export type StaffRole = (typeof STAFF_ROLES)[number];

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  [Role.SUPER_ADMIN]: [
    "users:create",
    "users:read",
    "products:write",
    "products:read",
    "orders:read",
    "orders:write",
    "customers:read",
    "analytics:read",
    "customer-intelligence:read",
    "campaigns:write",
    "campaigns:read",
    "profile:read",
  ],
  [Role.STORE_ADMIN]: [
    "products:write",
    "products:read",
    "orders:read",
    "orders:write",
    "customers:read",
    "analytics:read",
    "profile:read",
  ],
  [Role.DATA_ANALYST]: [
    "products:read",
    "orders:read",
    "customers:read",
    "analytics:read",
    "customer-intelligence:read",
    "campaigns:read",
    "profile:read",
  ],
  [Role.MARKETING_MANAGER]: [
    "products:read",
    "customers:read",
    "customer-intelligence:read",
    "campaigns:write",
    "campaigns:read",
    "profile:read",
  ],
  [Role.CUSTOMER]: ["products:read", "profile:read"],
};

export function hasPermission(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}
