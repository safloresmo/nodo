import { type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, useId } from "react";
import "./ui.css";

interface Comun {
  etiqueta: string;
  ayuda?: string;
  error?: string | null;
}

/** Campo con etiqueta; el error o la ayuda quedan asociados al control con aria-describedby. */
export function Campo({ etiqueta, ayuda, error, ...resto }: Comun & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  const nota = error || ayuda;
  return (
    <label className={`campo${error ? " con-error" : ""}`}>
      <span>{etiqueta}</span>
      <input {...(!resto.type || resto.type === "text" ? { autoComplete: "off", autoCapitalize: "sentences", enterKeyHint: "done" } : {})} {...resto} aria-invalid={error ? true : undefined} aria-describedby={nota ? id : undefined} />
      {nota && (
        <small id={id} role={error ? "alert" : undefined}>
          {nota}
        </small>
      )}
    </label>
  );
}

export function Selector({ etiqueta, ayuda, error, children, ...resto }: Comun & SelectHTMLAttributes<HTMLSelectElement> & { children: ReactNode }) {
  const id = useId();
  const nota = error || ayuda;
  return (
    <label className={`campo${error ? " con-error" : ""}`}>
      <span>{etiqueta}</span>
      <select {...resto} aria-describedby={nota ? id : undefined}>
        {children}
      </select>
      {nota && <small id={id}>{nota}</small>}
    </label>
  );
}
