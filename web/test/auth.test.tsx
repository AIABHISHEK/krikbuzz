import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { clearToken, getToken, setToken } from "../src/auth/tokenStorage";
import { deferred, demoMatch, fan, mockApi, renderApp } from "./helpers";

const matches = { "GET /api/matches": () => ({ body: { matches: [demoMatch] } }) };

describe("signing in", () => {
  it("logs in, saves the token and shows the fan's name", async () => {
    mockApi({ ...matches, "POST /api/auth/login": () => ({ body: { token: "tok-1", user: fan } }) });
    renderApp("/login");

    await userEvent.type(screen.getByLabelText("Email"), "asha@example.com");
    await userEvent.type(screen.getByLabelText("Password"), "password123");
    await userEvent.click(screen.getByRole("button", { name: "Log in" }));

    expect(await screen.findByText("Asha")).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "Matches" })).toBeInTheDocument();
    expect(getToken()).toBe("tok-1");
  });

  it("shows the server's message when the password is wrong", async () => {
    mockApi({ "POST /api/auth/login": () => ({ status: 401, body: { error: "Invalid email or password" } }) });
    renderApp("/login");

    await userEvent.type(screen.getByLabelText("Email"), "asha@example.com");
    await userEvent.type(screen.getByLabelText("Password"), "wrong-password");
    await userEvent.click(screen.getByRole("button", { name: "Log in" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid email or password");
    expect(getToken()).toBeNull();
  });

  it("shows signup field errors next to their fields", async () => {
    mockApi({
      "POST /api/auth/signup": () => ({
        status: 400,
        body: {
          error: "Invalid request body",
          details: [
            { field: "password", message: "Use at least 8 characters" },
            { field: "name", message: "Enter a display name" },
          ],
        },
      }),
    });
    renderApp("/signup");

    await userEvent.type(screen.getByLabelText("Email"), "asha@example.com");
    await userEvent.type(screen.getByLabelText("Password"), "short");
    await userEvent.click(screen.getByRole("button", { name: "Create account" }));

    const password = screen.getByLabelText("Password");
    await waitFor(() => expect(password).toHaveAttribute("aria-invalid", "true"));
    expect(password).toHaveAccessibleDescription("At least 8 characters. Use at least 8 characters");
    expect(screen.getByLabelText("Display name")).toHaveAccessibleDescription(
      "Shown on the leaderboard and in chat. Enter a display name",
    );
    expect(screen.getByLabelText("Email")).not.toHaveAttribute("aria-invalid");
  });
});

describe("saved token", () => {
  it("restores the fan from a saved token on load", async () => {
    setToken("tok-1");
    mockApi({ ...matches, "GET /api/auth/me": () => ({ body: { user: fan } }) });
    renderApp("/");

    expect(await screen.findByText("Asha")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Log out" })).toBeInTheDocument();
  });

  it("clears a token the server rejects and shows Log in", async () => {
    setToken("expired");
    mockApi({ ...matches, "GET /api/auth/me": () => ({ status: 401, body: { error: "Unauthorized" } }) });
    renderApp("/");

    expect(await screen.findByRole("link", { name: "Log in" })).toBeInTheDocument();
    expect(getToken()).toBeNull();
  });

  it("keeps the token when the server is unreachable", async () => {
    setToken("tok-1");
    mockApi({ ...matches, "GET /api/auth/me": () => Promise.reject(new TypeError("Failed to fetch")) });
    renderApp("/");

    expect(await screen.findByRole("link", { name: "Log in" })).toBeInTheDocument();
    expect(getToken()).toBe("tok-1");
  });

  it("logs out and forgets the token", async () => {
    setToken("tok-1");
    mockApi({ ...matches, "GET /api/auth/me": () => ({ body: { user: fan } }) });
    renderApp("/");

    await userEvent.click(await screen.findByRole("button", { name: "Log out" }));
    expect(screen.getByRole("link", { name: "Log in" })).toBeInTheDocument();
    expect(getToken()).toBeNull();
  });
});

describe("slow token check", () => {
  it("a late 401 for the old token does not undo a new login", async () => {
    setToken("old-token");
    const me = deferred();
    mockApi({
      ...matches,
      "GET /api/auth/me": () => me.promise,
      "POST /api/auth/login": () => ({ body: { token: "new-token", user: fan } }),
    });
    renderApp("/login");

    await userEvent.type(screen.getByLabelText("Email"), "asha@example.com");
    await userEvent.type(screen.getByLabelText("Password"), "password123");
    await userEvent.click(screen.getByRole("button", { name: "Log in" }));
    expect(await screen.findByText("Asha")).toBeInTheDocument();

    me.resolve({ status: 401, body: { error: "Unauthorized" } });
    await new Promise((r) => setTimeout(r, 20));
    expect(getToken()).toBe("new-token");
    expect(screen.getByText("Asha")).toBeInTheDocument();
  });

  it("a token removed in another tab during the check ends signed out, not stuck loading", async () => {
    setToken("tok-1");
    const me = deferred();
    mockApi({ ...matches, "GET /api/auth/me": () => me.promise });
    renderApp("/");

    // Logging out in another tab clears the shared localStorage while this tab is checking.
    clearToken();
    me.resolve({ body: { user: fan } });

    expect(await screen.findByRole("link", { name: "Log in" })).toBeInTheDocument();
    expect(screen.queryByText("Asha")).not.toBeInTheDocument();
  });
});

describe("after logging in", () => {
  it("returns to the page the fan was on", async () => {
    mockApi({
      "GET /api/matches/demo/scorecard": () => ({
        body: { match: demoMatch, gameNo: 3, scorecard: { oversPerInnings: 5, innings: [], result: null } },
      }),
      "POST /api/auth/login": () => ({ body: { token: "tok-1", user: fan } }),
    });
    renderApp("/match/demo");

    await userEvent.click(await screen.findByRole("link", { name: "Log in" }));
    await userEvent.type(screen.getByLabelText("Email"), "asha@example.com");
    await userEvent.type(screen.getByLabelText("Password"), "password123");
    await userEvent.click(screen.getByRole("button", { name: "Log in" }));

    expect(await screen.findByRole("heading", { level: 1, name: demoMatch.title })).toBeInTheDocument();
  });

  it("names the page in the browser tab", async () => {
    mockApi({});
    renderApp("/login");
    await waitFor(() => expect(document.title).toBe("Log in | Krikbuzz Live"));
  });
});
