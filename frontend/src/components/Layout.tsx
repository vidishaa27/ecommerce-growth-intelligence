import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "../lib/api";
import {
  canAccessSection,
  useAuthStore,
  type AdminSection,
} from "../stores/authStore";

interface SidebarItem {
  label: string;
  section?: AdminSection;
  to?: string;
}

export const PRD_SIDEBAR_ITEMS: readonly SidebarItem[] = [
  { label: "Overview" },
  { label: "Products", section: "products", to: "/products" },
  { label: "Inventory" },
  { label: "Orders", section: "orders", to: "/orders" },
  { label: "Customers", section: "customers", to: "/customers" },
  { label: "Customer Segments" },
  { label: "Retention Analytics" },
  { label: "Campaigns" },
  { label: "AI Insights" },
  { label: "Reports" },
  { label: "AI Assistant" },
  { label: "Settings" },
];

export function AppLayout() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const clearAuth = useAuthStore((s) => s.clearAuth);

  async function handleLogout() {
    try {
      await apiFetch("/api/auth/logout", { method: "POST" });
    } catch {
      // Clear local auth even if the server request fails
    } finally {
      queryClient.clear();
      clearAuth();
      navigate("/login", { replace: true });
    }
  }

  return (
    <div className="flex min-h-screen bg-[var(--color-bg)] text-[var(--color-text)]">
      <aside
        aria-label="Primary navigation"
        className="w-64 shrink-0 border-r border-[var(--color-border)] bg-[var(--color-surface)] p-4"
      >
        <div className="mb-6 px-2">
          <p className="text-xs font-semibold tracking-wider text-[var(--color-accent)] uppercase">
            E-com Growth
          </p>
          <p className="mt-0.5 text-sm font-semibold text-[var(--color-text)]">
            Admin Console
          </p>
        </div>

        <nav>
          <ul className="space-y-1">
            {PRD_SIDEBAR_ITEMS.map((item) => {
              if (item.section && item.to) {
                if (!user || !canAccessSection(user.role, item.section)) {
                  return null;
                }
                return (
                  <li key={item.label}>
                    <NavLink
                      to={item.to}
                      className={({ isActive }) =>
                        `block rounded-lg px-3 py-2 text-sm font-medium transition focus-visible:outline-2 focus-visible:outline-[var(--color-accent)] ${
                          isActive
                            ? "bg-[var(--color-surface-elevated)] text-[var(--color-accent)]"
                            : "text-[var(--color-text)] hover:bg-[var(--color-surface-elevated)]"
                        }`
                      }
                    >
                      {item.label}
                    </NavLink>
                  </li>
                );
              }

              return (
                <li key={item.label}>
                  <span
                    aria-disabled="true"
                    className="flex items-center justify-between rounded-lg px-3 py-2 text-sm text-[var(--color-text-muted)] opacity-60"
                  >
                    <span>{item.label}</span>
                    <span className="rounded bg-[var(--color-bg)] px-1.5 py-0.5 text-[10px] tracking-wide uppercase">
                      Coming soon
                    </span>
                  </span>
                </li>
              );
            })}
          </ul>
        </nav>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between border-b border-[var(--color-border)] bg-[var(--color-surface)] px-6 py-3.5">
          <div className="text-sm text-[var(--color-text-muted)]">
            Signed in as{" "}
            <span className="font-medium text-[var(--color-text)]">
              {user?.email}
            </span>{" "}
            <span className="ml-1.5 rounded bg-[var(--color-surface-elevated)] px-2 py-0.5 text-xs font-medium text-[var(--color-accent)]">
              {user?.role}
            </span>
          </div>

          <button
            type="button"
            onClick={handleLogout}
            className="rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-elevated)] px-3.5 py-1.5 text-sm font-medium text-[var(--color-text)] hover:border-[var(--color-accent)] focus-visible:outline-2 focus-visible:outline-[var(--color-accent)]"
          >
            Log out
          </button>
        </header>

        <main className="flex-1 p-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
