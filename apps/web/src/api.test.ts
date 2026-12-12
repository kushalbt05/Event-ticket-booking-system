import { afterEach, describe, expect, it, vi } from "vitest";
import { apiRequest } from "./api";

afterEach(() => vi.restoreAllMocks());

describe("apiRequest", () => {
  it("attaches bearer authentication and JSON headers to a protected write", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));

    await expect(apiRequest<{ ok: boolean }>("/api/events", "test-token", {
      method: "POST",
      body: JSON.stringify({ name: "Night Market" }),
    })).resolves.toEqual({ ok: true });

    const headers = new Headers(fetchMock.mock.calls[0]?.[1]?.headers);
    expect(headers.get("Authorization")).toBe("Bearer test-token");
    expect(headers.get("Content-Type")).toBe("application/json");
  });

  it("surfaces API error messages and status codes", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ error: "Not enough tickets are available." }), { status: 409 }));

    await expect(apiRequest("/api/events/event-1/book", "test-token", { method: "POST", body: "{}" }))
      .rejects.toMatchObject({ message: "Not enough tickets are available.", status: 409 });
  });

  it("gives a clear message when the API cannot be reached", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("fetch failed"));

    await expect(apiRequest("/api/events", "test-token"))
      .rejects.toThrow("Check that the API is running");
  });
});
