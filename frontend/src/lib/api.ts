import { useAuthStore } from "../stores/authStore";
import type { ApiErrorPayload, ApiValidationIssue } from "../types/api";
import { appQueryClient } from "./queryClient";

export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: ApiValidationIssue[] | Record<string, unknown>;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: ApiValidationIssue[] | Record<string, unknown>,
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function getBaseUrl(): string {
  const raw = import.meta.env.VITE_API_URL as string | undefined;
  return raw?.trim().replace(/\/+$/, "") ?? "";
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const baseUrl = getBaseUrl();
  const url = `${baseUrl}${path.startsWith("/") ? path : `/${path}`}`;
  const token = useAuthStore.getState().accessToken;

  const headers = new Headers(options.headers);
  if (!headers.has("Accept")) {
    headers.set("Accept", "application/json");
  }
  if (options.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  const response = await fetch(url, {
    ...options,
    headers,
  });

  if (response.status === 204) {
    return undefined as T;
  }

  let body: unknown = null;
  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    body = await response.json().catch(() => null);
  }

  if (!response.ok) {
    if (
      response.status === 401 &&
      token &&
      !path.startsWith("/api/auth/login")
    ) {
      useAuthStore
        .getState()
        .clearAuth("Your session has expired. Please sign in again.");
      appQueryClient.clear();
    }

    if (response.status === 429) {
      throw new ApiError(
        429,
        "RATE_LIMITED",
        "Too many requests. Please wait a moment and try again.",
      );
    }

    const payload = body as ApiErrorPayload | null;
    const code = payload?.error?.code ?? "HTTP_ERROR";
    const message =
      payload?.error?.message ?? `Request failed with HTTP ${response.status}`;
    throw new ApiError(
      response.status,
      code,
      message,
      payload?.error?.details,
    );
  }

  return body as T;
}
