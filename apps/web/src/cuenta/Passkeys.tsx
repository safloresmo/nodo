import { useState } from "react";
import { clienteAuth, mensajeDeAuth } from "../sesion/cliente.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Cargando, ErrorCarga } from "../ui/Estados.tsx";

export function Passkeys() {
  const lista = clienteAuth.useListPasskeys();
  const avisar = useAviso();
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  async function registrar() {
    setOcupado(true);
    setError(null);
    const { error } = await clienteAuth.passkey.addPasskey({ name: "Passkey de este dispositivo" });
    if (error) setError(mensajeDeAuth(error as { status?: number; message?: string }, "No se pudo registrar la passkey."));
    else avisar("Passkey registrada");
    setOcupado(false);
  }

  const datos = lista.data ?? undefined;
  return (
    <section className="hoja" aria-labelledby="t-passkeys">
      <h2 id="t-passkeys">Passkeys</h2>
      <p className="gris">Entra con la huella, el rostro o el PIN de tu dispositivo, sin escribir la contraseña ni un código.</p>
      {lista.error ? (
        <ErrorCarga que="tus passkeys" error={new Error(lista.error.message)} reintentar={() => void lista.refetch()} />
      ) : !datos ? (
        <Cargando que="tus passkeys" />
      ) : datos.length === 0 ? (
        <p className="estado">Aún no tienes ninguna passkey en tu cuenta.</p>
      ) : (
        <ul className="filas">
          {datos.map((p) => (
            <li key={p.id} className="fila">
              <span className="crece">{p.name || "Passkey"}</span>
              <span className="gris">{new Date(p.createdAt).toLocaleDateString("es-MX", { day: "numeric", month: "short", year: "numeric" })}</span>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p className="error-formulario" role="alert">
          {error}
        </p>
      )}
      <div className="pie-hoja">
        <button type="button" className="boton pri" disabled={ocupado} onClick={registrar}>
          Registrar una passkey
        </button>
      </div>
    </section>
  );
}
