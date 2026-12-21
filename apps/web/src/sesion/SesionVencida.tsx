import { type FormEvent, useState } from "react";
import { Campo } from "../ui/Campo.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { clienteAuth, mensajeDeAuth } from "./cliente.ts";

/**
 * La sesión venció con una pantalla abierta: se vuelve a entrar encima de ella, sin recargarla,
 * para no perder lo que se estaba escribiendo. Lo que falló se repite después a mano.
 */
export function SesionVencida({ abierta, alEntrar, alCerrar }: { abierta: boolean; alEntrar: () => Promise<void>; alCerrar: () => void }) {
  const [correo, setCorreo] = useState("");
  const [clave, setClave] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const volver = encodeURIComponent(location.pathname + location.search);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    setOcupado(true);
    setError(null);
    const { error } = await clienteAuth.signIn.email({ email: correo.trim(), password: clave });
    if (error) setError(mensajeDeAuth(error, "No se pudo entrar. Inténtalo otra vez."));
    else {
      setClave("");
      await alEntrar();
    }
    setOcupado(false);
  }

  return (
    <Dialogo abierto={abierta} onCerrar={alCerrar} titulo="Tu sesión venció">
      <p>Entra de nuevo para seguir. Lo que tenías abierto sigue aquí; cuando entres, repite el último paso.</p>
      <form className="formulario" onSubmit={enviar} noValidate>
        <Campo etiqueta="Correo" type="email" autoComplete="username" value={correo} onChange={(e) => setCorreo(e.target.value)} required autoFocus />
        <Campo etiqueta="Contraseña" type="password" autoComplete="current-password" value={clave} onChange={(e) => setClave(e.target.value)} required />
        {error && (
          <p className="error-formulario" role="alert">
            {error}
          </p>
        )}
        <div className="acciones">
          <a className="boton enlace-boton" href={`/entrar?volver=${volver}`}>
            Otras formas de entrar
          </a>
          <button type="submit" className="boton pri" disabled={ocupado || !correo || !clave}>
            Entrar
          </button>
        </div>
      </form>
    </Dialogo>
  );
}
