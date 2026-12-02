import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "./App.tsx";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("App health status card", () => {
  it("shows loading state and then renders healthy backend response", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ status: "ok" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    render(<App apiUrl="http://localhost:3000/" />);

    expect(screen.getByText("Checking backend health…")).toBeInTheDocument();

    expect(await screen.findByText("Healthy (HTTP 200)")).toBeInTheDocument();
    expect(screen.getByText(/"status": "ok"/)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      "http://localhost:3000/health",
      expect.objectContaining({
        headers: { Accept: "application/json" },
      }),
    );
  });

  it("shows error state on failure and recovers when retry succeeds", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response("Service Unavailable", { status: 503 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ status: "ok" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );

    render(<App apiUrl="http://localhost:3000" />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Request failed with HTTP 503",
    );

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent("Healthy (HTTP 200)");
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("shows configuration error when VITE_API_URL is missing", () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");

    render(<App apiUrl="" />);

    expect(screen.getByRole("alert")).toHaveTextContent(
      "VITE_API_URL is not configured.",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
