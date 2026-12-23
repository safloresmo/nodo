import { type ChangeEvent, type FormEvent, useState } from "react";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { montoTexto } from "../lib/formato.ts";
import { Mascara } from "../lib/Mascara.tsx";
import { PALABRA } from "../lib/oculto.ts";
import { useAreas } from "../marco/areas.tsx";
import { useNivel } from "../tablero/nivel.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { TarjetaDelFondo } from "./TarjetaDelFondo.tsx";
import { type EmpleoDeNomina, type Fondo, aPesos, centavos, estimadoDe } from "./fondo.ts";
import { Campo, Selector } from "../ui/Campo.tsx";
import "./trabajo.css";

// La nómina en pantalla: los recibos del año con su desglose, capturar uno a mano y subir el XML de un recibo timbrado. Lo que se
// muestra es lo que dice cada recibo: Nodo no calcula impuestos y esto no es asesoría fiscal.

interface Concepto {
  concepto: string;
  tipo: string;
  tipo_nombre: string | null;
  clase: "percepcion" | "deduccion" | "otro_pago";
  grupo?: string | null;
  gravado: string | null;
  exento: string | null;
  importe: string;
}
interface Recibo {
  recibo: string;
  periodo_desde: string;
  periodo_hasta: string;
  fecha_pago: string;
  tipo_nomina: string;
  bruto: string;
  descuentos: string;
  isr_retenido: string;
  otros_pagos: string;
  neto: string;
  moneda: string;
  conceptos?: Concepto[];
  finanzas: { cuadra?: boolean; visible?: boolean } | null;
}
interface Nomina {
  empleos: { empleo: string; nombre: string; moneda: string; anio: number; periodicidad: { tipo: string }; sueldo_fijo: { sueldo_periodo: string; bono_por_dia: string } | null; acumulado: { recibos: number; bruto: string; isr_retenido: string; neto: string }; por_periodo: Recibo[]; faltan: { desde: string; hasta: string }[]; proximo_pago: { fecha: string; en_dias: number } | null }[];
}
interface Linea {
  tipo: string;
  concepto: string;
  gravado: string;
  exento: string;
  importe: string;
  grupo: string;
}
interface Guardado {
  recibo: string;
  version: number;
  empleo: string;
  fecha_pago: string;
  ahorro: string;
  neto: string;
  lote: string;
  avisos: string[];
}
/** Lo que se le pregunta a la persona después de guardar un recibo: si ya empezó su fondo o si una línea es su fondo. */
interface Pregunta {
  empleo: string;
  fecha: string;
  recibo: string;
  version: number;
  /** El concepto que parece el fondo y aún no está en el grupo «ahorro». */
  concepto: string | null;
  /** Hay descuento de ahorro y el fondo no tiene fecha de inicio. */
  empezo: boolean;
}

const MOTIVO = "desde Nómina";
const AVISO = "Muestra lo que dicen tus recibos; no calcula impuestos y no es asesoría fiscal.";
const pesos = (monto: string, moneda = "MXN") => montoTexto(monto, moneda);
const PERIODOS_POR_MES: Record<string, [string, number]> = { Semanal: ["semana", 365 / 7 / 12], Catorcenal: ["catorcena", 26 / 12], Quincenal: ["quincena", 2], Mensual: ["mes", 1] };
const lineaDeSueldo = (e: Nomina["empleos"][number]): string => {
  const f = e.sueldo_fijo;
  if (!f) return "";
  const [cada, almes] = PERIODOS_POR_MES[e.periodicidad.tipo] ?? PERIODOS_POR_MES.Semanal!;
  const sueldo = Number(f.sueldo_periodo);
  const bono = Number(f.bono_por_dia);
  return `Sueldo fijo: ${pesos(f.sueldo_periodo, e.moneda)} por ${cada}${sueldo > 0 && almes !== 1 ? ` (≈ ${pesos((sueldo * almes).toFixed(2), e.moneda)} al mes)` : ""}${bono > 0 ? ` + bono ${pesos(f.bono_por_dia, e.moneda)} por día` : ""}`;
};
const fechaCorta = (f: string) => new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${f}T00:00:00Z`));
const mensajeDe = (e: unknown) => (e instanceof ErrorDeAccion ? e.message : "No se pudo. Inténtalo otra vez.");
const numero = (v: string) => (Number.isFinite(Number(v.replace(/[$,\s]/g, ""))) ? Number(v.replace(/[$,\s]/g, "")) : 0);
const vacia = (tipo = ""): Linea => ({ tipo, concepto: "", gravado: "", exento: "", importe: "", grupo: "" });
const GRUPOS: [string, string][] = [["", "El del tipo"], ["isr", "ISR"], ["seguridad_social", "Seguridad social"], ["ahorro", "Ahorro"], ["retiro", "Retiro"], ["vivienda", "Vivienda"], ["prestamo", "Préstamo"], ["otros", "Otros"]];

export function PanelNomina({ areaId, alCambiar }: { areaId: string; alCambiar: () => void }) {
  const nomina = useAccion<Nomina>("trabajo.nomina", { area: areaId, detalle: true });
  const nivel = useNivel(areaId);
  const avisar = useAviso();
  const [modo, setModo] = useState<"ninguno" | "capturar">("ninguno");
  const [ocupado, setOcupado] = useState(false);
  const [dichos, setDichos] = useState<string[]>([]);
  const [pregunta, setPregunta] = useState<Pregunta | null>(null);
  const fondos = useAccion<{ empleos: Fondo[] }>(nomina.datos?.empleos.length ? "trabajo.fondo_de_ahorro" : null, { area: areaId });
  if (!nomina.datos?.empleos.length) return null;
  const actualizar = () => {
    nomina.recargar();
    fondos.recargar();
    alCambiar();
  };
  /** ¿Hay algo que preguntar de este recibo? Solo si el fondo no tiene fecha de inicio (preparado o sin configurar) y trae ahorro, o una línea que parece el fondo. */
  const preguntar = (r: Guardado) => {
    const emp = nomina.datos?.empleos.find((e) => e.nombre === r.empleo);
    const estado = fondos.datos?.empleos.find((f) => f.empleo === emp?.empleo)?.estado ?? "sin_configurar";
    const parece = r.avisos.map((a) => /^«(.+)» parece el fondo de ahorro/.exec(a)?.[1]).find((c): c is string => Boolean(c)) ?? null;
    const empezo = estado === "preparado" && centavos(r.ahorro) > 0;
    setPregunta(emp && (parece || empezo) ? { empleo: emp.empleo, fecha: r.fecha_pago, recibo: r.recibo, version: r.version, concepto: parece, empezo } : null);
  };

  async function subir(ev: ChangeEvent<HTMLInputElement>) {
    const archivo = ev.target.files?.[0];
    ev.target.value = "";
    if (!archivo) return;
    if (archivo.size > 1_000_000) return avisar("Ese archivo pesa más de 1 MB: un recibo no es tan grande.");
    setOcupado(true);
    try {
      // el XML se lee aquí como texto y se manda a la acción, que lo valida
      const xml = await archivo.text();
      const r = await accion<Guardado>("trabajo.importar_recibo_xml", { area: areaId, xml, motivo: MOTIVO });
      setDichos(r.avisos.filter((a) => !/parece el fondo de ahorro|¿ya empezó tu fondo/.test(a)));
      preguntar(r);
      avisar(`Recibo importado: ${pesos(r.neto)} netos`, () => void accion("nucleo.deshacer_carga", { lote: r.lote, motivo: "deshacer un recibo importado" }).then(actualizar, (e) => avisar(mensajeDe(e))));
      actualizar();
    } catch (e) {
      avisar(mensajeDe(e));
    } finally {
      setOcupado(false);
    }
  }

  return (
    <section className="nomina-pagina" aria-label="Recibos de nómina">
      <div className="nomina-lista-col">
      {nomina.datos.empleos.map((e) => (
        <div className="hoja trabajo-bloque" key={e.empleo}>
          <h2>
            Recibos de {e.nombre} <span className="gris">{e.anio}</span>
          </h2>
          <p className="gris">
            {e.acumulado.recibos
              ? `${e.acumulado.recibos} ${e.acumulado.recibos === 1 ? "recibo" : "recibos"} · bruto ${pesos(e.acumulado.bruto, e.moneda)} · ISR retenido ${pesos(e.acumulado.isr_retenido, e.moneda)} · neto ${pesos(e.acumulado.neto, e.moneda)}`
              : "Aún no hay recibos de este año. Captura el primero o sube su XML."}
          </p>
          {e.sueldo_fijo && <p className="gris">{lineaDeSueldo(e)}</p>}
          {(e.proximo_pago || e.faltan.length > 0) && (
            <p className="gris">
              {e.proximo_pago && `Próximo pago (estimado): ${fechaCorta(e.proximo_pago.fecha)}. `}
              {e.faltan.length > 0 && `Faltan ${e.faltan.length} ${e.faltan.length === 1 ? "recibo" : "recibos"}: ${e.faltan.slice(0, 3).map((f) => `${fechaCorta(f.desde)} al ${fechaCorta(f.hasta)}`).join(", ")}${e.faltan.length > 3 ? ` y ${e.faltan.length - 3} más` : ""}.`}
            </p>
          )}
          <ul className="nomina-lista">
            {e.por_periodo.map((r) => (
              <li key={r.recibo}>
                <details>
                  <summary>
                    <span>
                      {fechaCorta(r.periodo_desde)} al {fechaCorta(r.periodo_hasta)}
                      {r.tipo_nomina === "extraordinaria" ? " (extraordinaria)" : ""}
                    </span>
                    <strong>{pesos(r.neto, r.moneda)}</strong>
                  </summary>
                  <p className="gris">
                    Pagado el {fechaCorta(r.fecha_pago)} · bruto {pesos(r.bruto, r.moneda)} · descuentos {pesos(r.descuentos, r.moneda)}
                    {r.finanzas ? (r.finanzas.cuadra ? " · ligado a Finanzas" : " · ligado a Finanzas, el depósito no cuadra") : ""}
                  </p>
                  <table className="nomina-tabla">
                    <tbody>
                      {(r.conceptos ?? []).map((c, i) => (
                        <tr key={i}>
                          <td>
                            {c.concepto}
                            <small className="gris"> {c.clase === "percepcion" ? "percepción" : c.clase === "deduccion" ? "descuento" : "otro pago"}{c.exento && Number(c.exento) > 0 ? ` · exento ${pesos(c.exento, r.moneda)}` : ""}</small>
                          </td>
                          <td className={c.clase === "deduccion" ? "nomina-resta" : ""}>
                            {c.clase === "deduccion" ? "−" : ""}
                            {pesos(c.importe, r.moneda)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </details>
              </li>
            ))}
          </ul>
          <p className="gris nomina-aviso">{AVISO}</p>
        </div>
      ))}
      </div>

      <div className="nomina-lado">
      <TarjetaDelFondo areaId={areaId} />
      {pregunta && nivel.escribe && <PreguntaDelFondo areaId={areaId} pregunta={pregunta} alResolver={() => { setPregunta(null); actualizar(); }} alPreguntar={setPregunta} />}
      {nomina.datos.empleos.map((e) => (e.por_periodo[0] ? <ReciboDePapel key={e.empleo} recibo={e.por_periodo[0]} /> : null))}
      {nivel.escribe && (
        <div className="hoja trabajo-bloque">
          <h2>Añadir un recibo</h2>
          <div className="trabajo-acciones">
            <button type="button" className="boton pri" disabled={ocupado} onClick={() => setModo(modo === "capturar" ? "ninguno" : "capturar")}>
              {modo === "capturar" ? "Cerrar el formulario" : "Capturarlo a mano"}
            </button>
            <label className={`boton${ocupado ? " desactivado" : ""}`}>
              Subir el XML
              <input type="file" accept=".xml,text/xml,application/xml" className="nomina-archivo" disabled={ocupado} onChange={(ev) => void subir(ev)} />
            </label>
          </div>
          {dichos.length > 0 && (
            <ul className="trabajo-lista">
              {dichos.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
          )}
          {modo === "capturar" && (
            <Capturar
              areaId={areaId}
              empleos={nomina.datos.empleos}
              fondos={fondos.datos?.empleos ?? []}
              alGuardar={(r) => {
                setModo("ninguno");
                setDichos(r.avisos.filter((a) => !/parece el fondo de ahorro|¿ya empezó tu fondo/.test(a)));
                preguntar(r);
                avisar(`Recibo guardado: ${pesos(r.neto)} netos`, () => void accion("nucleo.deshacer_carga", { lote: r.lote, motivo: "deshacer un recibo capturado" }).then(actualizar, (e) => avisar(mensajeDe(e))));
                actualizar();
              }}
            />
          )}
        </div>
      )}
      </div>
    </section>
  );
}

/** El formulario sencillo: el periodo, las percepciones y las deducciones; los totales y el neto los calcula Nodo de las líneas. */
function Capturar({ areaId, empleos, fondos, alGuardar }: { areaId: string; empleos: Nomina["empleos"]; fondos: Fondo[]; alGuardar: (r: Guardado) => void }) {
  const areas = useAreas();
  const tipos = areas.areas.find((a) => a.area === areaId)?.colecciones.find((c) => c.clave === "tipos_de_concepto")?.coleccion;
  const catalogo = useAccion<{ registros: { datos: { clase: string; clave: string; nombre: string } }[] }>(tipos ? "nucleo.leer_registros" : null, { coleccion: tipos, campos: ["clase", "clave", "nombre"], limite: 200 });
  const [empleo, setEmpleo] = useState(empleos[0]?.empleo ?? "");
  const [desde, setDesde] = useState("");
  const [hasta, setHasta] = useState("");
  const [pago, setPago] = useState("");
  const [dias, setDias] = useState("");
  const [percepciones, setPercepciones] = useState<Linea[]>([vacia("001")]);
  const [deducciones, setDeducciones] = useState<Linea[]>([vacia("002"), vacia("001")]);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState("");
  const opciones = (clase: string) => (catalogo.datos?.registros ?? []).filter((r) => r.datos.clase === clase).sort((a, b) => (a.datos.clave < b.datos.clave ? -1 : 1));
  const nombreDe = (clase: string, tipo: string) => opciones(clase).find((o) => o.datos.clave === tipo)?.datos.nombre ?? "";
  // desde el día en que empieza la retención se propone la línea del descuento ya calculada; lo que diga el recibo manda
  const fondo = fondos.find((f) => f.empleo === empleo);
  const config = fondo?.configuracion.historial[0] ?? null;
  const delEmpleo = empleos.find((e) => e.empleo === empleo) as unknown as EmpleoDeNomina | undefined;
  const sugerido = fondo && config && delEmpleo && pago ? estimadoDe(config, delEmpleo, pago).por_pago : null;
  const retiene = Boolean(fondo && config && fondo.empieza && (fondo.estado === "en_marcha" || fondo.estado === "por_empezar") && pago >= fondo.empieza && (config.hasta === null || pago <= config.hasta));
  const [sinAhorro, setSinAhorro] = useState(false);
  const [ahorro, setAhorro] = useState<string | null>(null);
  const yaTrae = deducciones.some((l) => l.grupo === "ahorro");
  const propone = retiene && sugerido !== null && !sinAhorro && !yaTrae;
  const importeAhorro = ahorro ?? (sugerido === null ? "" : aPesos(sugerido));
  const bruto = percepciones.reduce((a, l) => a + numero(l.gravado) + numero(l.exento), 0);
  const quita = deducciones.reduce((a, l) => a + numero(l.importe), 0) + (propone ? numero(importeAhorro) : 0);

  const poner = (lista: Linea[], set: (l: Linea[]) => void, i: number, cambio: Partial<Linea>) => set(lista.map((l, j) => (j === i ? { ...l, ...cambio } : l)));
  async function guardar(ev: FormEvent) {
    ev.preventDefault();
    setError("");
    setOcupado(true);
    try {
      const util = (l: Linea) => l.tipo.trim() !== "" && (l.gravado.trim() !== "" || l.exento.trim() !== "" || l.importe.trim() !== "");
      const r = await accion<Guardado>("trabajo.registrar_recibo", {
        area: areaId,
        empleo,
        periodo_desde: desde,
        periodo_hasta: hasta,
        fecha_pago: pago,
        ...(dias.trim() ? { dias_pagados: Number(dias) } : {}),
        percepciones: percepciones.filter(util).map((l) => ({ tipo: l.tipo.trim(), ...(l.concepto.trim() ? { concepto: l.concepto.trim() } : {}), gravado: l.gravado.trim() || "0", exento: l.exento.trim() || "0" })),
        deducciones: [
          ...deducciones.filter(util).map((l) => ({ tipo: l.tipo.trim(), ...(l.concepto.trim() ? { concepto: l.concepto.trim() } : {}), importe: l.importe.trim(), ...(l.grupo ? { grupo: l.grupo } : {}) })),
          ...(propone && importeAhorro.trim() ? [{ tipo: "004", concepto: "Fondo de ahorro", importe: importeAhorro.trim(), grupo: "ahorro" }] : []),
        ],
        motivo: MOTIVO,
      });
      alGuardar(r);
    } catch (e) {
      setError(mensajeDe(e));
    } finally {
      setOcupado(false);
    }
  }

  const fila = (clase: "percepcion" | "deduccion", lista: Linea[], set: (l: Linea[]) => void) =>
    lista.map((l, i) => (
      <fieldset className="nomina-linea" key={i}>
        <legend>{clase === "percepcion" ? `Percepción ${i + 1}` : `Descuento ${i + 1}`}</legend>
        <div className="trabajo-campos">
          <Campo etiqueta="Tipo (clave)" list={`tipos-${clase}`} value={l.tipo} onChange={(e) => poner(lista, set, i, { tipo: e.target.value })} ayuda={nombreDe(clase, l.tipo.trim())} inputMode="numeric" maxLength={10} />
          <Campo etiqueta="Concepto" value={l.concepto} onChange={(e) => poner(lista, set, i, { concepto: e.target.value })} placeholder={nombreDe(clase, l.tipo.trim()) || "Como lo dice el recibo"} maxLength={200} />
          {clase === "percepcion" ? (
            <>
              <Campo etiqueta="Gravado" inputMode="decimal" value={l.gravado} onChange={(e) => poner(lista, set, i, { gravado: e.target.value })} placeholder="0.00" />
              <Campo etiqueta="Exento" inputMode="decimal" value={l.exento} onChange={(e) => poner(lista, set, i, { exento: e.target.value })} placeholder="0.00" />
            </>
          ) : (
            <>
              <Campo etiqueta="Importe" inputMode="decimal" value={l.importe} onChange={(e) => poner(lista, set, i, { importe: e.target.value })} placeholder="0.00" />
              <Selector etiqueta="Se suma como" value={l.grupo} onChange={(e) => poner(lista, set, i, { grupo: e.target.value })}>
                {GRUPOS.map(([v, t]) => (
                  <option key={v} value={v}>
                    {t}
                  </option>
                ))}
              </Selector>
            </>
          )}
        </div>
        {lista.length > 1 && (
          <button type="button" className="boton" onClick={() => set(lista.filter((_, j) => j !== i))}>
            Quitar
          </button>
        )}
      </fieldset>
    ));

  return (
    <form className="nomina-forma" onSubmit={(ev) => void guardar(ev)}>
      {(["percepcion", "deduccion"] as const).map((c) => (
        <datalist id={`tipos-${c}`} key={c}>
          {opciones(c).map((o) => (
            <option key={o.datos.clave} value={o.datos.clave}>
              {o.datos.nombre}
            </option>
          ))}
        </datalist>
      ))}
      <div className="trabajo-campos">
        {empleos.length > 1 && (
          <Selector etiqueta="Empleo" value={empleo} onChange={(e) => setEmpleo(e.target.value)}>
            {empleos.map((e) => (
              <option key={e.empleo} value={e.empleo}>
                {e.nombre}
              </option>
            ))}
          </Selector>
        )}
        <Campo etiqueta="Periodo: del" type="date" value={desde} onChange={(e) => setDesde(e.target.value)} required />
        <Campo etiqueta="Periodo: al" type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} required />
        <Campo etiqueta="Fecha de pago" type="date" value={pago} onChange={(e) => setPago(e.target.value)} required />
        <Campo etiqueta="Días pagados" inputMode="decimal" value={dias} onChange={(e) => setDias(e.target.value)} placeholder="7" />
      </div>
      {fila("percepcion", percepciones, setPercepciones)}
      <button type="button" className="boton" onClick={() => setPercepciones([...percepciones, vacia()])}>
        Añadir una percepción
      </button>
      {fila("deduccion", deducciones, setDeducciones)}
      <button type="button" className="boton" onClick={() => setDeducciones([...deducciones, vacia()])}>
        Añadir un descuento
      </button>
      {propone && (
        <fieldset className="nomina-linea nomina-ahorro">
          <legend>Descuento del fondo de ahorro</legend>
          <div className="trabajo-campos">
            <Campo etiqueta="Importe" inputMode="decimal" value={importeAhorro} onChange={(e) => setAhorro(e.target.value)} ayuda={`Lo calculé con tu ${config?.porcentaje_trabajador} % y tu sueldo fijo. Si tu recibo dice otra cosa, cámbialo: lo que diga el recibo manda.`} />
          </div>
          <button type="button" className="boton" onClick={() => setSinAhorro(true)}>
            Quitar
          </button>
        </fieldset>
      )}
      <p className="nomina-total" aria-live="polite">
        Bruto {pesos(String(bruto))} · descuentos {pesos(String(quita))} · neto {pesos(String(bruto - quita))}
      </p>
      <p className="gris">Otros pagos (como el subsidio para el empleo) entran al subir el XML o al pedírselos a tu agente. {AVISO}</p>
      {error && (
        <p role="alert" className="nomina-error">
          {error}
        </p>
      )}
      <button type="submit" className="boton pri" disabled={ocupado || !desde || !hasta || !pago}>
        Guardar el recibo
      </button>
    </form>
  );
}

/** «¿Ya empezó tu fondo de ahorro?»: lo pregunta un recibo con ahorro mientras el fondo sigue preparado, o una línea que parece el fondo. */
function PreguntaDelFondo({ areaId, pregunta: p, alResolver, alPreguntar }: { areaId: string; pregunta: Pregunta; alResolver: () => void; alPreguntar: (p: Pregunta | null) => void }) {
  const avisar = useAviso();
  const [ocupado, setOcupado] = useState(false);
  async function esMiFondo() {
    if (!p.concepto) return;
    setOcupado(true);
    try {
      const det = await accion<Nomina>("trabajo.nomina", { area: areaId, detalle: true, anio: Number(p.fecha.slice(0, 4)) });
      const r = det.empleos.flatMap((e) => e.por_periodo).find((x) => x.recibo === p.recibo);
      if (!r) throw new Error("No encontré el recibo.");
      // corregir reemplaza todas las deducciones: se mandan completas, con el grupo «ahorro» en la que es el fondo
      const deducciones = (r.conceptos ?? []).filter((c) => c.clase === "deduccion").map((c) => ({ tipo: c.tipo, concepto: c.concepto, importe: c.importe, ...(c.concepto === p.concepto ? { grupo: "ahorro" } : c.grupo ? { grupo: c.grupo } : {}) }));
      const c = await accion<Guardado>("trabajo.corregir_recibo", { area: areaId, recibo: p.recibo, version: p.version, deducciones, motivo: "la línea es el fondo de ahorro" });
      avisar("Listo: esa línea cuenta en tu fondo", () => void accion("nucleo.deshacer_carga", { lote: c.lote, motivo: "deshacer: la línea del fondo" }).then(alResolver, (e) => avisar(mensajeDe(e))));
      alPreguntar({ ...p, concepto: null, version: c.version, empezo: true });
    } catch (e) {
      avisar(mensajeDe(e));
    } finally {
      setOcupado(false);
    }
  }
  async function yaEmpezo() {
    setOcupado(true);
    try {
      const r = await accion<{ lote: string }>("trabajo.definir_fondo_de_ahorro", { area: areaId, empleo: p.empleo, desde: p.fecha, motivo: MOTIVO });
      avisar("Listo: tu fondo de ahorro empezó", () => void accion("nucleo.deshacer_carga", { lote: r.lote, motivo: "deshacer: empezó el fondo" }).then(alResolver, (e) => avisar(mensajeDe(e))));
      alResolver();
    } catch (e) {
      avisar(mensajeDe(e));
    } finally {
      setOcupado(false);
    }
  }
  return (
    <section className="hoja trabajo-bloque fondo-pregunta" aria-label="Tu fondo de ahorro">
      {p.concepto ? (
        <>
          <h2>¿«{p.concepto}» es tu fondo de ahorro?</h2>
          <p className="gris">Si lo es, cuenta en tu fondo y se suma a lo que llevas.</p>
          <div className="trabajo-acciones">
            <button type="button" className="boton pri" disabled={ocupado} onClick={() => void esMiFondo()}>
              Sí, es mi fondo
            </button>
            <button type="button" className="boton" onClick={alResolver}>
              No
            </button>
          </div>
        </>
      ) : (
        <>
          <h2>¿Ya empezó tu fondo de ahorro?</h2>
          <p className="gris">Este recibo trae ahorro y tu fondo aún está preparado. Si ya empezó, cuenta desde el {fechaCorta(p.fecha)}.</p>
          <div className="trabajo-acciones">
            <button type="button" className="boton pri" disabled={ocupado} onClick={() => void yaEmpezo()}>
              Sí, ya empezó
            </button>
            <button type="button" className="boton" onClick={alResolver}>
              Todavía no
            </button>
          </div>
        </>
      )}
    </section>
  );
}

/** Un área de Trabajo que aún no tiene la parte de nómina: quien la administra la activa con un toque. */
export function ActivarNomina({ areaId, alCambiar }: { areaId: string; alCambiar: () => void }) {
  const areas = useAreas();
  const avisar = useAviso();
  const [ocupado, setOcupado] = useState(false);
  if (!areas.areas.find((a) => a.area === areaId)?.administras) return null;
  async function activar() {
    setOcupado(true);
    try {
      await accion("trabajo.activar_parte", { area: areaId, parte: "nomina", motivo: "activar la nómina, desde la web" });
      avisar("Listo: ya tienes el tablero «Nómina»");
      await areas.recargar();
      alCambiar();
    } catch (e) {
      avisar(mensajeDe(e));
    } finally {
      setOcupado(false);
    }
  }
  return (
    <div className="hoja trabajo-bloque">
      <h2>Nómina</h2>
      <p className="gris">Guarda tus recibos: lo que te pagan, el ISR, el IMSS y el ahorro que te descuentan, y los bonos. {AVISO}</p>
      <button type="button" className="boton" disabled={ocupado} onClick={() => void activar()}>
        Activar la nómina
      </button>
    </div>
  );
}

/** El último recibo como papel: lo que se gana, lo que se descuenta y lo que llega, y una barra que parte el bruto. */
function ReciboDePapel({ recibo: r }: { recibo: Recibo }) {
  const oculto = pesos("1", r.moneda) === PALABRA;
  const bruto = numero(r.bruto);
  const neto = numero(r.neto);
  const isr = numero(r.isr_retenido);
  const otros = Math.max(0, numero(r.descuentos) - isr);
  const extra = numero(r.otros_pagos);
  const total = Math.max(1, neto + isr + otros);
  const tramos = [
    { clave: "neto", texto: "Te llega", valor: neto },
    { clave: "isr", texto: "ISR", valor: isr },
    { clave: "otros", texto: "Otros descuentos", valor: otros },
  ].filter((t) => t.valor > 0);
  const m = (v: string | number) => <Mascara texto={pesos(String(v), r.moneda)} />;
  const gana = (r.conceptos ?? []).filter((c) => c.clase === "percepcion");
  const resta = (r.conceptos ?? []).filter((c) => c.clase === "deduccion");
  let x = 0;
  return (
    <section className="hoja trabajo-bloque nomina-papel" aria-label="Tu último recibo">
      <h2>
        Tu último recibo <span className="gris">{fechaCorta(r.periodo_desde)} al {fechaCorta(r.periodo_hasta)}</span>
      </h2>
      <svg className="nomina-barra" viewBox="0 0 300 28" aria-hidden="true" focusable="false">
        {tramos.map((t) => {
          const w = oculto ? 300 / tramos.length : Math.max(6, (t.valor / total) * 300);
          const el = <rect key={t.clave} x={x} y="2" width={Math.max(0, w - 3)} height="24" rx="8" className={`t-${t.clave}`} />;
          x += w;
          return el;
        })}
      </svg>
      <ul className="nomina-leyenda">
        {tramos.map((t) => (
          <li key={t.clave}>
            <i className={`t-${t.clave}`} aria-hidden="true" /> {t.texto} <b>{m(t.valor)}</b>
          </li>
        ))}
      </ul>
      <div className="nomina-renglones">
        <h3>Lo que ganas</h3>
        <ul>
          {(gana.length ? gana : [{ concepto: "Bruto", importe: r.bruto }]).map((c, i) => (
            <li key={i}><span>{c.concepto}</span><span>{m(c.importe)}</span></li>
          ))}
          {extra > 0 && <li><span>Otros pagos</span><span>{m(r.otros_pagos)}</span></li>}
        </ul>
        <h3>Lo que te descuentan</h3>
        <ul>
          {(resta.length ? resta : [{ concepto: "Descuentos", importe: r.descuentos }]).map((c, i) => (
            <li key={i}><span>{c.concepto}</span><span className="nomina-resta">−{m(c.importe)}</span></li>
          ))}
        </ul>
        <p className="nomina-llega"><span>Lo que llega</span><b>{m(r.neto)}</b></p>
      </div>
      <p className="gris nomina-aviso">Bruto {m(bruto)}.</p>
    </section>
  );
}
