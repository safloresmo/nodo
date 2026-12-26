import { type FormEvent, useState } from "react";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { conMenos, hoyLocal, montoTexto } from "../lib/formato.ts";
import { useAreas } from "../marco/areas.tsx";
import { useNivel } from "../tablero/nivel.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Balanza } from "./Balanza.tsx";
import { useEjercicio } from "./comun.tsx";
import "./impuestos.css";

interface Paso {
  clave: string;
  etiqueta: string;
  monto: string | null;
  de: string;
}
interface Estimado {
  ejercicio: number;
  calculable: boolean;
  faltan: { que: string; como: string }[];
  avisos: string[];
  pasos: Paso[];
  saldo: { impuesto: string; retenido: string; pagos: string; neto: string; sentido: "a_cargo" | "a_favor" | "sin_saldo" } | null;
}
interface Perfil {
  desde_ejercicio: number;
  regimenes: string[];
  rfc: string | null;
  presenta_anual: string | null;
}
interface Resumen {
  ejercicios_con_datos: number[];
  perfil: Perfil | null;
  catalogo: { regimenes: string[]; tipos_de_deduccion: { nombre: string; entra_al_tope: boolean | null }[]; uma_de?: number | null };
}

const MOTIVO = "desde Impuestos";
// los nombres que sugiere el módulo para el régimen (sin «Otro»)
const REGIMENES = ["Sueldos y salarios", "RESICO", "Actividad empresarial y profesional", "Plataformas tecnológicas", "Arrendamiento", "Intereses"];
const AVISO_ERROR = "No se pudo. Inténtalo otra vez.";
const SENTIDO = { a_cargo: "Saldo a cargo (estimado)", a_favor: "Saldo a favor (estimado)", sin_saldo: "Sin saldo (estimado)" };
const peso = (v: string) => montoTexto(v);
const conSigno = (v: string) => conMenos(peso(v));
const mayuscula = (t: string) => t.charAt(0).toLocaleUpperCase("es-MX") + t.slice(1);
const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;
// «3 recibo(s)» -> «3 recibos»; los textos del cálculo traen el plural entre paréntesis
const sinParentesis = (t: string) => t.replace(/(\d+) (\p{L}+)\(s\)/gu, (_, n: string, w: string) => `${n} ${w}${n === "1" ? "" : "s"}`);

/** Lo que falta, en palabras de la persona: los «cómo» son para la integración y no se muestran. */
export function faltante(que: string, ejercicio: number): { texto: string; perfil?: boolean } {
  let m: RegExpMatchArray | null;
  if (/^tu perfil fiscal/.test(que)) return { texto: "Falta tu perfil fiscal: dinos tu régimen.", perfil: true };
  if (/^al menos una fuente de ingreso/.test(que)) return { texto: "Falta decir de dónde salen tus ingresos: tu nómina o tus ingresos de Finanzas." };
  if ((m = que.match(/^que «(.+)» esté en tu perfil/))) return { texto: `Tu perfil de ${ejercicio} no incluye «${m[1]}», y ahí van tus ingresos.`, perfil: true };
  if ((m = que.match(/^el desglose de gravado y exento de (\d+) recibo\(s\) de «(.+)»/))) return { texto: `${Number(m[1]) === 1 ? "A 1 recibo" : `A ${m[1]} recibos`} de «${m[2]}» le${Number(m[1]) === 1 ? "" : "s"} falta el desglose de gravado y exento.` };
  if (/^la tarifa anual/.test(que)) return { texto: `Falta la tarifa anual de ${ejercicio} para calcular tus ingresos.` };
  if ((m = que.match(/^cómo se calcula «(.+)» de \d+/))) return { texto: `Falta cargar cómo se calcula «${m[1]}» en ${ejercicio}.` };
  if ((m = que.match(/^la tabla de «(.+?)»/))) return { texto: `Falta la tabla de ${ejercicio} para calcular «${m[1]}».` };
  const t = sinParentesis(que.replace(/ de \d{4}\b/, ` de ${ejercicio}`));
  return { texto: `Falta ${t.charAt(0).toLowerCase()}${t.slice(1)}.` };
}

/** De dónde sale un paso, corto: sin el fundamento de la ley ni nombres internos. */
function deDonde(p: Paso): string {
  if (p.clave === "retenciones_capturadas") return "las retenciones que capturaste a mano";
  if (p.clave === "pagos") return "los pagos que capturaste a mano";
  return sinParentesis(p.de.replace(/^regla de \d{4} \(.*\): /, "").replace(/«[a-z_]+»/g, "").trim());
}

/** Capturar una deducción y ver el estimado con de dónde sale cada número. Lo demás (perfil, reglas, fuentes) lo cargan las acciones. */
export function PanelImpuestos({ areaId, alCambiar }: { areaId: string; alCambiar: () => void }) {
  const anioActual = Number(hoyLocal().slice(0, 4));
  const [ejercicio, setEjercicio] = useEjercicio(areaId);
  const estimado = useAccion<Estimado>("impuestos.estimado_anual", { area: areaId, ejercicio });
  const resumen = useAccion<Resumen>("impuestos.resumen_impuestos", { area: areaId, ejercicio, campos: ["catalogo", "perfil"] });
  // los recibos de nómina del año, si hay un solo área de Trabajo que leer
  const deTrabajo = useAreas().areas.filter((a) => a.modulo === "trabajo");
  const trabajo = useAccion<{ empleos: { acumulado: { recibos: number }; faltan: unknown[] }[] }>(deTrabajo.length === 1 && ejercicio === anioActual ? "trabajo.nomina" : null, { area: deTrabajo[0]?.area, anio: ejercicio });
  const nivel = useNivel(areaId);
  const avisar = useAviso();
  const [ocupado, setOcupado] = useState(false);
  const [concepto, setConcepto] = useState("");
  const [monto, setMonto] = useState("");
  const [fecha, setFecha] = useState(hoyLocal());
  const [tipo, setTipo] = useState("");
  const [entra, setEntra] = useState(true);
  const [comprobante, setComprobante] = useState("");
  const [editandoPerfil, setEditandoPerfil] = useState(false);

  // un área de Impuestos genérica todavía no es del módulo: quien la administra la activa
  if (estimado.error) return nivel.define && estimado.error.codigo === "invalido" ? <Activar areaId={areaId} alCambiar={() => { estimado.recargar(); alCambiar(); }} /> : null;
  const datos = estimado.datos;
  if (!datos) return null;
  const tipos = resumen.datos?.catalogo?.tipos_de_deduccion ?? [];
  const delTipo = tipos.find((t) => t.nombre === tipo);
  // solo los años con datos o con perfil, y el actual
  const desde = resumen.datos?.perfil?.desde_ejercicio ?? anioActual;
  const conPerfil = Array.from({ length: Math.max(0, anioActual - desde + 1) }, (_, i) => desde + i);
  const anios = [...new Set([...(resumen.datos?.ejercicios_con_datos ?? []), ...conPerfil, anioActual, ejercicio])].sort();
  const umaDe = resumen.datos?.catalogo?.uma_de ?? null;
  const umaVieja = umaDe !== null && umaDe < ejercicio;
  const nomina = trabajo.datos?.empleos ?? [];
  const recibos = nomina.reduce((n, e) => n + e.acumulado.recibos, 0);
  const faltanRecibos = recibos > 0 && nomina.some((e) => e.faltan.length > 0);

  const registrar = async (ev: FormEvent) => {
    ev.preventDefault();
    if (!concepto.trim() || !monto.trim() || !nivel.escribe) return;
    setOcupado(true);
    try {
      await accion("impuestos.registrar_deduccion", { area: areaId, concepto: concepto.trim(), monto: monto.trim(), fecha, ...(tipo ? { tipo } : {}), ...(!tipo || delTipo?.entra_al_tope === null ? { entra_al_tope: entra } : {}), ...(comprobante.trim() ? { comprobante: comprobante.trim() } : {}), motivo: MOTIVO });
      setConcepto("");
      setMonto("");
      setComprobante("");
      avisar("Deducción registrada");
    } catch (e) {
      avisar(e instanceof ErrorDeAccion ? e.message : AVISO_ERROR);
    } finally {
      setOcupado(false);
      estimado.recargar();
      alCambiar();
    }
  };

  return (
    <section className="imp-rapido" aria-label="Estimado de impuestos">
      <div className="hoja imp-bloque losa">
        {anios.length > 1 && (
          <div className="imp-anios" role="group" aria-label="Ejercicio">
            {anios.map((a) => (
              <button key={a} type="button" className="boton" aria-pressed={a === ejercicio} onClick={() => setEjercicio(a)}>
                {a}
              </button>
            ))}
          </div>
        )}
        {datos.saldo ? (
          <div className="imp-estimado">
          <div className={`imp-saldo ${datos.saldo.sentido}`}>
            <p className="imp-etiqueta">{SENTIDO[datos.saldo.sentido]}</p>
            <p className="imp-grande">{peso(String(Math.abs(Number(datos.saldo.neto))))}</p>
            <p className="imp-linea">
              Impuesto {peso(datos.saldo.impuesto)} · te retuvieron {peso(datos.saldo.retenido)}
              {Number(datos.saldo.pagos) > 0 && ` · pagaste ${peso(datos.saldo.pagos)}`}
            </p>
          </div>
          <Balanza quitaron={Number(datos.saldo.retenido) + Number(datos.saldo.pagos)} toca={Number(datos.saldo.impuesto)} />
          </div>
        ) : (
          <div className="imp-saldo">
            <p className="imp-etiqueta">Estimado de {ejercicio}</p>
            <p className="imp-grande imp-sin">Todavía sin estimado</p>
            <p className="imp-linea">{datos.faltan.length ? `Falta ${plural(datos.faltan.length, "dato", "datos")} para calcularlo.` : "Aún no hay con qué calcularlo."}</p>
          </div>
        )}
        {faltanRecibos && <p className="imp-alerta">Solo tienes {plural(recibos, "recibo", "recibos")} de nómina este año: el estimado sale bajo hasta que cargues los demás.</p>}
        {!datos.calculable && datos.faltan.length > 0 && (
          <>
            <h3 className="imp-sub">Lo que falta</h3>
            <ul className="imp-faltan" aria-label="Lo que falta">
              {datos.faltan.map((f) => (
                <li key={f.que}>{faltante(f.que, ejercicio).texto}</li>
              ))}
            </ul>
            {datos.faltan.some((f) => faltante(f.que, ejercicio).perfil) && nivel.escribe && !editandoPerfil && (
              <button type="button" className="boton imp-resolver" onClick={() => setEditandoPerfil(true)}>
                Elegir mi régimen
              </button>
            )}
            {datos.faltan.some((f) => !faltante(f.que, ejercicio).perfil) && <p className="imp-aviso">Pídeselo a tu integración o captúralo en Documentos.</p>}
          </>
        )}
        {datos.avisos.map((a) => (
          <p className="imp-aviso" key={a}>
            {mayuscula(sinParentesis(a))}
          </p>
        ))}
        {umaVieja && nivel.escribe && <FormaUma areaId={areaId} ejercicio={ejercicio} alGuardar={() => { estimado.recargar(); resumen.recargar(); alCambiar(); }} />}
        {datos.calculable && (
          <details className="imp-desglose">
            <summary>Cómo se calculó</summary>
            <table>
              <tbody>
                {datos.pasos.map((p) => (
                  <tr key={p.clave} className={p.clave === "saldo" ? "imp-total" : undefined}>
                    <th scope="row">
                      {p.etiqueta}
                      <small>{deDonde(p)}</small>
                    </th>
                    <td>{p.monto === null ? "" : conSigno(p.monto)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        )}
        <p className="imp-legal">Estimado, no asesoría fiscal.</p>
      </div>
      {nivel.escribe && (
        <div className="hoja imp-bloque">
          {editandoPerfil ? (
            <FormaPerfil
              areaId={areaId}
              ejercicio={ejercicio}
              actual={resumen.datos?.perfil ?? null}
              catalogo={resumen.datos?.catalogo?.regimenes ?? []}
              alGuardar={() => {
                setEditandoPerfil(false);
                resumen.recargar();
                estimado.recargar();
                alCambiar();
              }}
              alCancelar={() => setEditandoPerfil(false)}
            />
          ) : (
            <>
              <h2>Perfil fiscal</h2>
              {resumen.datos?.perfil ? (
                <>
                  <p className="imp-regimenes-vigentes">{resumen.datos.perfil.regimenes.join(" · ")}</p>
                  <p className="imp-aviso">Rige desde {resumen.datos.perfil.desde_ejercicio}.</p>
                </>
              ) : (
                <p className="imp-aviso">Todavía no hay perfil para {ejercicio}.</p>
              )}
              <button type="button" className="boton" onClick={() => setEditandoPerfil(true)}>
                {resumen.datos?.perfil ? "Cambiar mi perfil fiscal" : "Definir mi perfil fiscal"}
              </button>
            </>
          )}
        </div>
      )}
      {nivel.escribe && (
        <details className="hoja imp-bloque imp-registrar">
          <summary>Registrar una deducción</summary>
          <form className="imp-form" onSubmit={(ev) => void registrar(ev)}>
            <Campo etiqueta="Concepto" value={concepto} onChange={(e) => setConcepto(e.target.value)} maxLength={200} placeholder="Consulta médica" />
            <Campo etiqueta="Monto" value={monto} onChange={(e) => setMonto(e.target.value)} inputMode="decimal" placeholder="1250.00" />
            <Campo etiqueta="Fecha" type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} />
            <Selector etiqueta="Tipo" value={tipo} onChange={(e) => setTipo(e.target.value)}>
              <option value="">Sin tipo</option>
              {tipos.map((t) => (
                <option key={t.nombre} value={t.nombre}>
                  {t.nombre}
                </option>
              ))}
            </Selector>
            {(!tipo || delTipo?.entra_al_tope === null) && (
              <label className="imp-casilla imp-ancho">
                <input type="checkbox" checked={entra} onChange={(e) => setEntra(e.target.checked)} /> Entra al tope global de deducciones personales
              </label>
            )}
            <div className="imp-ancho">
              <Campo etiqueta="Comprobante (enlace o folio)" value={comprobante} onChange={(e) => setComprobante(e.target.value)} maxLength={500} />
            </div>
            <button type="submit" className="boton pri imp-ancho" disabled={ocupado || !concepto.trim() || !monto.trim()}>
              Registrar
            </button>
          </form>
          {!tipos.length && <p className="imp-aviso">Aún no hay tipos de deducción: puedes registrar la deducción sin tipo, o pedirle a tu integración que los defina.</p>}
        </details>
      )}
    </section>
  );
}

/** La UMA cambia cada año: cuando el ejercicio usa una anterior, se captura aquí mismo. */
function FormaUma({ areaId, ejercicio, alGuardar }: { areaId: string; ejercicio: number; alGuardar: () => void }) {
  const avisar = useAviso();
  const [valor, setValor] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const guardar = async (ev: FormEvent) => {
    ev.preventDefault();
    setOcupado(true);
    try {
      await accion("impuestos.fijar_parametros", { area: areaId, ejercicio, uma_anual: valor.trim().replaceAll(",", ""), fuente: "INEGI, valor anual de la UMA", comprobado_el: hoyLocal(), motivo: MOTIVO });
      avisar(`UMA de ${ejercicio} guardada`);
      alGuardar();
    } catch (e) {
      avisar(e instanceof ErrorDeAccion ? e.message : AVISO_ERROR);
    } finally {
      setOcupado(false);
    }
  };
  return (
    <form className="imp-form" onSubmit={(ev) => void guardar(ev)}>
      <div className="imp-ancho">
        <Campo etiqueta={`UMA anual de ${ejercicio}`} value={valor} onChange={(e) => setValor(e.target.value)} inputMode="decimal" placeholder="Lo que publica el INEGI en enero" />
      </div>
      <button type="submit" className="boton imp-ancho" disabled={ocupado || !valor.trim()}>
        Guardar UMA
      </button>
    </form>
  );
}

export function FormaPerfil({ areaId, ejercicio, actual, catalogo, alGuardar, alCancelar }: { areaId: string; ejercicio: number; actual: Perfil | null; catalogo: string[]; alGuardar: () => void; alCancelar: () => void }) {
  const avisar = useAviso();
  const [regimenes, setRegimenes] = useState<string[]>(actual?.regimenes ?? []);
  const [rfc, setRfc] = useState(actual?.rfc ?? "");
  const [presenta, setPresenta] = useState<"" | "si" | "no">(actual?.presenta_anual === "sí" ? "si" : actual?.presenta_anual === "no" ? "no" : "");
  const [ocupado, setOcupado] = useState(false);
  const opciones = [...new Set([...REGIMENES, ...(actual?.regimenes ?? []), ...catalogo])];

  const alternar = (r: string) => setRegimenes((xs) => (xs.includes(r) ? xs.filter((x) => x !== r) : [...xs, r]));
  const guardar = async (ev: FormEvent) => {
    ev.preventDefault();
    setOcupado(true);
    try {
      await accion("impuestos.definir_perfil", { area: areaId, desde_ejercicio: ejercicio, regimenes, rfc: rfc.trim() || null, presenta_anual: presenta === "" ? null : presenta === "si", motivo: MOTIVO });
      avisar("Perfil fiscal guardado");
      alGuardar();
    } catch (e) {
      avisar(e instanceof ErrorDeAccion ? e.message : AVISO_ERROR);
    } finally {
      setOcupado(false);
    }
  };

  return (
    <form className="imp-form" onSubmit={(ev) => void guardar(ev)}>
      <h2 className="imp-ancho">{actual ? "Cambiar mi perfil fiscal" : "Definir mi perfil fiscal"}</h2>
      <fieldset className="imp-ancho imp-regimenes">
        <legend>Régimen o regímenes desde {ejercicio}</legend>
        {opciones.map((r) => (
          <label key={r} className="imp-casilla">
            <input type="checkbox" checked={regimenes.includes(r)} onChange={() => alternar(r)} /> {r}
          </label>
        ))}
      </fieldset>
      <div className="imp-ancho">
        <Campo etiqueta="RFC (opcional)" value={rfc} onChange={(e) => setRfc(e.target.value)} maxLength={13} />
      </div>
      <div className="imp-ancho">
        <Selector etiqueta="¿Presentas declaración anual?" value={presenta} onChange={(e) => setPresenta(e.target.value as "" | "si" | "no")}>
          <option value="">No lo sé</option>
          <option value="si">Sí</option>
          <option value="no">No</option>
        </Selector>
      </div>
      <div className="imp-ancho imp-acciones">
        <button type="submit" className="boton pri" disabled={ocupado || !regimenes.length}>
          Guardar perfil
        </button>
        <button type="button" className="boton" onClick={alCancelar}>
          Cancelar
        </button>
      </div>
    </form>
  );
}

function Activar({ areaId, alCambiar }: { areaId: string; alCambiar: () => void }) {
  const avisar = useAviso();
  const [ocupado, setOcupado] = useState(false);
  async function activar() {
    setOcupado(true);
    try {
      const r = await accion<{ por_revisar: unknown[] }>("impuestos.convertir_impuestos", { area: areaId, motivo: "activar Impuestos desde la web" });
      avisar(r.por_revisar.length ? `Impuestos activado; ${r.por_revisar.length} registros por revisar` : "Impuestos activado");
      alCambiar();
    } catch (e) {
      avisar(e instanceof ErrorDeAccion ? e.message : "No se pudo activar. Inténtalo otra vez.");
    } finally {
      setOcupado(false);
    }
  }
  return (
    <section className="imp-rapido" aria-label="Activar Impuestos">
      <div className="hoja imp-bloque">
        <h2>Impuestos con estimado</h2>
        <p className="gris">Activa el estimado de tu declaración anual con lo que cargues (perfil, reglas del ejercicio, fuentes de ingreso y deducciones). No trae ninguna cifra ni régimen: tú, o tu agente, los cargan. No se pierde nada de lo que ya tienes. Es un estimado, no asesoría fiscal.</p>
        <button type="button" className="boton pri" disabled={ocupado} onClick={() => void activar()}>
          Activar
        </button>
      </div>
    </section>
  );
}
