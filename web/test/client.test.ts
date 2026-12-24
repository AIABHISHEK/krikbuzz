import { describe, expect, it } from "vitest";
import { ApiError, apiFetch, NETWORK_ERROR_MESSAGE, SERVER_ERROR_MESSAGE } from "../src/api/client";
import { setToken } from "../src/auth/tokenStorage";
import { mockApi } from "./helpers";

describe("apiFetch", () => {
  it("sends the saved token as a Bearer header and JSON bodies", async () => {
    setToken("abc123");
    const fetchMock = mockApi({ "POST /api/things": () => ({ body: { ok: true } }) });

    await expect(apiFetch("/api/things", { body: { a: 1 } })).resolves.toEqual({ ok: true });

    const init = fetchMock.mock.calls[0]![1]!;
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer abc123");
    expect(headers["Content-Type"]).toBe("application/json");
    expect(init.body).toBe('{"a":1}');
  });

  it("sends no Authorization header when signed out", async () => {
    const fetchMock = mockApi({ "GET /api/things": () => ({ body: {} }) });
    await apiFetch("/api/things");
    expect((fetchMock.mock.calls[0]![1]!.headers as Record<string, string>).Authorization).toBeUndefined();
  });

  it("turns an error response into an ApiError with field details", async () => {
    mockApi({
      "POST /api/auth/signup": () => ({
        status: 400,
        body: { error: "Invalid request body", details: [{ field: "password", message: "Use at least 8 characters" }] },
      }),
    });

    const err = await apiFetch("/api/auth/signup", { body: {} }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(400);
    expect((err as ApiError).fieldMessage("password")).toBe("Use at least 8 characters");
  });

  it("hides server error text behind a plain message on 5xx", async () => {
    mockApi({ "GET /api/things": () => ({ status: 500, body: { error: "Internal server error" } }) });
    await expect(apiFetch("/api/things")).rejects.toMatchObject({ status: 500, message: SERVER_ERROR_MESSAGE });
  });

  it("reports an unreachable server as a network error", async () => {
    mockApi({ "GET /api/things": () => Promise.reject(new TypeError("Failed to fetch")) });
    await expect(apiFetch("/api/things")).rejects.toMatchObject({ status: 0, message: NETWORK_ERROR_MESSAGE });
  });
});
