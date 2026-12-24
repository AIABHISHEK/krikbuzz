import { useState } from "react";
import { Link, Navigate } from "react-router";
import { useAuth } from "../auth/context";
import { TextField } from "../components/TextField";
import { useDocumentTitle } from "../hooks/useDocumentTitle";
import { useAuthForm, useReturnPath } from "./useAuthForm";

export function SignupPage() {
  useDocumentTitle("Create an account");
  const { state, signup } = useAuth();
  const returnTo = useReturnPath();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const form = useAuthForm(() => signup({ name, email, password }));

  if (state.status === "signedIn") return <Navigate to={returnTo} replace />;

  return (
    <div className="page page--narrow">
      <h1 className="page__title">Create an account</h1>
      <form className="auth-form" onSubmit={form.onSubmit} noValidate>
        {form.formError && (
          <p className="auth-form__error" role="alert">
            {form.formError}
          </p>
        )}
        <TextField
          label="Display name"
          autoComplete="nickname"
          maxLength={50}
          value={name}
          onChange={(e) => setName(e.target.value)}
          hint="Shown on the leaderboard and in chat."
          error={form.fieldError("name")}
        />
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
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          hint="At least 8 characters."
          error={form.fieldError("password")}
        />
        <button className="kb-button kb-button--primary kb-button--block" type="submit" disabled={form.submitting}>
          {form.submitting ? "Creating account" : "Create account"}
        </button>
      </form>
      <p className="auth-form__switch">
        Already have an account?{" "}
        <Link to="/login" state={{ from: returnTo }}>
          Log in
        </Link>
      </p>
    </div>
  );
}
