import { type FormEvent, useState } from "react";
import { Link, useSearch } from "wouter";
import { LogoVivo } from "../marco/LogoVivo.tsx";
import { Campo } from "../ui/Campo.tsx";
import { FormularioDeCodigo } from "../cuenta/Codigo.tsx";
import { clienteAuth, mensajeDeAuth } from "./cliente.ts";
import { useSesion } from "./SesionProvider.tsx";
import { rutaSegura } from "./ruta.ts";
import "./sesion.css";

export function Entrar() {
  const { recargar } = useSesion();
  const volver = new URLSearchParams(useSearch()).get("volver");
  const [correo, setCorreo] = useState("");
  const [clave, setClave] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [pideCodigo, setPideCodigo] = useState(false);

  // si un cliente MCP mandó a esta persona a entrar, la librería la lleva de vuelta a la autorización al terminar
  const deOAuth = new URLSearchParams(location.search).has("sig");
  const terminar = () => (deOAuth ? void setTimeout(() => void recargar(), 4000) : recargar());

  async function enviar(e: FormEvent) {
    e.preventDefault();
    setOcupado(true);
    setError(null);
    const { data, error } = await clienteAuth.signIn.email({ email: correo.trim(), password: clave });
    if (error) {
      setError(mensajeDeAuth(error, "No se pudo entrar. Inténtalo otra vez."));
      setOcupado(false);
    } else if ((data as { twoFactorRedirect?: boolean } | null)?.twoFactorRedirect) {
      // con verificación en dos pasos todavía no hay sesión: falta el código
      setPideCodigo(true);
      setOcupado(false);
    } else await terminar();
  }

  async function conPasskey() {
    setOcupado(true);
    setError(null);
    const r = await clienteAuth.signIn.passkey();
    if (r?.error) {
      setError(mensajeDeAuth(r.error, "No se pudo entrar con la passkey. Usa tu correo y contraseña."));
      setOcupado(false);
    } else await terminar();
  }

  const aRegistro = volver ? `/registro?volver=${encodeURIComponent(volver)}` : "/registro";
  return (
    <div className="pagina-acceso">
      <LogoVivo />
      <h1 className="titulo-pagina">Entrar</h1>
      <div className="hoja">
        {pideCodigo ? (
          <FormularioDeCodigo
            alListo={terminar}
            alVolver={() => {
              setPideCodigo(false);
              setClave("");
            }}
          />
        ) : (
          <>
            <form className="formulario" onSubmit={enviar} noValidate>
              <Campo etiqueta="Correo" type="email" autoComplete="username webauthn" value={correo} onChange={(e) => setCorreo(e.target.value)} required />
              <Campo etiqueta="Contraseña" type="password" autoComplete="current-password webauthn" value={clave} onChange={(e) => setClave(e.target.value)} required />
              {error && (
                <p className="error-formulario" role="alert">
                  {error}
                </p>
              )}
              <button className="boton pri" type="submit" disabled={ocupado || !correo || !clave}>
                Entrar
              </button>
            </form>
            <div className="alterno">
              <button className="boton" type="button" disabled={ocupado} onClick={conPasskey}>
                Entrar con passkey
              </button>
            </div>
          </>
        )}
      </div>
      <p className="pie">
        ¿Tienes un código de invitación? <Link href={aRegistro}>Crear cuenta</Link>
        <br />
        ¿No tienes? <Link href="/solicitar-acceso">Solicitar acceso</Link>
      </p>
    </div>
  );
}
