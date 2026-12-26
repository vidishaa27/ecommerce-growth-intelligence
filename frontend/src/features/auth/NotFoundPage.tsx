import { Link } from "react-router-dom";
import { getDefaultRouteForRole, useAuthStore } from "../../stores/authStore";

export function NotFoundPage() {
  const user = useAuthStore((s) => s.user);
  const homePath = user ? getDefaultRouteForRole(user.role) : "/login";

  return (
    <main className="flex min-h-screen items-center justify-center bg-[var(--color-bg)] px-4 text-[var(--color-text)]">
      <section
        aria-labelledby="notfound-heading"
        className="w-full max-w-lg rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-8 text-center"
      >
        <p className="text-sm font-semibold text-[var(--color-text-muted)]">
          404
        </p>
        <h1
          id="notfound-heading"
          className="mt-2 text-2xl font-semibold text-[var(--color-text)]"
        >
          Page Not Found
        </h1>
        <p className="mt-2 text-sm text-[var(--color-text-muted)]">
          The page you requested does not exist.
        </p>
        <Link
          to={homePath}
          className="mt-6 inline-block rounded-lg bg-[var(--color-accent)] px-4 py-2 text-sm font-semibold text-slate-950 hover:opacity-90"
        >
          Return home
        </Link>
      </section>
    </main>
  );
}
