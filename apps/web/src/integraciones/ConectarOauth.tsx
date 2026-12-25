import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import { ErrorDeAccion, accion } from "../lib/api.ts";
import { useAreas } from "../marco/areas.tsx";
import { esSalud } from "../salud/datos.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import type { Conexion, Servicio } from "./Biblioteca.tsx";
import { Copiable } from "./Copiable.tsx";
import "./integraciones.css";
import "./biblioteca.css";

export const ESTADO: Record<Conexion["estado"], string> = { activa: "Activa", con_error: "Con error", reautorizar: "Necesita volver a autorizarse", desconectada: "Desconectada" };
/** Los servicios que escriben en un módulo: solo se ofrecen las áreas de ese módulo. */
export const MODULO_DESTINO: Record<string, string> = { hevy: "salud", withings: "salud", fatsecret: "salud", steam: "ver" };
export const mensajeDe = (err: unknown, otro: string) => (err instanceof ErrorDeAccion ? err.message : otro);

/** Las áreas donde un servicio puede escribir y la elegida (o la inicial, o la primera). */
export function useDestino(servicio: Servicio | null, areaInicial?: string) {
  const { areas } = useAreas();
  const [area, setArea] = useState("");
  // un servicio que trae datos a un área solo puede escribir en las del módulo que sabe leerlos
  const destinos = areas.filter((a) => a.nivel !== "leer" && (!servicio || !(servicio.id in MODULO_DESTINO) || (MODULO_DESTINO[servicio.id] === "ver" ? a.modulo === "ver" : esSalud(a))));
  const destino = destinos.some((a) => a.area === area) ? area : destinos.some((a) => a.area === areaInicial) ? areaInicial! : (destinos[0]?.area ?? "");
  return { destinos, destino, setArea };
}

/** Falta el área de destino: lo dice arriba y deja crearla aquí mismo, sin perder el punto donde estaba la persona. */
export function SinAreaDeSalud({ servicio, alCrear }: { servicio: Servicio; alCrear: (area: string) => void }) {
  const { espacios, recargar } = useAreas();
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const espacio = espacios.find((e) => e.tipo === "personal")?.espacio;
  const ver = MODULO_DESTINO[servicio.id] === "ver";
  const nombreDelArea = ver ? "Ver y jugar" : "Salud";
  async function crear() {
    if (!espacio) return;
    setOcupado(true);
    setError(null);
    try {
      const r = await accion<{ area: string }>(ver ? "ver.crear_ver" : "salud.crear_salud", { espacio, nombre: nombreDelArea, motivo: `creada para conectar ${servicio.nombre}, desde la web` });
      await recargar();
      alCrear(r.area);
    } catch (err) {
      setError(mensajeDe(err, "No se pudo crear el área."));
    }
    setOcupado(false);
  }
  return (
    <div className="api-falta" role="alert">
      <h3>Primero necesitas un área de {nombreDelArea}</h3>
      <p>
        {servicio.nombre} trae sus datos a un área de {nombreDelArea} y ahora no tienes ninguna donde puedas escribir. Crea una y sigues aquí.
      </p>
      {error && <p className="error-formulario">{error}</p>}
      {espacio ? (
        <button type="button" className="boton pri" disabled={ocupado} onClick={() => void crear()}>
          {ocupado ? "Creando…" : `Crear área de ${nombreDelArea}`}
        </button>
      ) : (
        <p>No hay un espacio tuyo donde crearla: pídele a quien administra tu espacio que te dé permiso de escribir en un área de {nombreDelArea}.</p>
      )}
    </div>
  );
}

interface Inicio {
  conector: string;
  area?: string;
  conexion?: string;
  volver: string;
}
/** La autorización no es una acción: la API devuelve la dirección del servicio y la web lleva a la persona hasta allá. */
export function useIniciarOauth() {
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function iniciar(entrada: Inicio) {
    setOcupado(true);
    setError(null);
    try {
      const res = await fetch("/api/conexiones/oauth/iniciar", { method: "POST", headers: { "content-type": "application/json" }, credentials: "same-origin", body: JSON.stringify(entrada) }).catch(() => null);
      if (!res) throw new Error("No hay conexión con Nodo. Revisa tu red e inténtalo otra vez.");
      const cuerpo = await res.json().catch(() => null);
      if (!res.ok || typeof cuerpo?.url !== "string") throw new Error(typeof cuerpo?.mensaje === "string" ? cuerpo.mensaje : "No se pudo empezar la autorización.");
      window.location.assign(cuerpo.url);
      return;
    } catch (err) {
      setError((err as Error).message);
    }
    setOcupado(false);
  }
  return { iniciar, ocupado, error };
}

/** Un botón que lleva al servicio a autorizar y vuelve; con `motivo` queda apagado y lo dice al lado. */
export function BotonOauth({ etiqueta, secundario, motivo, ...entrada }: Inicio & { etiqueta: string; secundario?: boolean; motivo?: string | null }) {
  const { iniciar, ocupado, error } = useIniciarOauth();
  return (
    <div className="api-oauth-boton">
      {error && (
        <p className="error-formulario" role="alert">
          {error}
        </p>
      )}
      <button type="button" className={`boton${secundario ? "" : " pri"}`} disabled={ocupado || !!motivo} onClick={() => void iniciar(entrada)}>
        {ocupado ? "Abriendo el servicio…" : etiqueta}
      </button>
      {motivo && <small className="api-motivo">{motivo}</small>}
    </div>
  );
}

/** Lo que la API manda de vuelta tras autorizar (?conexion=ok|error&mensaje=…): se muestra como texto plano y se quita de la dirección. */
export function AvisoDeRetorno() {
  const [r, setR] = useState(() => {
    const p = new URLSearchParams(window.location.search);
    const estado = p.get("conexion");
    if (estado !== "ok" && estado !== "error") return null;
    return { ok: estado === "ok", mensaje: p.get("mensaje") || (estado === "ok" ? "La conexión quedó autorizada." : "No se pudo autorizar la conexión.") };
  });
  useEffect(() => {
    const u = new URL(window.location.href);
    if (!["conexion", "servicio", "mensaje"].some((k) => u.searchParams.has(k))) return;
    for (const k of ["conexion", "servicio", "mensaje"]) u.searchParams.delete(k);
    window.history.replaceState(window.history.state, "", u.pathname + u.search + u.hash);
  }, []);
  if (!r) return null;
  return (
    <div className={`api-retorno${r.ok ? "" : " falla"}`} role={r.ok ? "status" : "alert"}>
      <p>{r.mensaje}</p>
      <button type="button" className="boton" onClick={() => setR(null)}>
        Entendido
      </button>
    </div>
  );
}

/** El servicio pide registrar una aplicación y aún no está: los pasos, la dirección de retorno y quién puede ponerla. */
export function FaltaAplicacion({ servicio, esOperador, alCambiar }: { servicio: Servicio; esOperador: boolean; alCambiar: () => void }) {
  const [configurando, setConfigurando] = useState(false);
  const o = servicio.oauth;
  if (!o) return null;
  if (!esOperador) return <p className="api-falta gris">Todavía no disponible en este servidor</p>;
  return (
    <div className="api-falta">
      <h3>Falta configurar la aplicación de {servicio.nombre}</h3>
      {o.pasos.length > 0 && (
        <ol className="api-pasos">
          {o.pasos.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ol>
      )}
      {o.retorno && <Copiable etiqueta="Dirección de retorno" texto={o.retorno} listo="Dirección copiada" />}
      <button type="button" className="boton pri" onClick={() => setConfigurando(true)}>
        Configurar la aplicación de {servicio.nombre}
      </button>
      <ConfigurarAplicacion servicio={configurando ? servicio : null} onCerrar={() => setConfigurando(false)} alCambiar={alCambiar} />
    </div>
  );
}

/** Para el operador de una aplicación ya configurada: cambiarla o quitarla. */
export function BotonDeAplicacion({ servicio, alCambiar }: { servicio: Servicio; alCambiar: () => void }) {
  const [abierto, setAbierto] = useState(false);
  return (
    <>
      <button type="button" className="boton" onClick={() => setAbierto(true)}>
        Configurar la aplicación de {servicio.nombre}
      </button>
      <ConfigurarAplicacion servicio={abierto ? servicio : null} onCerrar={() => setAbierto(false)} alCambiar={alCambiar} />
    </>
  );
}

function ConfigurarAplicacion({ servicio, onCerrar, alCambiar }: { servicio: Servicio | null; onCerrar: () => void; alCambiar: () => void }) {
  return (
    <Dialogo abierto={!!servicio} onCerrar={onCerrar} titulo={`Aplicación de ${servicio?.nombre ?? ""}`}>
      {servicio && <FormularioDeAplicacion servicio={servicio} onCerrar={onCerrar} alCambiar={alCambiar} />}
    </Dialogo>
  );
}

function FormularioDeAplicacion({ servicio, onCerrar, alCambiar }: { servicio: Servicio; onCerrar: () => void; alCambiar: () => void }) {
  const avisar = useAviso();
  const o = servicio.oauth!;
  const [clientId, setClientId] = useState("");
  const [secreto, setSecreto] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [quitando, setQuitando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const motivo = !clientId.trim() ? "Escribe el Client ID" : !secreto.trim() ? "Escribe el Client secret" : null;

  async function guardar(e: FormEvent) {
    e.preventDefault();
    if (motivo) return;
    setOcupado(true);
    setError(null);
    const enviado = secreto;
    setSecreto("");
    try {
      await accion("nucleo.configurar_aplicacion_de_api", { conector: servicio.id, client_id: clientId.trim(), secreto: enviado });
      alCambiar();
      avisar(`Aplicación de ${servicio.nombre} guardada`);
      onCerrar();
      return;
    } catch (err) {
      setError(mensajeDe(err, "No se pudo guardar la aplicación."));
    }
    setOcupado(false);
  }
  async function quitar() {
    setOcupado(true);
    setError(null);
    try {
      await accion("nucleo.quitar_aplicacion_de_api", { conector: servicio.id });
      alCambiar();
      avisar(`Aplicación de ${servicio.nombre} quitada`);
      onCerrar();
      return;
    } catch (err) {
      setError(mensajeDe(err, "No se pudo quitar la aplicación."));
      setQuitando(false);
    }
    setOcupado(false);
  }

  if (quitando)
    return (
      <>
        <p>Se borran el Client ID y el Client secret de {servicio.nombre}. Las conexiones ya autorizadas piden volver a autorizar y no sincronizan hasta entonces.</p>
        <div className="acciones">
          <button type="button" className="boton" onClick={() => setQuitando(false)}>
            Cancelar
          </button>
          <button type="button" className="boton pri" disabled={ocupado} onClick={() => void quitar()}>
            Quitar la aplicación
          </button>
        </div>
      </>
    );
  return (
    <form className="formulario" onSubmit={guardar} noValidate>
      {o.configurada && (
        <p className="api-ayuda">
          Ya hay una aplicación: Client ID <code>{o.client_id ?? "—"}</code>, secreto terminado en <code>{o.terminacion ?? "—"}</code>. Si escribes otra, reemplaza a la actual.
        </p>
      )}
      {o.pasos.length > 0 && (
        <ol className="api-pasos">
          {o.pasos.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ol>
      )}
      {o.retorno && <Copiable etiqueta="Dirección de retorno" texto={o.retorno} listo="Dirección copiada" />}
      {o.aviso && <Copiable etiqueta="Dirección de avisos (opcional)" texto={o.aviso} listo="Dirección copiada" />}
      {o.nota && <p className="api-ayuda">{o.nota}</p>}
      <Campo etiqueta="Client ID" type="password" value={clientId} onChange={(e) => setClientId(e.target.value)} autoComplete="new-password" autoCapitalize="none" spellCheck={false} data-1p-ignore data-lpignore="true" data-bwignore="true" />
      <Campo etiqueta="Client secret" type="password" value={secreto} onChange={(e) => setSecreto(e.target.value)} autoComplete="new-password" autoCapitalize="none" spellCheck={false} data-1p-ignore data-lpignore="true" data-bwignore="true" ayuda="Se guarda cifrado en el servidor y no se vuelve a mostrar." />
      {error && (
        <p className="error-formulario" role="alert">
          {error}
        </p>
      )}
      <div className="acciones">
        {o.configurada && (
          <button type="button" className="boton" disabled={ocupado} onClick={() => setQuitando(true)}>
            Quitar la aplicación
          </button>
        )}
        <button type="button" className="boton" onClick={onCerrar}>
          Cancelar
        </button>
        {motivo && <small className="api-motivo">{motivo}</small>}
        <button type="submit" className="boton pri" disabled={ocupado || !!motivo}>
          {ocupado ? "Guardando…" : "Guardar"}
        </button>
      </div>
    </form>
  );
}

/** «Conectar con X»: elige el área de destino (o la crea) y lleva al servicio. */
export function ConectarConOauth({ servicio, onCerrar, areaInicial }: { servicio: Servicio | null; onCerrar: () => void; areaInicial?: string }) {
  return (
    <Dialogo abierto={!!servicio} onCerrar={onCerrar} titulo={`Conectar con ${servicio?.nombre ?? ""}`}>
      {servicio && <FormularioOauth servicio={servicio} onCerrar={onCerrar} areaInicial={areaInicial} />}
    </Dialogo>
  );
}

function FormularioOauth({ servicio, onCerrar, areaInicial }: { servicio: Servicio; onCerrar: () => void; areaInicial?: string }) {
  const { destinos, destino, setArea } = useDestino(servicio, areaInicial);
  const { iniciar, ocupado, error } = useIniciarOauth();
  const sinArea = servicio.sincroniza && destinos.length === 0;
  const motivo = servicio.sincroniza && !destino ? "Elige el área" : null;
  return (
    <div className="formulario">
      {sinArea ? (
        <SinAreaDeSalud servicio={servicio} alCrear={setArea} />
      ) : (
        <>
          <p className="api-ayuda">Te llevamos a {servicio.nombre} para que autorices el acceso y vuelves aquí. Nodo nunca ve tu contraseña de {servicio.nombre}.</p>
          {servicio.sincroniza && (
            <Selector etiqueta="Dónde guardar lo que traiga" value={destino} onChange={(e) => setArea(e.target.value)} ayuda="Lo que el servicio trae se escribe en esta área, y cada alta queda en su libro.">
              {destinos.map((a) => (
                <option key={a.area} value={a.area}>
                  {a.nombre} ({a.espacio})
                </option>
              ))}
            </Selector>
          )}
        </>
      )}
      {error && (
        <p className="error-formulario" role="alert">
          {error}
        </p>
      )}
      <div className="acciones">
        <button type="button" className="boton" onClick={onCerrar}>
          Cancelar
        </button>
        {!sinArea && (
          <>
            {motivo && <small className="api-motivo">{motivo}</small>}
            <button type="button" className="boton pri" disabled={ocupado || !!motivo} onClick={() => void iniciar({ conector: servicio.id, ...(servicio.sincroniza ? { area: destino } : {}), volver: "/integraciones" })}>
              {ocupado ? "Abriendo el servicio…" : `Conectar con ${servicio.nombre}`}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

export const textoDeDesconexion = (c: Conexion): string =>
  c.credencial === "llave"
    ? `Se borra la llave guardada de «${c.nombre}» y ningún agente podrá usarla. Lo que ya trajo a tus áreas se queda. Para volver a usarla tendrás que pegar la llave otra vez.`
    : `Se borran los tokens guardados de «${c.nombre}» y, si el servicio lo permite, se revoca la autorización. Lo que ya trajo a tus áreas se queda. Para volver a usarla tendrás que autorizarla otra vez.`;

/** Lo que se dice tras desconectar: con OAuth, si la autorización también se revocó en el servicio. */
export function mensajeDeDesconexion(c: Conexion, revocada: boolean | null): string {
  if (c.credencial === "llave") return "Conexión desconectada";
  if (revocada === true) return `Conexión desconectada y autorización revocada en ${c.servicio}.`;
  if (revocada === false) return `Conexión desconectada, pero no se pudo revocar en ${c.servicio}: quita el acceso de Nodo desde tu cuenta de ${c.servicio}.`;
  return `Conexión desconectada. ${c.servicio} no permite revocar desde aquí: si quieres, quita el acceso desde tu cuenta.`;
}

/** Lo que dice una conexión sobre su credencial. */
export const credencialDe = (c: Conexion): ReactNode => (c.credencial === "llave" ? <>llave terminada en <code>{c.terminacion ?? "—"}</code></> : `Autorizada como ${c.cuenta ?? "tu cuenta"}`);

/** El aviso grande de una conexión cuya autorización ya no sirve. */
export function BannerReautorizar({ c, volver }: { c: Conexion; volver: string }) {
  return (
    <div className="api-falta" role="alert">
      <h3>Necesita volver a autorizarse</h3>
      <p>{c.servicio} ya no acepta la autorización de «{c.nombre}». No sincroniza hasta que la autorices otra vez; lo que ya trajo se queda.</p>
      <BotonOauth etiqueta="Volver a autorizar" conector={c.conector} conexion={c.conexion} volver={volver} />
    </div>
  );
}
