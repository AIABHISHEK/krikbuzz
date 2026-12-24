import { useId, type InputHTMLAttributes } from "react";

interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "id"> {
  label: string;
  hint?: string | undefined;
  error?: string | undefined;
}

/** Labelled input from the design system (TextField): visible label, hint, field error. */
export function TextField({ label, hint, error, ...input }: TextFieldProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(" ") || undefined;

  return (
    <div className={error ? "kb-field kb-field--invalid" : "kb-field"}>
      <label className="kb-field__label" htmlFor={id}>
        {label}
      </label>
      <input
        className="kb-field__input"
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        {...input}
      />
      {hint && (
        <p className="kb-field__hint" id={hintId}>
          {hint}
        </p>
      )}
      {error && (
        <p className="kb-field__error" id={errorId}>
          {error}
        </p>
      )}
    </div>
  );
}
