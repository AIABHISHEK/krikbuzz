import { getToken } from "../auth/tokenStorage";

export interface FieldError {
  field: string;
  message: string;
}

/** A failed API call, with the server's message and per-field details when it sent them. */
export class ApiError extends Error {
  readonly status: number;
  readonly details: FieldError[];
  /** The whole JSON error body, for errors that carry data (a 409 returns the existing prediction). */
  readonly body: unknown;

  constructor(status: number, message: string, details: FieldError[] = [], body: unknown = null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.details = details;
    this.body = body;
  }

  /** The message for one form field, if the server sent one. */
  fieldMessage(field: string): string | undefined {
    return this.details.find((d) => d.field === field)?.message;
  }
}

export const NETWORK_ERROR_MESSAGE = "Can't reach the server. Check your connection.";
export const SERVER_ERROR_MESSAGE = "Something went wrong on the server. Try again.";

interface RequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  signal?: AbortSignal;
  /** Send this token instead of the saved one (log out clears it first, then tidies up). */
  token?: string;
}

/**
 * Calls the API with JSON in and out and the saved token as a Bearer header.
 * Paths are relative (`/api/...`): Vite proxies them to the server in development.
 */
export async function apiFetch<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json" };
  const token = options.token ?? getToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  let body: string | undefined;
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(options.body);
  }

  let res: Response;
  try {
    res = await fetch(path, {
      method: options.method ?? (body === undefined ? "GET" : "POST"),
      headers,
      ...(body === undefined ? {} : { body }),
      ...(options.signal ? { signal: options.signal } : {}),
    });
  } catch (err) {
    if (options.signal?.aborted) throw err;
    throw new ApiError(0, NETWORK_ERROR_MESSAGE);
  }

  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const payload = (data ?? {}) as { error?: unknown; details?: unknown };
    const message =
      res.status >= 500 || typeof payload.error !== "string" ? SERVER_ERROR_MESSAGE : payload.error;
    const details = Array.isArray(payload.details) ? (payload.details as FieldError[]) : [];
    throw new ApiError(res.status, message, details, data);
  }
  return data as T;
}
