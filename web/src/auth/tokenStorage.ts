// Where the login token is kept between visits.
//
// Known trade-off, accepted for now (see docs/PROGRESS.md, "Revisit later"):
// localStorage can be read by any script running on the page, so a cross-site
// scripting (XSS) bug would let an attacker steal the token. It is used because it
// survives reloads and works offline for the PWA. React escapes rendered text, and the
// app never renders raw HTML, which keeps that risk low. The safer option to revisit is
// an httpOnly, SameSite cookie set by the server.

const KEY = "krikbuzz.token";

export function getToken(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    // Storage can be unavailable (privacy mode, blocked cookies): act signed out.
    return null;
  }
}

export function setToken(token: string): void {
  try {
    localStorage.setItem(KEY, token);
  } catch {
    // Without storage the fan stays signed in until the tab is reloaded.
  }
}

export function clearToken(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Nothing stored, nothing to clear.
  }
}
