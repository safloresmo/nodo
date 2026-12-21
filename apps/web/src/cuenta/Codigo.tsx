import { type FormEvent, useState } from "react";
import { Campo } from "../ui/Campo.tsx";
import { clienteAuth, mensajeDeAuth } from "../sesion/cliente.ts";

/** El paso de código al entrar con contraseña: el de la app de verificación o, si no se tiene a mano, uno de respaldo. */
export function FormularioDeCodigo({ alListo, alVolver }: { alListo: () => void | Promise<void>; alVolver: () => void }) {
  const [respaldo, setRespaldo] = useState(false);
  const [codigo, setCodigo] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    setOcupado(true);
    setError(null);
    const limpio = codigo.replace(/\s/g, "");
    const { error } = respaldo ? await clienteAuth.twoFactor.verifyBackupCode({ code: limpio }) : await clienteAuth.twoFactor.verifyTotp({ code: limpio });
    if (error) {
      setError(mensajeDeAuth(error, "No se pudo verificar el código. Inténtalo otra vez."));
      setOcupado(false);
    } else await alListo();
  }

  return (
    <form className="formulario" onSubmit={enviar} noValidate>
      <p className="gris">{respaldo ? "Escribe uno de tus códigos de respaldo. Cada uno sirve una sola vez." : "Escribe el código de 6 dígitos que muestra tu app de verificación."}</p>
      {respaldo ? (
        <Campo key="r" etiqueta="Código de respaldo" value={codigo} onChange={(e) => setCodigo(e.target.value)} autoComplete="one-time-code" autoCapitalize="off" spellCheck={false} autoFocus required />
      ) : (
        <Campo key="t" etiqueta="Código de verificación" value={codigo} onChange={(e) => setCodigo(e.target.value)} inputMode="numeric" autoComplete="one-time-code" maxLength={8} spellCheck={false} autoFocus required />
      )}
      {error && (
        <p className="error-formulario" role="alert">
          {error}
        </p>
      )}
      <button className="boton pri" type="submit" disabled={ocupado || !codigo.trim()}>
        Verificar
      </button>
      <div className="alterno">
        <button
          className="boton"
          type="button"
          onClick={() => {
            setRespaldo(!respaldo);
            setCodigo("");
            setError(null);
          }}
        >
          {respaldo ? "Usar el código de la app" : "Usar un código de respaldo"}
        </button>
        <button className="boton texto" type="button" onClick={alVolver}>
          Volver
        </button>
      </div>
    </form>
  );
}
