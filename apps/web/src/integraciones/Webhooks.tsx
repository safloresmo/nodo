import { type FormEvent, useState } from "react";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { useAreas } from "../marco/areas.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Confirmar, Dialogo } from "../ui/Dialogo.tsx";
import { Cargable, Vacio } from "../ui/Estados.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Pagina } from "./Pagina.tsx";
import { Copiable } from "./Copiable.tsx";

// Webhooks de salida (docs/adr/0013): una dirección https que recibe avisos firmados de un área. El secreto se muestra una vez.

type Evento = "creado" | "cambiado" | "archivado" | "vence";
const EVENTOS: [Evento, string][] = [
  ["creado", "Registro creado"],
  ["cambiado", "Registro cambiado"],
  ["archivado", "Registro archivado"],
  ["vence", "Vencimientos"],
];
const NOMBRE_DE_EVENTO = Object.fromEntries(EVENTOS) as Record<Evento, string>;

interface Webhook {
  webhook: string;
  nombre: string;
  area: string;
  area_nombre: string | null;
  url: string;
  eventos: Evento[];
  con_contenido: boolean;
  estado: "activo" | "apagado";
  motivo_apagado: string | null;
  fallos_seguidos: number;
  terminacion: string | null;
  creado: string;
  ultima_entrega: { estado: string; codigo: number | null; cuando: string } | null;
}
interface Entrega {
  entrega: string;
  evento: string;
  estado: "pendiente" | "entregada" | "fallida" | "cancelada";
  intentos: number;
  codigo: number | null;
  error: string | null;
  ms: number | null;
  creada: string;
}

const fechaHora = (iso: string) => new Date(iso).toLocaleString("es-MX", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" });
const ESTADO_DE_ENTREGA: Record<Entrega["estado"], string> = { pendiente: "Pendiente de reintento", entregada: "Entregada", fallida: "Falló", cancelada: "Cancelada" };

function NuevoWebhook({ abierto, onCerrar, alCrear }: { abierto: boolean; onCerrar: () => void; alCrear: (w: { nombre: string; secreto: string }) => void }) {
  const { areas } = useAreas();
  const [area, setArea] = useState("");
  const [nombre, setNombre] = useState("");
  const [url, setUrl] = useState("");
  const [eventos, setEventos] = useState<Evento[]>(["creado", "cambiado"]);
  const [contenido, setContenido] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const puedeDefinir = areas.find((a) => a.area === area)?.nivel === "definicion";

  async function crear(e: FormEvent) {
    e.preventDefault();
    setOcupado(true);
    setError(null);
    try {
      const r = await accion<{ nombre: string; secreto: string }>("nucleo.crear_webhook", { area, nombre: nombre.trim(), url: url.trim(), eventos, con_contenido: contenido && puedeDefinir });
      setNombre("");
      setUrl("");
      setContenido(false);
      alCrear(r);
    } catch (err) {
      setError(err instanceof ErrorDeAccion ? err.message : "No se pudo crear el webhook.");
    }
    setOcupado(false);
  }

  return (
    <Dialogo abierto={abierto} onCerrar={onCerrar} titulo="Nuevo webhook">
      <form className="formulario" onSubmit={crear} noValidate>
        <Selector etiqueta="Área" value={area} onChange={(e) => setArea(e.target.value)}>
          <option value="">Elige un área</option>
          {areas.map((a) => (
            <option key={a.area} value={a.area}>
              {a.nombre} · {a.espacio}
            </option>
          ))}
        </Selector>
        <Campo etiqueta="Nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={60} required />
        <Campo etiqueta="Dirección" type="url" inputMode="url" autoComplete="off" autoCapitalize="none" spellCheck={false} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" ayuda="Solo https, a un servidor público: las direcciones internas se rechazan." required />
        <fieldset className="campo">
          <legend>Avisar de</legend>
          {EVENTOS.map(([v, t]) => (
            <label key={v} className="casilla">
              <input type="checkbox" checked={eventos.includes(v)} onChange={(e) => setEventos(e.target.checked ? [...eventos, v] : eventos.filter((x) => x !== v))} />
              <span>{t}</span>
            </label>
          ))}
        </fieldset>
        <label className="casilla">
          <input type="checkbox" checked={contenido && puedeDefinir} disabled={!puedeDefinir} onChange={(e) => setContenido(e.target.checked)} />
          <span>Mandar también el contenido de los registros</span>
        </label>
        <small className="gris">Por omisión el aviso lleva solo qué pasó, dónde y los identificadores. Mandar contenido pide poder definir el área y no se puede cambiar después.</small>
        {error && (
          <p className="error-formulario" role="alert">
            {error}
          </p>
        )}
        <div className="acciones">
          <button type="button" className="boton" onClick={onCerrar}>
            Cancelar
          </button>
          <button type="submit" className="boton pri" disabled={ocupado || !area || !nombre.trim() || !url.trim() || eventos.length === 0}>
            Crear webhook
          </button>
        </div>
      </form>
    </Dialogo>
  );
}

function Entregas({ webhook }: { webhook: string }) {
  const lista = useAccion<{ entregas: Entrega[] }>("nucleo.ver_entregas_webhook", { webhook });
  return (
    <>
    <button type="button" className="boton" onClick={lista.recargar}>
      Actualizar entregas
    </button>
    <Cargable lectura={lista} que="las entregas">
      {({ entregas }) =>
        entregas.length === 0 ? (
          <p className="gris">Aún no hay entregas. Prueba con «Probar» y luego actualiza.</p>
        ) : (
          <ul className="filas entregas">
            {entregas.map((e) => (
              <li key={e.entrega} className="fila">
                <div className="crece">
                  <div>
                    {e.evento} · {ESTADO_DE_ENTREGA[e.estado]}
                  </div>
                  <div className="gris detalle">
                    {fechaHora(e.creada)} · {e.codigo ?? "sin respuesta"}
                    {e.ms !== null ? ` · ${e.ms} ms` : ""} · {e.intentos} {e.intentos === 1 ? "intento" : "intentos"}
                    {e.error ? ` · ${e.error}` : ""}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )
      }
    </Cargable>
    </>
  );
}

export function Webhooks() {
  const lista = useAccion<{ webhooks: Webhook[] }>("nucleo.listar_webhooks");
  const avisar = useAviso();
  const [abierto, setAbierto] = useState(false);
  const [nuevo, setNuevo] = useState<{ nombre: string; secreto: string } | null>(null);
  const [eliminando, setEliminando] = useState<Webhook | null>(null);
  const [viendo, setViendo] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  async function hacer(id: string, entrada: Record<string, unknown>, listo: string, falla: string) {
    setOcupado(true);
    try {
      await accion(id, entrada);
      lista.recargar();
      avisar(listo);
    } catch (err) {
      avisar(err instanceof ErrorDeAccion ? err.message : falla);
    }
    setOcupado(false);
  }

  return (
    <section className="hoja" aria-label="Webhooks">
      <p className="gris">Nodo manda un aviso firmado a la dirección que elijas cuando pasa algo en un área. Con la firma tu servidor comprueba que viene de Nodo. Si falla, reintenta cinco veces; tras diez intentos fallidos seguidos se apaga y te avisa.</p>
      <div className="pie-hoja arriba">
        <button type="button" className="boton pri" onClick={() => setAbierto(true)}>
          Nuevo webhook
        </button>
      </div>
      {nuevo && (
        <div className="enlace-nuevo" role="status">
          <Copiable etiqueta={`Secreto de la firma de «${nuevo.nombre}»`} texto={nuevo.secreto} listo="Secreto copiado" />
          <p className="gris">
            Cópialo ahora: no se volverá a mostrar. Cada aviso trae la cabecera <code>Nodo-Firma: t=&lt;segundos&gt;,v1=&lt;hmac&gt;</code>; el HMAC-SHA256 se calcula con este secreto sobre <code>&lt;segundos&gt;.&lt;cuerpo&gt;</code>. El id de entrega (<code>Nodo-Entrega</code>) no cambia entre reintentos.
          </p>
          <div className="acciones">
            <button type="button" className="boton" onClick={() => setNuevo(null)}>
              Ya lo guardé
            </button>
          </div>
        </div>
      )}
      <Cargable lectura={lista} que="los webhooks">
        {({ webhooks }) =>
          webhooks.length === 0 ? (
            <Vacio titulo="Aún no tienes webhooks">
              <p>Crea uno para que otro programa se entere de lo que cambia en un área.</p>
            </Vacio>
          ) : (
            <ul className="filas">
              {webhooks.map((w) => (
                <li key={w.webhook} className="fila fila-miembro webhook">
                  <div className="crece">
                    <div>
                      {w.nombre} {w.estado === "apagado" && <span className="etiqueta caducada">Apagado</span>}
                      {w.con_contenido && <span className="etiqueta">Con contenido</span>}
                    </div>
                    <div className="gris detalle">
                      <code>{w.url}</code>
                    </div>
                    <div className="gris detalle">
                      {w.area_nombre ?? "Área que ya no ves"} · {w.eventos.map((e) => NOMBRE_DE_EVENTO[e]).join(", ")}
                    </div>
                    {w.estado === "apagado" ? (
                      <div className="gris detalle" role="status">
                        Se apagó: {w.motivo_apagado}. Revisa la dirección, pulsa «Probar» y vuelve a encenderlo.
                      </div>
                    ) : (
                      w.ultima_entrega && (
                        <div className="gris detalle">
                          Última entrega: {w.ultima_entrega.estado} ({w.ultima_entrega.codigo ?? "sin respuesta"}) · {fechaHora(w.ultima_entrega.cuando)}
                        </div>
                      )
                    )}
                    {viendo === w.webhook && <Entregas webhook={w.webhook} />}
                  </div>
                  <div className="acciones-fila">
                    <button type="button" className="boton" disabled={ocupado} onClick={() => void hacer("nucleo.probar_webhook", { webhook: w.webhook }, "Aviso de prueba en camino: míralo en las entregas", "No se pudo mandar la prueba.").then(() => setViendo(w.webhook))}>
                      Probar
                    </button>
                    <button type="button" className="boton" aria-expanded={viendo === w.webhook} onClick={() => setViendo(viendo === w.webhook ? null : w.webhook)}>
                      Entregas
                    </button>
                    {w.estado === "apagado" && (
                      <button type="button" className="boton" disabled={ocupado} onClick={() => void hacer("nucleo.reactivar_webhook", { webhook: w.webhook }, "Webhook encendido", "No se pudo encender el webhook.")}>
                        Encender
                      </button>
                    )}
                    <button type="button" className="boton" disabled={ocupado} onClick={() => setEliminando(w)} aria-label={`Eliminar «${w.nombre}»`}>
                      Eliminar
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )
        }
      </Cargable>
      <NuevoWebhook
        abierto={abierto}
        onCerrar={() => setAbierto(false)}
        alCrear={(w) => {
          setAbierto(false);
          setNuevo(w);
          lista.recargar();
        }}
      />
      <Confirmar
        abierto={!!eliminando}
        titulo="Eliminar webhook"
        texto={`«${eliminando?.nombre ?? ""}» dejará de mandar al instante y su secreto se borra.`}
        accion="Eliminar"
        ocupado={ocupado}
        onCerrar={() => setEliminando(null)}
        onConfirmar={() => {
          const w = eliminando;
          setEliminando(null);
          if (w) void hacer("nucleo.eliminar_webhook", { webhook: w.webhook }, "Webhook eliminado", "No se pudo eliminar el webhook.");
        }}
      />
    </section>
  );
}

export function PaginaWebhooks() {
  return (
    <Pagina titulo="Webhooks">
      <Webhooks />
    </Pagina>
  );
}
