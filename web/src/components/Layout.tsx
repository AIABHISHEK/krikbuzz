import { Link, Outlet, useLocation } from "react-router";
import { useAuth } from "../auth/context";

function AccountActions() {
  const { state, logout } = useAuth();
  const location = useLocation();
  if (state.status === "loading") return null;
  if (state.status === "signedOut") {
    return (
      // After logging in, come back to the page the fan was on.
      <Link className="kb-button kb-button--quiet" to="/login" state={{ from: location.pathname }}>
        Log in
      </Link>
    );
  }
  return (
    <div className="kb-appbar__user">
      {state.user.role === "admin" && (
        <Link className="kb-button kb-button--quiet" to="/admin">
          Admin
        </Link>
      )}
      <span>{state.user.name}</span>
      <button className="kb-button kb-button--quiet" type="button" onClick={logout}>
        Log out
      </button>
    </div>
  );
}

/** App shell: skip link, app bar with the wordmark and account actions, then the page. */
export function Layout() {
  return (
    <div className="kb app">
      <a className="kb-skip" href="#main">
        Skip to content
      </a>
      <header className="kb-appbar">
        <Link className="kb-wordmark" to="/">
          Krikbuzz Live
        </Link>
        <AccountActions />
      </header>
      <main id="main" tabIndex={-1}>
        <Outlet />
      </main>
    </div>
  );
}
