import { type FormEvent, useState } from "react";
import { FICHAS, NOTA_DE_PASAPORTE, TIPOS_DE_DOCUMENTO, type TipoDeDocumento, diasEntre, etapasDeAviso, normalizarDigitos } from "@nodo/core";
import { ErrorDeAccion, accion } from "../lib/api.ts";
import { PUNTOS } from "../lib/oculto.ts";
import { useOculto } from "../lib/useOculto.ts";
import { Campo } from "../ui/Campo.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { DibujoDeDocumento } from "./Dibujo.tsx";
import { type Documento, NOMBRE_DE_TIPO, OPCIONES_DE_AVISO, SUGERIDOS, diaMes } from "./datos.ts";

const mensajeDe = (e: unknown) => (e instanceof ErrorDeAccion ? (e.codigo === "no_disponible" ? "Sin conexión: esto necesita señal." : e.message) : "No se pudo. Inténtalo otra vez.");
/** Un día de muestra para el dibujo del selector: solo ilustra, no se guarda. */
const MUESTRA = "2030-01-01";

/** Añadir un documento o cambiar sus datos: el tipo se elige con su dibujo, y se ve cuándo avisará antes de guardar. */
export function EditorDeDocumento({ doc, persona, hoy, seguroEnAuto, alCerrar, alGuardar, alQuitar }: { doc: Documento | null; persona: string; hoy: string; seguroEnAuto: boolean; alCerrar: () => void; alGuardar: (d: Documento) => void; alQuitar?: () => void }) {
  const oculto = useOculto();
  const [tipo, setTipo] = useState<TipoDeDocumento>(doc?.tipo ?? "licencia");
  const [nombre, setNombre] = useState(doc?.nombre ?? "");
  const [detalle, setDetalle] = useState(doc?.detalle ?? "");
  const [vence, setVence] = useState(doc?.vence ?? "");
  const [expedido, setExpedido] = useState(doc?.expedido ?? "");
  const [ultimos, setUltimos] = useState(doc?.ultimos ?? "");
  const [aviso, setAviso] = useState(doc?.avisar_dias ?? FICHAS.licencia.aviso);
  const [tocoAviso, setTocoAviso] = useState(Boolean(doc));
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorDigitos, setErrorDigitos] = useState<string | null>(null);

  function elegir(t: TipoDeDocumento) {
    setTipo(t);
    if (!tocoAviso) setAviso(FICHAS[t].aviso);
  }
  const primero = vence ? etapasDeAviso(vence, aviso)[0]! : null;
  const yaPaso = primero ? primero.fecha <= hoy : false;
  const tipos = TIPOS_DE_DOCUMENTO.filter((t) => t !== "otro" && !(t === "seguro" && seguroEnAuto && !doc));
  const esOtro = tipo === "otro";

  async function guardar(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const d = normalizarDigitos(ultimos);
    if (!d.ok) return setErrorDigitos(d.error);
    setErrorDigitos(null);
    if (!vence) return setError("Pon cuándo vence.");
    if (esOtro && !nombre.trim() && !doc) return setError("Dile cómo se llama.");
    setOcupado(true);
    try {
      const r = await accion<{ documento: Documento }>("nucleo.guardar_documento", {
        ...(doc ? { documento: doc.id, version: doc.version } : { tipo }),
        ...(nombre.trim() ? { nombre: nombre.trim() } : {}),
        detalle: detalle.trim() || null,
        ultimos: d.digitos,
        expedido: expedido || null,
        vence,
        avisar_dias: aviso,
      });
      alGuardar(r.documento);
    } catch (err) {
      setError(mensajeDe(err));
      setOcupado(false);
    }
  }

  return (
    <Dialogo abierto onCerrar={alCerrar} titulo={doc ? "Cambiar datos" : "Añadir documento"} clase="ancha ficha-documento" area="documentos">
      <form onSubmit={(e) => void guardar(e)} noValidate>
        <div className="doc-editor">
          {!doc && (
            <fieldset>
              <legend>Qué es</legend>
              <div className="tipos-doc" role="group" aria-label="Qué es">
                {tipos.map((t) => (
                  <button key={t} type="button" aria-pressed={tipo === t} onClick={() => elegir(t)}>
                    <DibujoDeDocumento doc={{ tipo: t, detalle: null, ultimos: null, vence: MUESTRA }} nombre={persona} />
                    {NOMBRE_DE_TIPO[t]}
                  </button>
                ))}
              </div>
              {seguroEnAuto && <p className="chica">Tu seguro ya viene de Auto: ahí se cambia y aquí se ve.</p>}
              <button type="button" className="boton otro-doc" aria-pressed={esOtro} onClick={() => elegir("otro")}>
                Es otro documento
              </button>
            </fieldset>
          )}
          {(esOtro || doc) && (
            <>
              <Campo etiqueta={esOtro ? "Cómo se llama" : "Nombre"} list={esOtro ? "doc-sugeridos" : undefined} value={oculto ? "" : nombre} placeholder={oculto ? PUNTOS : doc?.nombre ?? FICHAS[tipo].nombre} maxLength={60} onChange={(e) => setNombre(e.target.value)} />
              {esOtro && (
                <datalist id="doc-sugeridos">
                  {SUGERIDOS.map((x) => (
                    <option key={x} value={x} />
                  ))}
                </datalist>
              )}
            </>
          )}
          <Campo etiqueta="Cuándo vence" type="date" value={vence} onChange={(e) => setVence(e.target.value)} required />
          <Campo etiqueta="Una línea que lo distinga (si quieres)" value={oculto ? "" : detalle} placeholder={oculto ? PUNTOS : tipo === "seguro" ? "Seguros Faro" : tipo === "licencia" ? "Automovilista" : tipo === "circulacion" ? "Monteal Cumbre" : ""} maxLength={80} onChange={(e) => setDetalle(e.target.value)} />
          <Campo etiqueta="Desde cuándo vale (si quieres)" type="date" value={expedido} onChange={(e) => setExpedido(e.target.value)} ayuda="Dibuja la barra de vigencia." />
          <Campo etiqueta="Últimos dígitos, si quieres" inputMode="text" autoComplete="off" value={oculto && ultimos ? PUNTOS : ultimos} maxLength={12} error={errorDigitos} ayuda="Solo 4, para reconocerlo. No guardes el número completo." onChange={(e) => (setUltimos(e.target.value), setErrorDigitos(null))} />
          <fieldset>
            <legend>Avisarme</legend>
            <div className="segmentos ancho" role="group" aria-label="Cuánto antes avisar">
              {OPCIONES_DE_AVISO.map((o) => (
                <button key={o.dias} type="button" aria-pressed={aviso === o.dias} onClick={() => (setAviso(o.dias), setTocoAviso(true))}>
                  {o.texto}
                </button>
              ))}
            </div>
          </fieldset>
          {primero && (
            <div className="te-avisa" aria-live="polite">
              <small>{yaPaso ? "Ya te tocaba avisar el" : "Te avisa el"}</small>
              <b>{diaMes(primero.fecha)}</b>
              {tipo === "pasaporte" && aviso >= 180 && <p>{NOTA_DE_PASAPORTE}</p>}
              {!yaPaso && diasEntre(hoy, primero.fecha) > 0 && tipo !== "pasaporte" && <p>Después te recuerda 7 días antes y el mismo día.</p>}
              {yaPaso && <p>Te avisa el mismo día que vence, y el recordatorio de 7 días antes si todavía falta.</p>}
            </div>
          )}
        </div>
        {error && (
          <p className="error-formulario" role="alert">
            {error}
          </p>
        )}
        <div className="acciones">
          {alQuitar && (
            <button type="button" className="boton texto" disabled={ocupado} onClick={alQuitar}>
              Quitar documento
            </button>
          )}
          <button type="button" className="boton" onClick={alCerrar}>
            Cancelar
          </button>
          <button type="submit" className="boton pri" disabled={ocupado}>
            {ocupado ? "Guardando…" : doc ? "Guardar cambios" : "Guardar documento"}
          </button>
        </div>
      </form>
    </Dialogo>
  );
}

/** «Ya la renové»: la fecha nueva de vencimiento; la anterior queda en el historial. */
export function DialogoDeRenovar({ doc, hoy, alCerrar, alRenovar }: { doc: Documento; hoy: string; alCerrar: () => void; alRenovar: (d: Documento) => void }) {
  const [vence, setVence] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (!vence) return setError("Pon la fecha nueva de vencimiento.");
    setOcupado(true);
    setError(null);
    try {
      const r = await accion<{ documento: Documento }>("nucleo.renovar_documento", { documento: doc.id, version: doc.version, vence });
      alRenovar(r.documento);
    } catch (err) {
      setError(mensajeDe(err));
      setOcupado(false);
    }
  }
  return (
    <Dialogo abierto onCerrar={alCerrar} titulo="Ya la renové" clase="ficha-documento" area="documentos">
      <form onSubmit={(e) => void enviar(e)} noValidate>
        <div className="doc-editor">
          <p className="gris">La fecha de ahora ({diaMes(doc.vence)}) se guarda en el historial. La lista de renovar queda sin marcar para la próxima vez.</p>
          <Campo etiqueta="Cuándo vence ahora" type="date" min={hoy} value={vence} onChange={(e) => setVence(e.target.value)} required autoFocus />
        </div>
        {error && (
          <p className="error-formulario" role="alert">
            {error}
          </p>
        )}
        <div className="acciones">
          <button type="button" className="boton" onClick={alCerrar}>
            Cancelar
          </button>
          <button type="submit" className="boton pri" disabled={ocupado}>
            {ocupado ? "Guardando…" : "Guardar renovación"}
          </button>
        </div>
      </form>
    </Dialogo>
  );
}
