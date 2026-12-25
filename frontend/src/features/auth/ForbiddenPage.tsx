import { Link } from "react-router-dom";
import { getDefaultRouteForRole, useAuthStore } from "../../stores/authStore";

export function ForbiddenPage() {
  const user = useAuthStore((s) => s.user);
  const homePath = user ? getDefaultRouteForRole(user.role) : "/login";

  return (
    <section
      aria-labelledby="forbidden-heading"
      className="mx-auto my-12 max-w-lg rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-8 text-center"
    >
      <p className="text-sm font-semibold text-[var(--color-danger)]">403</p>
      <h1
        id="forbidden-heading"
        className="mt-2 text-2xl font-semibold text-[var(--color-text)]"
      >
        Access Forbidden
      </h1>
      <p className="mt-2 text-sm text-[var(--color-text-muted)]">
        Your role ({user?.role ?? "Guest"}) does not have permission to view this page.
      </p>
      <Link
        to={homePath}
        className="mt-6 inline-block rounded-lg bg-[var(--color-accent)] px-4 py-2 text-sm font-semibold text-slate-950 hover:opacity-90"
      >
        Go to allowed page
      </Link>
    </section>
  );
}
