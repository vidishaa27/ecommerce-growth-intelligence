import { useEffect, useState, type ReactNode } from "react";
import { Navigate, Outlet, useLocation } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "../../lib/api";
import {
  canAccessSection,
  useAuthStore,
  type AdminSection,
} from "../../stores/authStore";
import type { ApiSuccessResponse, MeResponse } from "../../types/api";
import { ForbiddenPage } from "./ForbiddenPage";

export function ProtectedRoute() {
  const location = useLocation();
  const queryClient = useQueryClient();
  const accessToken = useAuthStore((s) => s.accessToken);
  const user = useAuthStore((s) => s.user);
  const setUser = useAuthStore((s) => s.setUser);
  const clearAuth = useAuthStore((s) => s.clearAuth);

  const [isValidating, setIsValidating] = useState(Boolean(accessToken));
  const [validatedToken, setValidatedToken] = useState<string | null>(null);

  useEffect(() => {
    if (!accessToken) {
      setIsValidating(false);
      setValidatedToken(null);
      return;
    }
    if (validatedToken === accessToken) {
      setIsValidating(false);
      return;
    }

    let cancelled = false;
    setIsValidating(true);

    apiFetch<ApiSuccessResponse<MeResponse>>("/api/auth/me")
      .then((res) => {
        if (!cancelled) {
          setUser(res.data.user);
          setValidatedToken(accessToken);
          setIsValidating(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setIsValidating(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [accessToken, validatedToken, setUser]);

  if (!accessToken) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  if (isValidating) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[var(--color-bg)] text-[var(--color-text)]">
        <div role="status" className="text-sm text-[var(--color-text-muted)]">
          Verifying session…
        </div>
      </main>
    );
  }

  if (!user) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  if (user.role === "CUSTOMER") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[var(--color-bg)] px-4 text-[var(--color-text)]">
        <section className="w-full max-w-md rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-8 text-center">
          <h1 className="text-xl font-semibold text-[var(--color-text)]">
            This app is for staff
          </h1>
          <p className="mt-2 text-sm text-[var(--color-text-muted)]">
            Signed in as <span className="font-medium text-[var(--color-text)]">{user.email}</span> (CUSTOMER).
            The customer storefront will be available in a future release.
          </p>
          <button
            type="button"
            onClick={async () => {
              try {
                await apiFetch("/api/auth/logout", { method: "POST" });
              } catch {
                // Local logout still proceeds if network/API call fails
              } finally {
                queryClient.clear();
                clearAuth();
              }
            }}
            className="mt-6 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-elevated)] px-4 py-2 text-sm font-medium text-[var(--color-text)] hover:border-[var(--color-accent)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)]"
          >
            Sign out
          </button>
        </section>
      </main>
    );
  }

  return <Outlet />;
}

export function RoleRoute({
  section,
  children,
}: {
  section: AdminSection;
  children: ReactNode;
}) {
  const user = useAuthStore((s) => s.user);
  if (!user || !canAccessSection(user.role, section)) {
    return <ForbiddenPage />;
  }
  return <>{children}</>;
}
