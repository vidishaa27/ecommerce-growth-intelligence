import { useState, type FormEvent } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { ApiError, apiFetch } from "../../lib/api";
import {
  canAccessSection,
  getDefaultRouteForRole,
  useAuthStore,
  type AdminSection,
} from "../../stores/authStore";
import type { ApiSuccessResponse, LoginResponse, Role } from "../../types/api";

function resolvePostLoginRoute(
  role: Role,
  requestedPathname: string | undefined,
): string {
  if (role === "CUSTOMER") {
    return "/products";
  }
  if (requestedPathname) {
    const section = requestedPathname.split("/")[1] as AdminSection | undefined;
    if (
      (section === "products" || section === "orders" || section === "customers") &&
      canAccessSection(role, section)
    ) {
      return requestedPathname;
    }
  }
  return getDefaultRouteForRole(role);
}

export function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();

  const accessToken = useAuthStore((s) => s.accessToken);
  const user = useAuthStore((s) => s.user);
  const sessionExpiredMessage = useAuthStore((s) => s.sessionExpiredMessage);
  const setAuth = useAuthStore((s) => s.setAuth);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const state = location.state as { from?: { pathname?: string; search?: string } } | null;
  const fromPath = state?.from
    ? `${state.from.pathname ?? ""}${state.from.search ?? ""}`
    : undefined;

  if (accessToken && user) {
    return (
      <Navigate
        to={resolvePostLoginRoute(user.role, fromPath)}
        replace
      />
    );
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setErrorMessage(null);

    if (!email.trim() || !password) {
      setErrorMessage("Email and password are required.");
      return;
    }

    setIsSubmitting(true);
    try {
      const response = await apiFetch<ApiSuccessResponse<LoginResponse>>(
        "/api/auth/login",
        {
          method: "POST",
          body: JSON.stringify({ email: email.trim(), password }),
        },
      );
      queryClient.clear();
      setAuth(response.data.accessToken, response.data.user);
      navigate(resolvePostLoginRoute(response.data.user.role, fromPath), {
        replace: true,
      });
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMessage(err.message);
      } else {
        setErrorMessage("Unable to sign in. Please try again.");
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[var(--color-bg)] px-4 py-12 text-[var(--color-text)]">
      <section
        aria-labelledby="login-heading"
        className="w-full max-w-md rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-8"
      >
        <p className="text-xs font-semibold tracking-wider text-[var(--color-accent)] uppercase">
          E-com Growth Admin
        </p>
        <h1
          id="login-heading"
          className="mt-2 text-2xl font-semibold text-[var(--color-text)]"
        >
          Sign in to your account
        </h1>
        <p className="mt-1 text-sm text-[var(--color-text-muted)]">
          Staff portal for catalog, orders, and customer operations.
        </p>

        {sessionExpiredMessage && !errorMessage && (
          <div
            role="status"
            className="mt-4 rounded-lg border border-[var(--color-warning)]/40 bg-[var(--color-warning)]/10 px-4 py-3 text-sm text-[var(--color-warning)]"
          >
            {sessionExpiredMessage}
          </div>
        )}

        {errorMessage && (
          <div
            id="login-error"
            role="alert"
            className="mt-4 rounded-lg border border-[var(--color-danger)]/40 bg-[var(--color-danger)]/10 px-4 py-3 text-sm text-[var(--color-danger)]"
          >
            {errorMessage}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-6 space-y-5" noValidate>
          <div>
            <label
              htmlFor="login-email"
              className="block text-sm font-medium text-[var(--color-text)]"
            >
              Email
            </label>
            <input
              id="login-email"
              name="email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              aria-describedby={errorMessage ? "login-error" : undefined}
              className="mt-1.5 w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-3.5 py-2 text-sm text-[var(--color-text)] placeholder:text-[var(--color-text-muted)] focus:border-[var(--color-accent)] focus:outline-none"
              placeholder="admin@example.com"
            />
          </div>

          <div>
            <label
              htmlFor="login-password"
              className="block text-sm font-medium text-[var(--color-text)]"
            >
              Password
            </label>
            <input
              id="login-password"
              name="password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-describedby={errorMessage ? "login-error" : undefined}
              className="mt-1.5 w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-3.5 py-2 text-sm text-[var(--color-text)] placeholder:text-[var(--color-text-muted)] focus:border-[var(--color-accent)] focus:outline-none"
              placeholder="••••••••"
            />
          </div>

          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full rounded-lg bg-[var(--color-accent)] px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isSubmitting ? "Signing in…" : "Sign in"}
          </button>
        </form>
      </section>
    </main>
  );
}
