import { type FormEvent, useState } from "react";
import { Qr } from "../integraciones/Qr.tsx";
import { clienteAuth, mensajeDeAuth } from "../sesion/cliente.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo } from "../ui/Campo.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";

type Paso = null | "clave" | "escanear" | "respaldo" | "nuevos" | "desactivar";

const grupos = (s: string) => s.replace(/(.{4})(?=.)/g, "$1 ");

/** El secreto va dentro del enlace otpauth:// que se dibuja como QR; se lee de ahí para mostrarlo también escrito. */
const secretoDe = (uri: string): string => {
  try {
    return new URL(uri).searchParams.get("secret") ?? "";
  } catch {
    return "";
  }
};

function CodigosDeRespaldo({ codigos, alCerrar }: { codigos: string[]; alCerrar: () => void }) {
  const avisar = useAviso();
  const texto = codigos.join("\n");
  async function copiar() {
    try {
      await navigator.clipboard.writeText(texto);
      avisar("Códigos copiados");
    } catch {
      avisar("No se pudo copiar. Descárgalos o anótalos.");
    }
  }
  function descargar() {
    const url = URL.createObjectURL(new Blob([`Códigos de respaldo de Nodo\nCada uno sirve una sola vez.\n\n${texto}\n`], { type: "text/plain" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: "nodo-codigos-de-respaldo.txt" });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <div className="formulario">
      <p className="advertencia-cuenta">Guárdalos ahora: no se vuelven a mostrar. Si pierdes tu teléfono, cada código te deja entrar una vez.</p>
      <ul className="codigos-respaldo" aria-label="Códigos de respaldo">
        {codigos.map((c) => (
          <li key={c}>
            <code>{c}</code>
          </li>
        ))}
      </ul>
      <div className="acciones">
        <button type="button" className="boton" onClick={copiar}>
          Copiar
        </button>
        <button type="button" className="boton" onClick={descargar}>
          Descargar
        </button>
        <button type="button" className="boton pri" onClick={alCerrar}>
          Ya los guardé
        </button>
      </div>
    </div>
  );
}

export function DosPasos() {
  const avisar = useAviso();
  const sesion = clienteAuth.useSession();
  const activa = Boolean((sesion.data?.user as { twoFactorEnabled?: boolean } | undefined)?.twoFactorEnabled);
  const [paso, setPaso] = useState<Paso>(null);
  const [clave, setClave] = useState("");
  const [uri, setUri] = useState("");
  const [codigo, setCodigo] = useState("");
  const [codigos, setCodigos] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const cerrar = () => {
    setPaso(null);
    setClave("");
    setUri("");
    setCodigo("");
    setCodigos([]);
    setError(null);
  };

  async function correr(f: () => Promise<{ error?: { status?: number; code?: string; message?: string } | null }>, defecto: string, luego: () => void) {
    setOcupado(true);
    setError(null);
    const r = await f();
    if (r.error) setError(mensajeDeAuth(r.error, defecto));
    else luego();
    setOcupado(false);
  }

  function empezar(e: FormEvent) {
    e.preventDefault();
    void correr(
      async () => {
        const r = await clienteAuth.twoFactor.enable({ password: clave });
        if (r.data && "totpURI" in r.data) {
          setUri(r.data.totpURI);
          setCodigos(r.data.backupCodes);
        }
        return r;
      },
      "No se pudo empezar.",
      () => {
        setClave("");
        setPaso("escanear");
      },
    );
  }

  function verificar(e: FormEvent) {
    e.preventDefault();
    void correr(
      () => clienteAuth.twoFactor.verifyTotp({ code: codigo.replace(/\s/g, "") }),
      "No se pudo verificar el código.",
      () => {
        setCodigo("");
        setPaso("respaldo");
        avisar("Verificación en dos pasos activada");
      },
    );
  }

  function nuevos(e: FormEvent) {
    e.preventDefault();
    void correr(
      async () => {
        const r = await clienteAuth.twoFactor.generateBackupCodes({ password: clave });
        if (r.data) setCodigos(r.data.backupCodes);
        return r;
      },
      "No se pudieron generar los códigos.",
      () => {
        setClave("");
        setPaso("respaldo");
      },
    );
  }

  function desactivar(e: FormEvent) {
    e.preventDefault();
    void correr(
      () => clienteAuth.twoFactor.disable({ password: clave }),
      "No se pudo desactivar.",
      () => {
        cerrar();
        avisar("Verificación en dos pasos desactivada");
      },
    );
  }

  const secreto = secretoDe(uri);
  const formClave = (alEnviar: (e: FormEvent) => void, boton: string, destructivo = false) => (
    <form className="formulario" onSubmit={alEnviar} noValidate>
      <Campo etiqueta="Contraseña" type="password" autoComplete="current-password" value={clave} onChange={(e) => setClave(e.target.value)} error={error} required autoFocus />
      <div className="acciones">
        <button type="button" className="boton" onClick={cerrar}>
          Cancelar
        </button>
        <button type="submit" className={`boton ${destructivo ? "peligro" : "pri"}`} disabled={ocupado || !clave}>
          {boton}
        </button>
      </div>
    </form>
  );

  return (
    <section className="hoja" aria-labelledby="t-dos-pasos">
      <h2 id="t-dos-pasos">
        Verificación en dos pasos <span>{activa ? "Activada" : "Desactivada"}</span>
      </h2>
      <p className="gris">Al entrar con contraseña, Nodo pide además un código de 6 dígitos de una app de verificación. Entrar con passkey no pide código.</p>
      <div className="pie-hoja">
        {activa ? (
          <>
            <button type="button" className="boton" onClick={() => setPaso("nuevos")}>
              Nuevos códigos de respaldo
            </button>
            <button type="button" className="boton peligro-suave" onClick={() => setPaso("desactivar")}>
              Desactivar
            </button>
          </>
        ) : (
          <button type="button" className="boton pri" onClick={() => setPaso("clave")}>
            Activar verificación en dos pasos
          </button>
        )}
      </div>

      <Dialogo abierto={paso === "clave"} onCerrar={cerrar} titulo="Activar verificación en dos pasos">
        <p>Para empezar, confirma tu contraseña.</p>
        {formClave(empezar, "Continuar")}
      </Dialogo>

      <Dialogo abierto={paso === "escanear"} onCerrar={cerrar} titulo="Agrega Nodo a tu app de verificación">
        <form className="formulario" onSubmit={verificar} noValidate>
          <p>Escanea el código con tu app de verificación (Contraseñas de iOS, Google Authenticator, 1Password…). El código se genera aquí, en tu navegador.</p>
          <div className="qr-caja">
            <Qr texto={uri} etiqueta="Código QR para tu app de verificación" />
          </div>
          <p>
            ¿No puedes escanear? Escribe esta clave en la app: <code className="clave-manual">{grupos(secreto)}</code>
          </p>
          <Campo etiqueta="Código de 6 dígitos" value={codigo} onChange={(e) => setCodigo(e.target.value)} inputMode="numeric" autoComplete="one-time-code" maxLength={7} spellCheck={false} error={error} ayuda="Se activa cuando escribes un código correcto." required />
          <div className="acciones">
            <button type="button" className="boton" onClick={cerrar}>
              Cancelar
            </button>
            <button type="submit" className="boton pri" disabled={ocupado || codigo.replace(/\s/g, "").length < 6}>
              Verificar y activar
            </button>
          </div>
        </form>
      </Dialogo>

      <Dialogo abierto={paso === "respaldo"} onCerrar={() => undefined} titulo="Tus códigos de respaldo">
        <CodigosDeRespaldo codigos={codigos} alCerrar={cerrar} />
      </Dialogo>

      <Dialogo abierto={paso === "nuevos"} onCerrar={cerrar} titulo="Nuevos códigos de respaldo">
        <p>Los códigos anteriores dejarán de servir. Confirma tu contraseña.</p>
        {formClave(nuevos, "Generar códigos")}
      </Dialogo>

      <Dialogo abierto={paso === "desactivar"} onCerrar={cerrar} titulo="Desactivar la verificación en dos pasos">
        <p>Tu cuenta volverá a entrar solo con contraseña. Confirma tu contraseña para desactivarla.</p>
        {formClave(desactivar, "Desactivar", true)}
      </Dialogo>
    </section>
  );
}
