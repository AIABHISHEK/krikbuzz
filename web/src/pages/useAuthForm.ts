import { useState, type FormEvent } from "react";
import { useLocation } from "react-router";
import { ApiError, NETWORK_ERROR_MESSAGE } from "../api/client";

/** Submit state shared by the login and signup forms. */
export function useAuthForm(submit: () => Promise<void>) {
  const [error, setError] = useState<ApiError | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await submit();
    } catch (err) {
      setError(err instanceof ApiError ? err : new ApiError(0, NETWORK_ERROR_MESSAGE));
    } finally {
      setSubmitting(false);
    }
  }

  return {
    onSubmit,
    submitting,
    fieldError: (field: string) => error?.fieldMessage(field),
    // Errors without field details (wrong password, email taken, offline) show above the form.
    formError: error && error.details.length === 0 ? error.message : null,
  };
}

/** Where to go after signing in: back to the page that sent the fan here, else home. */
export function useReturnPath(): string {
  const from = (useLocation().state as { from?: unknown } | null)?.from;
  // Only same-app paths: "/match/demo" yes, "//other.site" or "https://..." no.
  // Never back to the login or signup page itself.
  if (typeof from !== "string" || !from.startsWith("/") || from.startsWith("//")) return "/";
  return from === "/login" || from === "/signup" ? "/" : from;
}
