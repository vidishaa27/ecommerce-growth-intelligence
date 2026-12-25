import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppRoutes } from "./App";
import {
  formatDateIst,
  formatPaiseToInr,
  rupeesToPaise,
} from "./lib/format";
import { createAppQueryClient } from "./lib/queryClient";
import { useAuthStore } from "./stores/authStore";
import type { AuthUser, Order, Product } from "./types/api";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function renderApp(initialPath = "/", queryClient = createAppQueryClient()) {
  return {
    queryClient,
    ...render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[initialPath]}>
          <AppRoutes />
        </MemoryRouter>
      </QueryClientProvider>,
    ),
  };
}

const ADMIN_USER: AuthUser = {
  id: "u-admin",
  email: "admin@example.com",
  role: "STORE_ADMIN",
};

const ANALYST_USER: AuthUser = {
  id: "u-analyst",
  email: "analyst@example.com",
  role: "DATA_ANALYST",
};

const CUSTOMER_USER: AuthUser = {
  id: "u-cust",
  email: "customer1@example.com",
  role: "CUSTOMER",
};

const SAMPLE_PRODUCTS: Product[] = [
  {
    id: "p-1",
    sku: "SD-ELEC-001",
    name: "Wireless Mouse",
    description: "Ergonomic mouse",
    categoryId: "c-1",
    category: { id: "c-1", name: "Electronics" },
    pricePaise: 199900,
    costPricePaise: 120000,
    stockQuantity: 5,
    imageUrl: null,
    isActive: true,
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-01T10:00:00.000Z",
  },
];

beforeEach(() => {
  sessionStorage.clear();
  useAuthStore.getState().clearAuth();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("formatting & rupee-to-paise helpers", () => {
  it("formats paise to INR with Intl.NumberFormat('en-IN')", () => {
    expect(formatPaiseToInr(199900)).toBe("₹1,999.00");
    expect(formatPaiseToInr(0)).toBe("₹0.00");
    expect(formatPaiseToInr(12345678)).toBe("₹1,23,456.78");
  });

  it("converts rupee inputs to integer paise and rejects invalid decimals", () => {
    expect(rupeesToPaise("19.99")).toEqual({ ok: true, paise: 1999 });
    expect(rupeesToPaise("0")).toEqual({ ok: true, paise: 0 });
    expect(rupeesToPaise("100.5")).toEqual({ ok: true, paise: 10050 });
    expect(rupeesToPaise("19.999").ok).toBe(false);
    expect(rupeesToPaise("-5").ok).toBe(false);
    expect(rupeesToPaise("").ok).toBe(false);
  });

  it("formats dates in Asia/Kolkata with IST label", () => {
    const formatted = formatDateIst("2026-11-30T19:00:00.000Z");
    expect(formatted).toContain("IST");
    expect(formatted).toContain("Dec");
    expect(formatDateIst(null)).toBe("—");
  });
});

describe("auth, routing, and role-based sidebar", () => {
  it("redirects unauthenticated users to /login", async () => {
    renderApp("/products");
    expect(
      await screen.findByRole("heading", { name: "Sign in to your account" }),
    ).toBeInTheDocument();
  });

  it("handles login success and failure without looping on 401", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        jsonResponse(
          { error: { code: "UNAUTHORIZED", message: "Invalid credentials" } },
          401,
        ),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          data: { accessToken: "tok-1", user: ADMIN_USER },
        }),
      )
      .mockImplementation(async (input) => {
        const url = String(input);
        if (url.includes("/api/auth/me")) {
          return jsonResponse({ data: { user: ADMIN_USER } });
        }
        if (url.includes("/api/categories")) {
          return jsonResponse({ data: [] });
        }
        if (url.includes("/api/products")) {
          return jsonResponse({
            data: SAMPLE_PRODUCTS,
            meta: { page: 1, pageSize: 20, total: 1 },
          });
        }
        return jsonResponse({ data: [] });
      });

    renderApp("/login");

    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "admin@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "wrongpass" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Invalid credentials",
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "StrongPassword123" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect(
      await screen.findByRole("heading", { name: "Products" }),
    ).toBeInTheDocument();
  });

  it("clears TanStack Query cache on logout", async () => {
    useAuthStore.getState().setAuth("tok-admin", ADMIN_USER);
    const queryClient = createAppQueryClient();
    queryClient.setQueryData(["products", "cached"], { ok: true });

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/auth/me")) {
        return jsonResponse({ data: { user: ADMIN_USER } });
      }
      if (url.includes("/api/auth/logout")) {
        return jsonResponse({ data: { ok: true } });
      }
      if (url.includes("/api/categories")) {
        return jsonResponse({ data: [] });
      }
      if (url.includes("/api/products")) {
        return jsonResponse({
          data: [],
          meta: { page: 1, pageSize: 20, total: 0 },
        });
      }
      return jsonResponse({ data: [] });
    });

    renderApp("/products", queryClient);
    expect(
      await screen.findByRole("heading", { name: "Products" }),
    ).toBeInTheDocument();
    expect(queryClient.getQueryData(["products", "cached"])).toEqual({
      ok: true,
    });

    fireEvent.click(screen.getByRole("button", { name: "Log out" }));

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Sign in to your account" }),
      ).toBeInTheDocument();
    });
    expect(queryClient.getQueryData(["products", "cached"])).toBeUndefined();
  });

  it("shows role-based sidebar links and returns 403 for analyst on /orders", async () => {
    useAuthStore.getState().setAuth("tok-analyst", ANALYST_USER);

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/auth/me")) {
        return jsonResponse({ data: { user: ANALYST_USER } });
      }
      return jsonResponse({ data: [] });
    });

    renderApp("/orders");

    expect(
      await screen.findByRole("heading", { name: "Access Forbidden" }),
    ).toBeInTheDocument();
    const nav = screen.getByRole("navigation");
    expect(within(nav).getByRole("link", { name: "Products" })).toBeInTheDocument();
    expect(within(nav).getByRole("link", { name: "Customers" })).toBeInTheDocument();
    expect(within(nav).queryByRole("link", { name: "Orders" })).not.toBeInTheDocument();
  });

  it("shows staff-only notice to CUSTOMER with zero data requests", async () => {
    useAuthStore.getState().setAuth("tok-cust", CUSTOMER_USER);

    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input) => {
        const url = String(input);
        if (url.includes("/api/auth/me")) {
          return jsonResponse({ data: { user: CUSTOMER_USER } });
        }
        throw new Error(`Unexpected request: ${url}`);
      });

    renderApp("/products");

    expect(
      await screen.findByRole("heading", { name: "This app is for staff" }),
    ).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain("/api/auth/me");
  });
});

describe("Products and Orders pages", () => {
  it("renders products table, formats INR, and paginates", async () => {
    useAuthStore.getState().setAuth("tok-admin", ADMIN_USER);

    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input) => {
        const url = String(input);
        if (url.includes("/api/auth/me")) {
          return jsonResponse({ data: { user: ADMIN_USER } });
        }
        if (url.includes("/api/categories")) {
          return jsonResponse({ data: [{ id: "c-1", name: "Electronics", slug: "electronics" }] });
        }
        if (url.includes("/api/products") && url.includes("page=2")) {
          return jsonResponse({
            data: [
              {
                ...SAMPLE_PRODUCTS[0],
                id: "p-2",
                sku: "SD-ELEC-002",
                name: "Page 2 Keyboard",
                pricePaise: 349900,
                stockQuantity: 0,
              },
            ],
            meta: { page: 2, pageSize: 20, total: 21 },
          });
        }
        if (url.includes("/api/products")) {
          return jsonResponse({
            data: SAMPLE_PRODUCTS,
            meta: { page: 1, pageSize: 20, total: 21 },
          });
        }
        return jsonResponse({ data: [] });
      });

    renderApp("/products");

    expect(await screen.findByText("Wireless Mouse")).toBeInTheDocument();
    expect(screen.getByText("₹1,999.00")).toBeInTheDocument();
    expect(screen.getByText("Low stock")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Next" }));

    expect(await screen.findByText("Page 2 Keyboard")).toBeInTheDocument();
    expect(screen.getByText("Out of stock")).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(([u]) => String(u).includes("page=2")),
    ).toBe(true);
  });

  it("shows valid-transitions-only dropdown and handles 409 conflict on Orders", async () => {
    useAuthStore.getState().setAuth("tok-admin", ADMIN_USER);

    const pendingOrder: Order = {
      id: "ord-1",
      orderNumber: "ORD-000001",
      customerId: "cust-1",
      customer: { id: "cust-1", customerCode: "CUST-000001", name: "Asha Rao" },
      status: "PENDING",
      subtotalPaise: 199900,
      discountPaise: 0,
      totalPaise: 199900,
      paymentMethod: "UPI",
      shippingState: "Karnataka",
      placedAt: "2026-12-01T10:00:00.000Z",
      isSynthetic: false,
      createdAt: "2026-12-01T10:00:00.000Z",
      updatedAt: "2026-12-01T10:00:00.000Z",
      items: [
        {
          id: "oi-1",
          productId: "p-1",
          quantity: 1,
          unitPricePaise: 199900,
          lineTotalPaise: 199900,
          product: { id: "p-1", name: "Wireless Mouse", sku: "SD-ELEC-001" },
        },
      ],
      payment: {
        id: "pay-1",
        method: "UPI",
        status: "PENDING",
        amountPaise: 199900,
        paidAt: null,
      },
    };

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("/api/auth/me")) {
        return jsonResponse({ data: { user: ADMIN_USER } });
      }
      if (url.includes("/api/orders/ord-1/status") && init?.method === "PUT") {
        return jsonResponse(
          { error: { code: "CONFLICT", message: "Order status modified concurrently" } },
          409,
        );
      }
      if (url.includes("/api/orders/ord-1")) {
        return jsonResponse({ data: pendingOrder });
      }
      if (url.includes("/api/orders")) {
        return jsonResponse({
          data: [pendingOrder],
          meta: { page: 1, pageSize: 20, total: 1 },
        });
      }
      return jsonResponse({ data: [] });
    });

    renderApp("/orders");

    expect(await screen.findByText("ORD-000001")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "View" }));

    const select = await screen.findByLabelText("Update status");
    const options = within(select)
      .getAllByRole("option")
      .map((o) => o.textContent);
    expect(options).toEqual(["Select next status…", "CONFIRMED", "CANCELLED"]);

    fireEvent.change(select, { target: { value: "CONFIRMED" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Order status modified concurrently",
    );
  });

  it("shows friendly message on 429 rate limit", async () => {
    useAuthStore.getState().setAuth("tok-admin", ADMIN_USER);

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/auth/me")) {
        return jsonResponse({ data: { user: ADMIN_USER } });
      }
      if (url.includes("/api/customers")) {
        return jsonResponse(
          { error: { code: "RATE_LIMITED", message: "Rate limit exceeded" } },
          429,
        );
      }
      return jsonResponse({ data: [] });
    });

    renderApp("/customers");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Too many requests. Please wait a moment and try again.",
    );
  });
});
