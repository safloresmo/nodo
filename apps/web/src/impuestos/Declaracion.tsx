import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import { Link } from "wouter";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { conMenos, hoyLocal } from "../lib/formato.ts";
import { useNivel } from "../tablero/nivel.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Confirmar, Dialogo } from "../ui/Dialogo.tsx";
import { Cargando } from "../ui/Estados.tsx";
import { FormaPerfil, faltante } from "./PanelImpuestos.tsx";
import { Anios, CabeceraDeEjercicio, Hoja, aniosPosibles, fechaLargaConAnio, peso, plural, restan, useEjercicio } from "./comun.tsx";
import "./impuestos.css";

// La declaración anual en seis pasos. Todas las cifras llegan ya hechas de «impuestos.declaracion» (que las toma del estimado):
// aquí solo se ordenan. Sin resultado calculable no hay ningún número, solo lo que falta.

type Marca = "intereses" | "otro_patron" | "otros_ingresos" | "liquidacion";
interface Cifras {
  acumulable: string;
  deducciones: string;
  tarifa: string;
  retenido: string;
  saldo: string;
}
interface Presentada {
  id: string;
  version: number;
  presentada: string;
  estado: "presentada" | "en_revision" | "depositada" | "con_problema";
  deposito: string | null;
  sat_saldo: string | null;
  nodo: Cifras | null;
  sat: Partial<Cifras> | null;
}
interface Vista {
  hoy: string;
  ejercicio: number;
  estado: "presentada" | "con_resultado" | "sin_resultado" | "aparte";
  plazo: { fecha: string | null; hasta: string | null; estado: string; en_dias: number | null; fase: string | null } | null;
  ultimo_lote: string | null;
  faltan: { que: string; como: string }[];
  avisos: string[];
  firmeza: { clave: string; titulo: string; detalle: string }[];
  cotejo?: { firmeza: "sin_cotejo" | "con_dudas" | "firme"; pendientes: number };
  toca: { veredicto: "si" | "quiza" | "no"; razones: { clave: string; texto: string; cumple: boolean | null }[]; limite: string | null };
  ganaste: { filas: { fuente: string; etiqueta: string; n: number; recibiste: string; no_paga: string; si_paga: string }[]; total: { recibiste: string; no_paga: string; si_paga: string } } | null;
  restas: { por_tipo: { tipo: string | null; nombre: string; capturado: string; tope: string | null; aplicado: string }[]; capturado: string; aplicado: string; sobre_el_tope: string; tope_global: string | null } | null;
  pagaste: { retenido: string; pagos: string } | null;
  sales: { sentido: "a_cargo" | "a_favor" | "sin_saldo"; saldo: string; impuesto: string; exento: string; deducciones: string; base_gravable: string; retenido: string } | null;
  portal: { clave: string; nombre: string; monto: string }[] | null;
  revisar: { clave: string; titulo: string; detalle: string; manual: boolean; monto: string | null }[];
  completos: boolean[];
  presentada: { registro: Presentada; comparacion: { clave: string; nombre: string; nodo: string | null; sat: string | null }[]; coincide: boolean | null } | null;
}

const PASOS = ["¿Te toca?", "Lo que ganaste", "Lo que restas", "Lo que ya pagaste", "Cómo sales", "Antes de enviarla"];
const MARCAS: { id: Marca; titulo: string; detalle: string }[] = [
  { id: "intereses", titulo: "Intereses del banco", detalle: "Falta la constancia" },
  { id: "otro_patron", titulo: "Otro patrón", detalle: "Aunque fuera por poco tiempo" },
  { id: "otros_ingresos", titulo: "Renta, honorarios o ventas", detalle: "Por tu cuenta o en una plataforma" },
  { id: "liquidacion", titulo: "Liquidación o pensión", detalle: "Lleva un cálculo aparte" },
];
const SAT = "https://www.sat.gob.mx/";
const AVISO_ERROR = "No se pudo. Inténtalo otra vez.";
const num = (v: string) => Math.abs(Number(v));

/** Lo que la persona marcó o confirmó se recuerda en este navegador, por área y ejercicio: son recordatorios suyos, no datos fiscales. */
function useGuardado<T>(clave: string, inicial: T): [T, (v: T) => void] {
  const [v, poner] = useState<T>(() => {
    try {
      const g = globalThis.localStorage?.getItem(clave);
      return g ? (JSON.parse(g) as T) : inicial;
    } catch {
      return inicial;
    }
  });
  useEffect(() => {
    try {
      const g = globalThis.localStorage?.getItem(clave);
      poner(g ? (JSON.parse(g) as T) : inicial);
    } catch {
      poner(inicial);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clave]);
  return [v, (nuevo) => (globalThis.localStorage?.setItem(clave, JSON.stringify(nuevo)), poner(nuevo))];
}

function Casilla({ marcada, titulo, detalle, alCambiar, deshabilitada }: { marcada: boolean; titulo: string; detalle: ReactNode; alCambiar?: () => void; deshabilitada?: boolean }) {
  return (
    <button type="button" role="checkbox" aria-checked={marcada} className={`imp-casilla-fila${marcada ? " puesta" : ""}`} onClick={alCambiar} disabled={deshabilitada || !alCambiar}>
      <span className="imp-crece">
        <b>{titulo}</b>
        <small>{detalle}</small>
      </span>
      <i aria-hidden="true">{marcada ? "✓" : ""}</i>
    </button>
  );
}

function SinResultado({ v, ejercicio, nivel, alElegirRegimen }: { v: Vista; ejercicio: number; nivel: boolean; alElegirRegimen: () => void }) {
  if (v.estado === "aparte")
    return (
      <Hoja clase="imp-paso-hero">
        <div>
          <p className="imp-rotulo">Cálculo aparte</p>
          <p className="imp-dicho">La liquidación o la pensión llevan un cálculo aparte</p>
          <p className="imp-gris">El impuesto de esa parte se calcula con otras reglas (Ley del ISR, artículo 95) y Nodo no lo estima. Pídele el cálculo a quien te la pagó o a quien lleve tus impuestos. Para volver al estimado, quita la marca del paso 2.</p>
        </div>
      </Hoja>
    );
  const pide = v.faltan.some((f) => faltante(f.que, ejercicio).perfil);
  return (
    <>
      <Hoja clase="imp-paso-hero">
        <div>
          <p className="imp-rotulo">Todavía sin resultado</p>
          <p className="imp-dicho">{plural(v.faltan.length, "Falta", "Faltan")} {v.faltan.length} {plural(v.faltan.length, "dato", "datos")} para saber cómo sales</p>
          <p className="imp-gris">No se calcula a medias: un número incompleto te diría algo que no es.</p>
        </div>
      </Hoja>
      <Hoja titulo="Lo que falta">
        <ul className="imp-renglones">
          {v.faltan.map((f) => (
            <li key={f.que}>
              <span className="imp-crece">
                <b>{faltante(f.que, ejercicio).texto}</b>
              </span>
              {faltante(f.que, ejercicio).perfil && nivel && (
                <button type="button" className="boton pri imp-der-boton" onClick={alElegirRegimen}>
                  Elegir
                </button>
              )}
            </li>
          ))}
        </ul>
        {!pide && <p className="imp-aviso">Pídeselo a tu integración o captúralo en Documentos.</p>}
      </Hoja>
    </>
  );
}

function Presentada({ v, areaId, alCambiar }: { v: Vista; areaId: string; alCambiar: () => void }) {
  const p = v.presentada!;
  const r = p.registro;
  const avisar = useAviso();
  const [ocupado, setOcupado] = useState(false);
  const nivel = useNivel(areaId);
  const [quitando, setQuitando] = useState(false);
  const quitar = async () => {
    setOcupado(true);
    try {
      await accion("impuestos.quitar_declaracion", { area: areaId, ejercicio: v.ejercicio, motivo: "desde Impuestos" });
      setQuitando(false);
      avisar("Presentación quitada");
      alCambiar();
    } catch (e) {
      avisar(e instanceof ErrorDeAccion ? e.message : AVISO_ERROR);
    } finally {
      setOcupado(false);
    }
  };
  const sentido = (s: string | null) => (s === null ? "—" : Number(s) < 0 ? `${peso(String(Math.abs(Number(s))))} a favor` : Number(s) > 0 ? `${peso(s)} a cargo` : "$0");
  const dar = async (estado: "en_revision" | "depositada" | "con_problema") => {
    setOcupado(true);
    try {
      await accion("impuestos.seguimiento_declaracion", { area: areaId, ejercicio: v.ejercicio, estado, motivo: "desde Impuestos" });
      alCambiar();
    } catch (e) {
      avisar(e instanceof ErrorDeAccion ? e.message : AVISO_ERROR);
    } finally {
      setOcupado(false);
    }
  };
  const deshacer = async () => {
    if (!v.ultimo_lote) return;
    setOcupado(true);
    try {
      await accion("impuestos.deshacer_impuestos", { area: areaId, lote: v.ultimo_lote, motivo: "desde Impuestos" });
      avisar("Deshecho");
      alCambiar();
    } catch (e) {
      avisar(e instanceof ErrorDeAccion ? e.message : AVISO_ERROR);
    } finally {
      setOcupado(false);
    }
  };
  const enRevision = r.estado === "en_revision";
  const depositada = r.estado === "depositada";
  const problema = r.estado === "con_problema";
  return (
    <>
      <Hoja clase="imp-paso-hero imp-presentada">
        <div>
          <p className="imp-rotulo">Declaración de {v.ejercicio}</p>
          <p className="imp-dicho">Listo. La presentaste el {fechaLargaConAnio(r.presentada).replace(/ de \d{4}$/, "")}</p>
          <p className="imp-gris">
            {r.sat_saldo === null ? "Falta lo que calculó el SAT." : p.coincide === true ? `El SAT calculó ${sentido(r.sat_saldo)}, lo mismo que Nodo.` : p.coincide === false ? `El SAT calculó ${sentido(r.sat_saldo)}. No es lo que calculó Nodo: revisa la comparación de abajo.` : `El SAT calculó ${sentido(r.sat_saldo)}. Nodo no guardó su cálculo para comparar.`}
          </p>
          <ol className="imp-rastro" aria-label="Cómo va">
            <li className="ya">
              <i aria-hidden="true">✓</i>
              <span>
                <b>Presentada</b>
                <small>{fechaLargaConAnio(r.presentada)}</small>
              </span>
            </li>
            <li className={depositada || problema ? "ya" : "va"}>
              <i aria-hidden="true">{depositada || problema ? "✓" : ""}</i>
              <span>
                <b>El SAT la revisa</b>
                <small>{problema ? "Hubo un problema: lo ves en tu buzón tributario" : "El resultado sale en tu buzón tributario"}</small>
              </span>
            </li>
            <li className={depositada ? "ya" : ""}>
              <i aria-hidden="true">{depositada ? "✓" : ""}</i>
              <span>
                <b>Depósito</b>
                <small>{depositada && r.deposito ? fechaLargaConAnio(r.deposito) : "A tu cuenta, si te salió a favor"}</small>
              </span>
            </li>
          </ol>
          {nivel.escribe && (
            <div className="imp-botones">
              {!depositada && (
                <button type="button" className="boton pri" disabled={ocupado} onClick={() => void dar("depositada")}>
                  Ya me depositaron
                </button>
              )}
              {r.estado === "presentada" && (
                <button type="button" className="boton" disabled={ocupado} onClick={() => void dar("en_revision")}>
                  El SAT la está revisando
                </button>
              )}
              {!problema && !depositada && (
                <button type="button" className="boton" disabled={ocupado} onClick={() => void dar("con_problema")}>
                  Hubo un problema
                </button>
              )}
              {enRevision && <span className="imp-gris">Marcada en revisión.</span>}
            </div>
          )}
        </div>
      </Hoja>
      <div className="imp-doce">
        <Hoja titulo="Lo que calculó cada quien">
          <table className="imp-compara">
            <thead>
              <tr>
                <th scope="col">Renglón</th>
                <th scope="col">Nodo</th>
                <th scope="col">El SAT</th>
              </tr>
            </thead>
            <tbody>
              {p.comparacion.map((c) => (
                <tr key={c.clave} className={c.clave === "saldo" ? "imp-total" : undefined}>
                  <th scope="row">{c.clave === "saldo" ? "Saldo" : c.nombre}</th>
                  <td>{c.clave === "saldo" ? sentido(c.nodo) : c.nodo === null ? "—" : peso(c.nodo)}</td>
                  <td className={c.nodo !== null && c.sat !== null && c.nodo !== c.sat ? "imp-distinto" : undefined}>{c.clave === "saldo" ? sentido(c.sat) : c.sat === null ? "—" : peso(c.sat)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="imp-aviso">Lo que no copiaste del SAT queda en blanco; puedes compararlo a mano con tu acuse.</p>
        </Hoja>
        <Hoja titulo="Guardado">
          <ul className="imp-renglones">
            <li>
              <span className="imp-crece">
                <b>El ejercicio {v.ejercicio}</b>
                <small>Ya no cambia aquí. Lo nuevo va a {v.ejercicio + 1}</small>
              </span>
              <span className="imp-der">Cerrado</span>
            </li>
            {nivel.escribe && r.estado !== "presentada" && v.ultimo_lote && (
              <li>
                <span className="imp-crece">
                  <b>¿Te equivocaste de paso?</b>
                  <small>Deshace el último cambio de cómo va</small>
                </span>
                <button type="button" className="boton imp-der-boton" disabled={ocupado} onClick={() => void deshacer()}>
                  Deshacer
                </button>
              </li>
            )}
            {nivel.escribe && (
              <li>
                <span className="imp-crece">
                  <b>¿No la presentaste?</b>
                  <small>Quita la fecha y el ejercicio vuelve a calcularse</small>
                </span>
                <button type="button" className="boton imp-der-boton" disabled={ocupado} onClick={() => setQuitando(true)}>
                  Quitar
                </button>
              </li>
            )}
          </ul>
        </Hoja>
      </div>
      <p className="imp-pie">Si encuentras un error, se corrige con una declaración complementaria en el portal del SAT.</p>
      <Confirmar abierto={quitando} titulo="¿Quitar la presentación?" texto={`Se quita la fecha y lo que anotaste del SAT. El ejercicio ${v.ejercicio} vuelve a calcularse con lo que hay hoy. Puedes recuperarla desde el libro.`} accion="Sí, quitarla" ocupado={ocupado} onConfirmar={() => void quitar()} onCerrar={() => setQuitando(false)} />
    </>
  );
}

function FormaPresentada({ areaId, v, alGuardar, alCancelar }: { areaId: string; v: Vista; alGuardar: () => void; alCancelar: () => void }) {
  const avisar = useAviso();
  const [fecha, setFecha] = useState(hoyLocal());
  const [sentido, setSentido] = useState<"a_favor" | "a_cargo" | "sin_saldo">(v.sales?.sentido ?? "a_favor");
  const [saldo, setSaldo] = useState("");
  const [mas, setMas] = useState({ acumulable: "", deducciones: "", tarifa: "", retenido: "" });
  const [ocupado, setOcupado] = useState(false);
  const guardar = async (ev: FormEvent) => {
    ev.preventDefault();
    setOcupado(true);
    try {
      const sat = Object.fromEntries(Object.entries(mas).filter(([, x]) => x.trim()).map(([k, x]) => [k, x.trim().replaceAll(",", "")]));
      await accion("impuestos.presentar_declaracion", { area: areaId, ejercicio: v.ejercicio, presentada: fecha, sentido, saldo_sat: sentido === "sin_saldo" ? "0" : saldo.trim().replaceAll(",", ""), ...(Object.keys(sat).length ? { sat } : {}), motivo: "desde Impuestos" });
      avisar("Declaración guardada");
      alGuardar();
    } catch (e) {
      avisar(e instanceof ErrorDeAccion ? e.message : AVISO_ERROR);
    } finally {
      setOcupado(false);
    }
  };
  return (
    <form className="imp-form" onSubmit={(ev) => void guardar(ev)}>
      <p className="imp-ancho imp-aviso">Nodo no presenta nada: aquí solo anotas que ya la presentaste y lo que calculó el SAT, para compararlo con lo que calculó Nodo.</p>
      <Campo etiqueta="¿Cuándo la presentaste?" type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} max={hoyLocal()} />
      <Selector etiqueta="¿Cómo te salió en el SAT?" value={sentido} onChange={(e) => setSentido(e.target.value as typeof sentido)}>
        <option value="a_favor">Saldo a favor</option>
        <option value="a_cargo">Saldo a cargo</option>
        <option value="sin_saldo">En cero</option>
      </Selector>
      {sentido !== "sin_saldo" && (
        <div className="imp-ancho">
          <Campo etiqueta="¿De cuánto?" value={saldo} onChange={(e) => setSaldo(e.target.value)} inputMode="decimal" placeholder="21119.00" />
        </div>
      )}
      <details className="imp-ancho imp-mas">
        <summary>Otras cifras del SAT, si quieres compararlas</summary>
        <div className="imp-form">
          {(["acumulable", "deducciones", "tarifa", "retenido"] as const).map((k) => (
            <Campo key={k} etiqueta={{ acumulable: "Ingresos acumulables", deducciones: "Deducciones personales", tarifa: "ISR conforme a la tarifa", retenido: "ISR retenido" }[k]} value={mas[k]} onChange={(e) => setMas({ ...mas, [k]: e.target.value })} inputMode="decimal" />
          ))}
        </div>
      </details>
      <div className="imp-ancho imp-acciones">
        <button type="submit" className="boton pri" disabled={ocupado || !fecha || (sentido !== "sin_saldo" && !saldo.trim())}>
          Guardar
        </button>
        <button type="button" className="boton" onClick={alCancelar}>
          Cancelar
        </button>
      </div>
    </form>
  );
}

async function copiar(texto: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(texto);
    return true;
  } catch {
    return false;
  }
}

export function Declaracion({ areaId, alCambiar }: { areaId: string; alCambiar?: () => void }) {
  const [ejercicio, poner] = useEjercicio(areaId);
  const [marcas, ponerMarcas] = useGuardado<Marca[]>(`nodo.impuestos.marcas.${areaId}.${ejercicio}`, []);
  const [hechos, ponerHechos] = useGuardado<string[]>(`nodo.impuestos.revisado.${areaId}.${ejercicio}`, []);
  const lectura0 = useAccion<Vista>("impuestos.declaracion", { area: areaId, ejercicio, marcas });
  // lo que se guarda aquí también cambia la lista de declaraciones presentadas de abajo
  const lectura = { ...lectura0, recargar: () => (lectura0.recargar(), alCambiar?.()) };
  const nivel = useNivel(areaId);
  const avisar = useAviso();
  const [paso, setPaso] = useState(0);
  // para llevar de «Qué tan firme es» al cotejo
  const tableros = useAccion<{ tableros: { tablero: string; nombre: string }[] }>("nucleo.listar_tableros", { area: areaId });
  const deCotejo = tableros.datos?.tableros.find((t) => t.nombre === "Cotejo")?.tablero;
  const [dialogo, setDialogo] = useState<"presente" | "perfil" | "reglas" | null>(null);
  const resumen = useAccion<{ perfil: { desde_ejercicio: number; regimenes: string[]; rfc: string | null; presenta_anual: string | null } | null; catalogo: { regimenes: string[] } }>(dialogo === "perfil" ? "impuestos.resumen_impuestos" : null, { area: areaId, ejercicio, campos: ["perfil", "catalogo"] });
  useEffect(() => setPaso(0), [ejercicio]);
  const v = lectura.datos;
  if (lectura.error) return <p className="imp-aviso">No se pudo leer Impuestos. Inténtalo otra vez.</p>;
  if (!v) return <Cargando que="tu declaración" />;

  const anios = aniosPosibles([], ejercicio);
  const marca = (m: Marca) => (marcas.includes(m) ? marcas.filter((x) => x !== m) : [...marcas, m]);
  const sin = v.estado === "sin_resultado" || v.estado === "aparte";
  const siguiente = () => setPaso((p) => Math.min(5, p + 1));
  const atras = () => setPaso((p) => Math.max(0, p - 1));
  const pasosVisibles = v.estado !== "presentada";
  const pendientes = v.revisar.filter((r) => (r.manual ? !hechos.includes(r.clave) : true));
  const portalFalta = (
    <SinResultado v={v} ejercicio={ejercicio} nivel={nivel.escribe} alElegirRegimen={() => setDialogo("perfil")} />
  );
  const copiarFila = async (monto: string) => avisar((await copiar(monto)) ? "Copiado" : "No se pudo copiar: selecciónalo a mano");

  return (
    <section className="imp-pagina" aria-label="Declaración">
      {pasosVisibles ? (
        <CabeceraDeEjercicio anios={anios} ejercicio={ejercicio} alCambiar={poner} hoy={v.hoy} incompleto={false} alReglas={() => setDialogo("reglas")} />
      ) : (
        <div className="imp-fila-sello">
          <span />
          <Anios anios={anios} valor={ejercicio} alCambiar={poner} />
        </div>
      )}

      {v.estado === "presentada" ? (
        <Presentada v={v} areaId={areaId} alCambiar={lectura.recargar} />
      ) : (
        <>
          <nav className="imp-sexteto" aria-label="Pasos de la declaración">
            <p>
              <b>
                Paso {paso + 1} de 6
              </b>{" "}
              {PASOS[paso]}
            </p>
            <ol>
              {PASOS.map((p, i) => (
                <li key={p} className={i < paso && v.completos[i] ? "ya" : undefined}>
                  <button type="button" aria-label={`Paso ${i + 1}: ${p}`} aria-current={i === paso ? "step" : undefined} onClick={() => setPaso(i)}>
                    <i aria-hidden="true">{i < paso && v.completos[i] ? "✓" : i + 1}</i>
                    <span>{p}</span>
                  </button>
                </li>
              ))}
            </ol>
          </nav>

          {paso === 0 && (
            <>
              <Hoja clase="imp-paso-hero">
                <div>
                  <p className="imp-dicho">{v.toca.veredicto === "si" ? `Sí, te toca presentar la declaración de ${ejercicio}` : v.toca.veredicto === "quiza" ? "Puede que te toque presentarla" : `Por lo que cargaste, no estás obligado, pero puedes presentarla`}</p>
                  <p className="imp-gris">
                    {v.plazo?.fecha ? (v.plazo.fase === "abierto" ? `El portal está abierto: ${restan(v.plazo.en_dias ?? 0, "queda")}.` : v.plazo.estado === "pasada" ? "El plazo de este año ya pasó." : `El portal abre el ${fechaLargaConAnio(v.plazo.fecha)}. ${restan(v.plazo.en_dias ?? 0, "falta").replace(/^./, (x) => x.toUpperCase())}.`) : "Se presenta en abril del año siguiente."} Es un repaso con lo que cargaste: no la presenta por ti.
                  </p>
                </div>
              </Hoja>
              <Hoja titulo="Por qué">
                <ul className="imp-renglones">
                  {v.toca.razones.map((r) => (
                    <li key={r.clave}>
                      <span className="imp-crece">
                        <b>{r.clave === "limite" && v.toca.limite ? `Ganaste más de ${peso(v.toca.limite)} en el año` : r.clave === "limite" ? "Ganaste más del límite del año" : r.texto}</b>
                        {r.clave === "limite" && !v.toca.limite && <small>El límite lo publica el SAT cada año y todavía no está cargado</small>}
                      </span>
                      <span className={`imp-der ${r.cumple ? "imp-bien" : ""}`}>{r.cumple === true ? "Sí" : r.cumple === false ? "No" : "No se sabe"}</span>
                    </li>
                  ))}
                </ul>
              </Hoja>
            </>
          )}

          {paso > 0 && paso < 5 && sin && portalFalta}

          {paso === 1 && !sin && v.ganaste && (
            <>
              <Hoja clase="imp-paso-hero">
                <div>
                  <p className="imp-dicho">¿Esto fue todo lo que ganaste en {ejercicio}?</p>
                  <p className="imp-gris">Sale de tus recibos de Trabajo y de lo que asignaste de Finanzas. Lo que el SAT sepa y aquí no esté, aparecerá en el portal.</p>
                </div>
                <p className="imp-paso-total">
                  <b>{peso(v.ganaste.total.recibiste)}</b>
                  <small>en {v.ganaste.filas.reduce((n, f) => Math.max(n, f.n), 0)} {plural(v.ganaste.filas.reduce((n, f) => Math.max(n, f.n), 0), "recibo o ingreso", "recibos o ingresos")}</small>
                </p>
              </Hoja>
              <div className="imp-doce">
                <Hoja titulo="Lo que paga y lo que no">
                  <table className="imp-compara">
                    <thead>
                      <tr>
                        <th scope="col">Concepto</th>
                        <th scope="col">Recibiste</th>
                        <th scope="col">No paga</th>
                        <th scope="col">Sí paga</th>
                      </tr>
                    </thead>
                    <tbody>
                      {v.ganaste.filas.map((f) => (
                        <tr key={f.fuente}>
                          <th scope="row">{f.etiqueta}</th>
                          <td>{peso(f.recibiste)}</td>
                          <td>{peso(f.no_paga)}</td>
                          <td>{peso(f.si_paga)}</td>
                        </tr>
                      ))}
                      <tr className="imp-total">
                        <th scope="row">En total</th>
                        <td>{peso(v.ganaste.total.recibiste)}</td>
                        <td>{peso(v.ganaste.total.no_paga)}</td>
                        <td>{peso(v.ganaste.total.si_paga)}</td>
                      </tr>
                    </tbody>
                  </table>
                  <p className="imp-aviso">Lo que sí paga es lo que el SAT llama ingresos acumulables.</p>
                </Hoja>
                <Hoja titulo="¿También tuviste algo de esto?">
                  <div className="imp-casillas">
                    {MARCAS.map((m) => (
                      <Casilla key={m.id} marcada={marcas.includes(m.id)} titulo={m.titulo} detalle={m.detalle} alCambiar={() => ponerMarcas(marca(m.id))} />
                    ))}
                  </div>
                </Hoja>
              </div>
            </>
          )}
          {paso === 1 && sin && (
            <Hoja titulo="¿También tuviste algo de esto?">
              <div className="imp-casillas">
                {MARCAS.map((m) => (
                  <Casilla key={m.id} marcada={marcas.includes(m.id)} titulo={m.titulo} detalle={m.detalle} alCambiar={() => ponerMarcas(marca(m.id))} />
                ))}
              </div>
            </Hoja>
          )}

          {paso === 2 && !sin && v.restas && (
            <>
              <Hoja clase="imp-paso-hero">
                <div>
                  <p className="imp-dicho">{num(v.restas.capturado) === 0 ? "No restas nada todavía" : `Restas ${peso(v.restas.aplicado)} de deducciones`}</p>
                  <p className="imp-gris">
                    {num(v.restas.capturado) === 0 ? "No hay deducciones registradas en este ejercicio. Si tienes facturas que ya pagaste, regístralas en «Este año»." : `Registraste ${peso(v.restas.capturado)}${num(v.restas.sobre_el_tope) > 0 ? `; ${peso(v.restas.sobre_el_tope)} se quedan fuera por el tope global` : ""}. Los topes están en «Fechas y topes».`}
                  </p>
                </div>
              </Hoja>
              {v.restas.por_tipo.length > 0 && (
                <Hoja titulo="Por tipo">
                  <table className="imp-compara">
                    <thead>
                      <tr>
                        <th scope="col">Tipo</th>
                        <th scope="col">Registrado</th>
                        <th scope="col">Tope</th>
                        <th scope="col">Cuenta</th>
                      </tr>
                    </thead>
                    <tbody>
                      {v.restas.por_tipo.map((t, i) => (
                        <tr key={`${t.tipo}-${i}`}>
                          <th scope="row">{t.nombre}</th>
                          <td>{peso(t.capturado)}</td>
                          <td>{t.tope === null ? "Sin tope propio" : peso(t.tope)}</td>
                          <td>{peso(t.aplicado)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </Hoja>
              )}
            </>
          )}

          {paso === 3 && !sin && v.pagaste && (
            <Hoja clase="imp-paso-hero">
              <div>
                <p className="imp-dicho">Ya te quitaron {peso(v.pagaste.retenido)} de impuestos</p>
                <p className="imp-gris">{num(v.pagaste.pagos) > 0 ? `Además pagaste ${peso(v.pagaste.pagos)} por tu cuenta durante el año.` : "No registraste pagos por tu cuenta. Si hiciste pagos provisionales, anótalos para que se resten."} La retención sale de tus recibos y de lo que capturaste.</p>
              </div>
            </Hoja>
          )}

          {paso === 4 && !sin && v.sales && v.ganaste && (
            <>
              <Hoja clase="imp-anual-hero">
                <div className="imp-anual-cifra">
                  <p className="imp-rotulo">{v.sales.sentido === "a_favor" ? "Saldo a favor, estimado" : v.sales.sentido === "a_cargo" ? "Saldo a cargo, estimado" : "Sin saldo, estimado"}</p>
                  <p className={`imp-enorme ${v.sales.sentido}`}>{peso(v.sales.saldo)}</p>
                  <p className="imp-gris">{v.sales.sentido === "a_favor" ? `Te quitaron más impuesto del que te tocaba. Se pide de regreso en la declaración, en abril de ${ejercicio + 1}.` : v.sales.sentido === "a_cargo" ? `Te quitaron menos impuesto del que te tocaba. Se paga con la declaración, en abril de ${ejercicio + 1}.` : "Lo que te quitaron es justo lo que te tocaba."}</p>
                  <button type="button" className="boton pri" onClick={() => setPaso(5)}>
                    Ver qué falta revisar
                  </button>
                </div>
                <div className="imp-tiras">
                  <Tira titulo={`Ganaste en ${ejercicio}`} total={v.ganaste.total.recibiste} partes={[{ clase: "ex", monto: v.sales.exento, etiqueta: "No paga impuesto", nota: "ingresos exentos" }, { clase: "de", monto: v.sales.deducciones, etiqueta: "Lo que restas", nota: "tus deducciones" }, { clase: "ba", monto: v.sales.base_gravable, etiqueta: "Lo que sí paga", nota: "la base gravable" }]} />
                  <Tira
                    titulo="Ya te quitaron de impuestos"
                    total={v.sales.retenido}
                    partes={
                      v.sales.sentido === "a_favor"
                        ? [{ clase: "ba", monto: v.sales.impuesto, etiqueta: "Te tocaba", nota: "con la tabla anual" }, { clase: "fa", monto: v.sales.saldo, etiqueta: "Te regresan", nota: "tu saldo a favor" }]
                        : v.sales.sentido === "a_cargo"
                          ? [{ clase: "ba", monto: v.sales.retenido, etiqueta: "Ya te quitaron", nota: "retenido y pagado" }, { clase: "fa", monto: v.sales.saldo, etiqueta: "Te falta pagar", nota: "tu saldo a cargo" }]
                          : [{ clase: "ba", monto: v.sales.impuesto, etiqueta: "Te tocaba", nota: "con la tabla anual" }]
                    }
                    ampliar={v.sales.sentido === "a_cargo" ? v.sales.impuesto : undefined}
                  />
                </div>
              </Hoja>
              <div className="imp-doce">
                <Hoja titulo="De dónde sale">
                  <ul className="imp-renglones">
                    <Fila t="Ganaste" d={`${v.ganaste.filas.length} ${v.ganaste.filas.length === 1 ? "fuente" : "fuentes"}`} m={peso(v.ganaste.total.recibiste)} />
                    <Fila t="Menos lo que no paga impuesto" d="Ingresos exentos" m={conMenos(`-${peso(v.sales.exento)}`)} />
                    <Fila t="Menos lo que restas" d="Tus deducciones personales" m={conMenos(`-${peso(v.sales.deducciones)}`)} />
                    <Fila t="Impuesto de lo que sí paga" d="ISR conforme a la tarifa anual" m={peso(v.sales.impuesto)} />
                    <Fila t="Menos lo que ya te quitaron" d="ISR retenido y pagos" m={conMenos(`-${peso(v.sales.retenido)}`)} />
                    <li className="imp-total-fila">
                      <span className="imp-crece">
                        <b>{v.sales.sentido === "a_favor" ? "A tu favor" : v.sales.sentido === "a_cargo" ? "A tu cargo" : "Sin saldo"}</b>
                      </span>
                      <span className="imp-der">
                        <b>{peso(v.sales.saldo)}</b>
                      </span>
                    </li>
                  </ul>
                </Hoja>
                <Hoja titulo="Qué tan firme es">
                  <ul className="imp-renglones">
                    {v.cotejo && (
                      <li>
                        <span className="imp-crece">
                          <b>{v.cotejo.firmeza === "sin_cotejo" ? "Todavía no comparas con el SAT" : v.cotejo.firmeza === "firme" ? "Comparado con el SAT" : `El cotejo con el SAT deja ${v.cotejo.pendientes} ${plural(v.cotejo.pendientes, "pendiente", "pendientes")}`}</b>
                          <small>{v.cotejo.firmeza === "sin_cotejo" ? "Es una sugerencia, no te frena: compara tus recibos con lo que dice el SAT." : v.cotejo.firmeza === "firme" ? "Lo que trajiste del SAT coincide con lo tuyo." : "Míralos antes de enviarla."}</small>
                        </span>
                        {deCotejo && (
                          <Link className="boton imp-der-boton" href={`/a/${areaId}/${deCotejo}`}>
                            Cotejar
                          </Link>
                        )}
                      </li>
                    )}
                    {v.firmeza.map((x) => (
                      <li key={x.clave}>
                        <span className="imp-crece">
                          <b>{x.titulo.replace(/(\d+) (\p{L}+)\(s\)/gu, (_, n: string, w: string) => `${n} ${w}${n === "1" ? "" : "s"}`)}</b>
                          {x.detalle && <small>{x.detalle}</small>}
                        </span>
                      </li>
                    ))}
                  </ul>
                  {v.firmeza.length === 0 && (!v.cotejo || v.cotejo.firmeza === "firme") && <p className="imp-aviso">No vemos nada pendiente con lo que cargaste.</p>}
                </Hoja>
              </div>
              <p className="imp-pie">Nodo no presenta tu declaración. El número final es el que calcule el portal del SAT.</p>
            </>
          )}

          {paso === 5 && (
            <>
              <Hoja clase="imp-paso-hero">
                <div>
                  <p className="imp-dicho">{pendientes.length === 0 ? "Todo listo para enviarla" : `${plural(pendientes.length, "Te falta", "Te faltan")} ${pendientes.length} ${plural(pendientes.length, "cosa", "cosas")} antes de enviarla`}</p>
                  <p className="imp-gris">{v.plazo?.fecha && v.plazo.estado !== "pasada" ? (v.plazo.fase === "abierto" ? `El portal está abierto: ${restan(v.plazo.en_dias ?? 0, "queda")}.` : `El portal abre el ${fechaLargaConAnio(v.plazo.fecha)}. Hay tiempo: ${restan(v.plazo.en_dias ?? 0, "falta")}.`) : "Se presenta en abril del año siguiente."}</p>
                </div>
                <p className="imp-paso-total">
                  <b>
                    {v.revisar.length - pendientes.length} de {v.revisar.length}
                  </b>
                  <progress value={v.revisar.length - pendientes.length} max={Math.max(1, v.revisar.length)} aria-label="Lo que ya revisaste" />
                </p>
              </Hoja>
              <div className="imp-doce">
                <Hoja titulo="Lo que hay que revisar">
                  <div className="imp-casillas">
                    {v.revisar.map((r) => {
                      const f = r.manual || !r.clave.startsWith("falta:") ? null : faltante(r.titulo, ejercicio);
                      return r.manual ? (
                        <Casilla key={r.clave} marcada={hechos.includes(r.clave)} titulo={r.titulo} detalle={r.monto ? `${r.detalle} ${peso(r.monto)}` : r.detalle} alCambiar={() => ponerHechos(hechos.includes(r.clave) ? hechos.filter((x) => x !== r.clave) : [...hechos, r.clave])} />
                      ) : (
                        <Casilla key={r.clave} marcada={false} titulo={f?.texto.replace(/\.$/, "") ?? r.titulo.replace(/(\d+) (\p{L}+)\(s\)/gu, (_, n: string, w: string) => `${n} ${w}${n === "1" ? "" : "s"}`)} detalle="Se resuelve cargando el dato, no con una casilla" deshabilitada />
                      );
                    })}
                  </div>
                </Hoja>
                <div className="imp-pila">
                  {v.portal ? (
                    <section className="imp-machote" aria-label="Para copiar en el portal">
                      <h2 className="imp-h2">Para copiar en el portal</h2>
                      <dl>
                        {v.portal.map((p) => (
                          <div key={p.clave}>
                            <dt>{p.nombre}</dt>
                            <dd>{peso(p.monto)}</dd>
                            <button type="button" className="imp-copiar" onClick={() => void copiarFila(p.monto)} aria-label={`Copiar ${p.nombre}`}>
                              Copiar
                            </button>
                          </div>
                        ))}
                      </dl>
                      <p>Se llaman igual que en la pantalla del SAT. Si allá sale otro número, para y revisa.</p>
                    </section>
                  ) : (
                    <Hoja titulo="Para copiar en el portal">
                      <p className="imp-aviso">{v.estado === "aparte" ? "Con liquidación o pensión no se estima: el cálculo va aparte." : "Todavía sin resultado: aquí van los renglones cuando se pueda calcular."}</p>
                    </Hoja>
                  )}
                  <Hoja titulo="Si saliera a cargo">
                    <p className="imp-gris">Se paga en abril, junto con la declaración, a más tardar el 30. Si el SAT publica pagos en parcialidades para {ejercicio}, aquí no se da por hecho.</p>
                  </Hoja>
                </div>
              </div>
              {sin && portalFalta}
            </>
          )}

          <div className="imp-paso-pie">
            {paso > 0 && (
              <button type="button" className="boton" onClick={atras}>
                Atrás
              </button>
            )}
            {paso < 5 ? (
              <button type="button" className="boton pri" onClick={siguiente}>
                {paso === 1 && !sin ? "Sí, es todo" : "Siguiente"}
              </button>
            ) : (
              <>
                {nivel.escribe && (
                  <button type="button" className="boton" onClick={() => setDialogo("presente")}>
                    Ya la presenté
                  </button>
                )}
                <a className="boton pri" href={SAT} target="_blank" rel="noopener noreferrer">
                  Abrir el portal del SAT
                </a>
              </>
            )}
          </div>
        </>
      )}

      <Dialogo abierto={dialogo === "presente"} onCerrar={() => setDialogo(null)} titulo="Ya la presenté" clase="imp-ficha">
        <FormaPresentada
          areaId={areaId}
          v={v}
          alGuardar={() => {
            setDialogo(null);
            lectura.recargar();
          }}
          alCancelar={() => setDialogo(null)}
        />
      </Dialogo>
      <Dialogo abierto={dialogo === "perfil"} onCerrar={() => setDialogo(null)} titulo="Tu perfil fiscal" clase="imp-ficha">
        {resumen.datos ? (
          <FormaPerfil
            areaId={areaId}
            ejercicio={ejercicio}
            actual={resumen.datos.perfil}
            catalogo={resumen.datos.catalogo.regimenes}
            alGuardar={() => {
              setDialogo(null);
              lectura.recargar();
            }}
            alCancelar={() => setDialogo(null)}
          />
        ) : (
          <Cargando que="tu perfil" />
        )}
      </Dialogo>
      <Dialogo abierto={dialogo === "reglas"} onCerrar={() => setDialogo(null)} titulo="Con qué reglas se calculó" clase="imp-ficha">
        <ReglasDe areaId={areaId} ejercicio={ejercicio} alCerrar={() => setDialogo(null)} />
      </Dialogo>
    </section>
  );
}

function Fila({ t, d, m }: { t: string; d: string; m: string }) {
  return (
    <li>
      <span className="imp-crece">
        <b>{t}</b>
        <small>{d}</small>
      </span>
      <span className="imp-der">{m}</span>
    </li>
  );
}

/** Una tira de partes que suman un total: lo ancho de cada parte es su monto sobre el total. */
function Tira({ titulo, total, partes, ampliar }: { titulo: string; total: string; partes: { clase: string; monto: string; etiqueta: string; nota: string }[]; ampliar?: string }) {
  const suma = ampliar ? Number(ampliar) : Math.max(1, partes.reduce((n, p) => n + Math.abs(Number(p.monto)), 0));
  return (
    <div className="imp-tira">
      <p>
        <b>{titulo}</b>
        <span>{peso(ampliar ?? total)}</span>
      </p>
      <div className="imp-tira-b" role="img" aria-label={partes.map((p) => `${p.etiqueta}, ${peso(p.monto)}`).join("; ")}>
        {partes.filter((p) => Number(p.monto) > 0).map((p) => (
          <i key={p.etiqueta} className={`t-${p.clase}`} style={{ flexGrow: Math.abs(Number(p.monto)) / suma }} />
        ))}
      </div>
      <ul>
        {partes.map((p) => (
          <li key={p.etiqueta}>
            <i className={`t-${p.clase}`} aria-hidden="true" />
            <b>{peso(p.monto)}</b>
            <span>
              {p.etiqueta}
              <small>{p.nota}</small>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ReglasDe({ areaId, ejercicio, alCerrar }: { areaId: string; ejercicio: number; alCerrar: () => void }) {
  const l = useAccion<{ reglas: { clase: string; regla: string | null; ejercicio: number; heredada: boolean; nombre: string | null; valor: string | null; fecha: string | null; fundamento: string | null; fuente: string | null }[] }>("impuestos.fechas_y_topes", { area: areaId, ejercicio });
  return (
    <>
      {!l.datos ? (
        <Cargando que="las reglas" />
      ) : l.datos.reglas.length === 0 ? (
        <p className="imp-aviso">Todavía no hay reglas cargadas para {ejercicio}.</p>
      ) : (
        <ul className="imp-renglones imp-reglas">
          {l.datos.reglas.map((r, i) => (
            <li key={`${r.clase}-${r.regla ?? ""}-${r.nombre ?? ""}-${i}`}>
              <span className="imp-crece">
                <b>{r.regla ?? r.clase.replace(/_/g, " ")}{r.nombre ? `: ${r.nombre}` : ""}</b>
                <small>{r.heredada ? `Regla de ${r.ejercicio}; todavía no hay la de ${ejercicio}` : `Ejercicio ${r.ejercicio}`}</small>
              </span>
              <span className="imp-fuente">
                <b>{r.fecha ?? (r.valor !== null ? peso(r.valor) : "")}</b>
                <small>{r.fundamento ?? r.fuente ?? "Sin fundamento anotado"}</small>
              </span>
            </li>
          ))}
        </ul>
      )}
      <button type="button" className="boton imp-cerrar" onClick={alCerrar}>
        Cerrar
      </button>
    </>
  );
}
