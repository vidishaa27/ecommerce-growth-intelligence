import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { AuthUser, Role } from "../types/api";

interface AuthState {
  accessToken: string | null;
  user: AuthUser | null;
  sessionExpiredMessage: string | null;
  setAuth: (accessToken: string, user: AuthUser) => void;
  setUser: (user: AuthUser) => void;
  clearAuth: (sessionExpiredMessage?: string | null) => void;
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      accessToken: null,
      user: null,
      sessionExpiredMessage: null,
      setAuth: (accessToken, user) =>
        set({ accessToken, user, sessionExpiredMessage: null }),
      setUser: (user) => set({ user }),
      clearAuth: (sessionExpiredMessage = null) =>
        set({ accessToken: null, user: null, sessionExpiredMessage }),
    }),
    {
      name: "ecom_admin_auth",
      storage: createJSONStorage(() => sessionStorage),
      partialize: (state) => ({
        accessToken: state.accessToken,
        user: state.user,
      }),
    },
  ),
);

export type AdminSection = "products" | "customers" | "orders";

const ROLE_ALLOWED_SECTIONS: Record<Role, readonly AdminSection[]> = {
  SUPER_ADMIN: ["products", "orders", "customers"],
  STORE_ADMIN: ["products", "orders", "customers"],
  DATA_ANALYST: ["products", "customers"],
  MARKETING_MANAGER: ["products", "customers"],
  CUSTOMER: [],
};

export function canAccessSection(role: Role, section: AdminSection): boolean {
  return ROLE_ALLOWED_SECTIONS[role].includes(section);
}

export function getDefaultRouteForRole(role: Role): string {
  const allowed = ROLE_ALLOWED_SECTIONS[role];
  if (allowed.length === 0) {
    return "/products";
  }
  return `/${allowed[0]}`;
}
