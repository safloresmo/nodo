import { type FormEvent, type ReactNode, useCallback, useRef, useState } from "react";
import { Campo } from "../ui/Campo.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { clienteAuth, mensajeDeAuth } from "../sesion/cliente.ts";
import { FormularioDeCodigo } from "./Codigo.tsx";
import { esReautenticar } from "./mensajes.ts";

/** Entrar otra vez encima de la pantalla, sin perder lo escrito: abre una sesión nueva, que cuenta como reciente. */
function ConfirmarIdentidad({ abierta, alListo, alCerrar }: { abierta: boolean; alListo: () => void; alCerrar: () => void }) {
  const [correo, setCorreo] = useState("");
  const [clave, setClave] = useState("");
  const [codigo, setCodigo] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const listo = () => {
    setClave("");
    setCodigo(false);
    alListo();
  };

  async function enviar(e: FormEvent) {
    e.preventDefault();
    setOcupado(true);
    setError(null);
    const { data, error } = await clienteAuth.signIn.email({ email: correo.trim(), password: clave });
    if (error) setError(mensajeDeAuth(error, "No se pudo confirmar. Inténtalo otra vez."));
    else if ((data as { twoFactorRedirect?: boolean } | null)?.twoFactorRedirect) setCodigo(true);
    else listo();
    setOcupado(false);
  }

  async function conPasskey() {
    setOcupado(true);
    setError(null);
    const r = await clienteAuth.signIn.passkey();
    if (r?.error) setError(mensajeDeAuth(r.error, "No se pudo confirmar con la passkey. Usa tu correo y contraseña."));
    else listo();
    setOcupado(false);
  }

  return (
    <Dialogo abierto={abierta} onCerrar={alCerrar} titulo="Confirma que eres tú">
      {codigo ? (
        <FormularioDeCodigo alListo={listo} alVolver={() => setCodigo(false)} />
      ) : (
        <form className="formulario" onSubmit={enviar} noValidate>
          <p>Por seguridad, esto pide haber entrado hace pocos minutos. Vuelve a entrar y se hace al instante.</p>
          <Campo etiqueta="Correo" type="email" autoComplete="username" value={correo} onChange={(e) => setCorreo(e.target.value)} required autoFocus />
          <Campo etiqueta="Contraseña" type="password" autoComplete="current-password" value={clave} onChange={(e) => setClave(e.target.value)} required />
          {error && (
            <p className="error-formulario" role="alert">
              {error}
            </p>
          )}
          <div className="acciones">
            <button type="button" className="boton" disabled={ocupado} onClick={conPasskey}>
              Usar mi passkey
            </button>
            <button type="submit" className="boton pri" disabled={ocupado || !correo || !clave}>
              Confirmar
            </button>
          </div>
        </form>
      )}
    </Dialogo>
  );
}

/**
 * `asegurar(f)` corre `f`; si el servidor responde que la sesión no es reciente, pide entrar de nuevo y la repite una vez.
 * Hay que pintar `dialogo` en algún lugar del componente.
 */
export function useReautenticacion(): { asegurar: <T>(f: () => Promise<T>) => Promise<T>; dialogo: ReactNode } {
  const espera = useRef<((ok: boolean) => void) | null>(null);
  const [abierta, setAbierta] = useState(false);
  const pedir = useCallback(
    () =>
      new Promise<boolean>((resolver) => {
        espera.current = resolver;
        setAbierta(true);
      }),
    [],
  );
  const cerrar = (ok: boolean) => {
    setAbierta(false);
    espera.current?.(ok);
    espera.current = null;
  };
  const asegurar = useCallback(
    async <T,>(f: () => Promise<T>): Promise<T> => {
      try {
        return await f();
      } catch (e) {
        if (esReautenticar(e) && (await pedir())) return f();
        throw e;
      }
    },
    [pedir],
  );
  return { asegurar, dialogo: <ConfirmarIdentidad abierta={abierta} alListo={() => cerrar(true)} alCerrar={() => cerrar(false)} /> };
}
