import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AppLayout } from "./components/Layout";
import { ForbiddenPage } from "./features/auth/ForbiddenPage";
import { LoginPage } from "./features/auth/LoginPage";
import { NotFoundPage } from "./features/auth/NotFoundPage";
import { ProtectedRoute, RoleRoute } from "./features/auth/ProtectedRoute";
import { CustomersPage } from "./features/customers/CustomersPage";
import { OrdersPage } from "./features/orders/OrdersPage";
import { ProductsPage } from "./features/products/ProductsPage";
import { appQueryClient } from "./lib/queryClient";
import { getDefaultRouteForRole, useAuthStore } from "./stores/authStore";

function HomeRedirect() {
  const user = useAuthStore((s) => s.user);
  const target = user ? getDefaultRouteForRole(user.role) : "/login";
  return <Navigate to={target} replace />;
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route element={<ProtectedRoute />}>
        <Route element={<AppLayout />}>
          <Route path="/" element={<HomeRedirect />} />
          <Route
            path="/products"
            element={
              <RoleRoute section="products">
                <ProductsPage />
              </RoleRoute>
            }
          />
          <Route
            path="/customers"
            element={
              <RoleRoute section="customers">
                <CustomersPage />
              </RoleRoute>
            }
          />
          <Route
            path="/orders"
            element={
              <RoleRoute section="orders">
                <OrdersPage />
              </RoleRoute>
            }
          />
          <Route path="/forbidden" element={<ForbiddenPage />} />
        </Route>
      </Route>
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}

export default function App({
  queryClient = appQueryClient,
}: {
  queryClient?: QueryClient;
}) {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </QueryClientProvider>
  );
}
