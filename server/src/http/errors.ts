import type { z } from "zod";

/** An error with an HTTP status that is safe to show to the client. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

function parseOr400<T extends z.ZodType>(schema: T, input: unknown, message: string): z.infer<T> {
  const result = schema.safeParse(input ?? {});
  if (!result.success) {
    const details = result.error.issues.map((i) => ({ field: i.path.join("."), message: i.message }));
    throw Object.assign(new HttpError(400, message), { details });
  }
  return result.data;
}

/** Parse a request body with a zod schema, throwing a 400 with field details on failure. */
export function parseBody<T extends z.ZodType>(schema: T, body: unknown): z.infer<T> {
  return parseOr400(schema, body, "Invalid request body");
}

/** Parse query-string parameters with a zod schema, throwing a 400 with field details on failure. */
export function parseQuery<T extends z.ZodType>(schema: T, query: unknown): z.infer<T> {
  return parseOr400(schema, query, "Invalid query parameters");
}
