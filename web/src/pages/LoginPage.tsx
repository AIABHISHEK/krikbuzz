import { useState } from "react";
import { Link, Navigate } from "react-router";
import { useAuth } from "../auth/context";
import { TextField } from "../components/TextField";
import { useDocumentTitle } from "../hooks/useDocumentTitle";
import { useAuthForm, useReturnPath } from "./useAuthForm";

export function LoginPage() {
  useDocumentTitle("Log in");
  const { state, login } = useAuth();
  const returnTo = useReturnPath();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const form = useAuthForm(() => login(email, password));

  if (state.status === "signedIn") return <Navigate to={returnTo} replace />;

  return (
    <div className="page page--narrow">
      <h1 className="page__title">Log in</h1>
      <form className="auth-form" onSubmit={form.onSubmit} noValidate>
        {form.formError && (
          <p className="auth-form__error" role="alert">
            {form.formError}
          </p>
        )}
        <TextField
          label="Email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={form.fieldError("email")}
        />
        <TextField
          label="Password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={form.fieldError("password")}
        />
        <button className="kb-button kb-button--primary kb-button--block" type="submit" disabled={form.submitting}>
          {form.submitting ? "Logging in" : "Log in"}
        </button>
      </form>
      <p className="auth-form__switch">
        New here?{" "}
        <Link to="/signup" state={{ from: returnTo }}>
          Create an account
        </Link>
      </p>
    </div>
  );
}
