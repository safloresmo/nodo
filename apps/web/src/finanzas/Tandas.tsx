import { pesosToCents } from "@nodo/core";
import { diaCorto, fechasDeTurnos, mensajeDeCobro } from "@nodo/finanzas/tandas";
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { ErrorDeAccion, useAccion } from "../lib/api.ts";
import { pesos, pesosEnteros } from "../lib/formato.ts";
import { Mascara } from "../lib/Mascara.tsx";
import { PALABRA, taparImportes } from "../lib/oculto.ts";
import { useOculto } from "../lib/useOculto.ts";
import type { Area } from "../marco/areas.tsx";
import { Atras } from "../ui/Atras.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Confirmar, Dialogo } from "../ui/Dialogo.tsx";
import { Cargable } from "../ui/Estados.tsx";
import { Cancelada, useDinero } from "./dinero.tsx";
import { SinActualizar } from "./comun.tsx";
import { DibujoSinTandas, Per, Rueda, colorDePersona, useNombre } from "./TandasDibujos.tsx";
import "./tandas.css";

// Tandas: el dinero que se aparta y regresa. Nodo lleva la cuenta; no guarda el dinero ni le escribe a nadie.

interface Persona { lugar: string; nombre: string; tuyo: boolean; resta: string; pago: string | null; mensaje?: string }
interface Celda { turno: number; estado: "a_tiempo" | "tarde" | "falta" | "parcial" | "no_toca"; pagado: string; resta: string; fecha: string | null }
interface Turno { numero: number; fecha: string; lugar: string; nombre: string; tuyo: boolean; entregado: string | null; estado: "recibio" | "actual" | "espera" }
interface Lugar { lugar: string; nombre: string; numero: number; tuyo: boolean; entregado: string | null; entregado_monto: string | null; entrega_operacion: string | null }
interface Pago { pago: string; lugar: string; turno: number; fecha: string; monto: string; lote: string | null }
interface Mio {
  lugares: string[];
  pones_en_total: string;
  recibes_en_total: string;
  puesto: string;
  cobrado: string;
  pagos_hechos: number;
  pagos_en_total: number;
  falta_por_poner: string;
  saldo_con_la_tanda: string;
  siguiente_pago: { turno: number; fecha: string; lugar: string; resta: string } | null;
  tu_turno: { numero: number; fecha: string; lugar: string; monto: string; ya_toca: boolean } | null;
  despues_de_cobrar: { pagos: number; monto: string; hasta: string | null };
}
interface Tanda {
  tanda: string;
  nombre: string;
  rol: "participo" | "organizo";
  frecuencia: "semanal" | "quincenal" | "mensual";
  primera_fecha: string;
  organiza: string | null;
  cuenta_pago: string | null;
  cuenta_pago_nombre: string | null;
  aportacion: string;
  pozo: string;
  n: number;
  terminada: boolean;
  turno_actual: number | null;
  turnos: Turno[];
  actual: { numero: number; fecha: string; lugar: string; nombre: string; tuyo: boolean; reunido: string; faltan: Persona[]; pagaron: Persona[] } | null;
  matriz: { lugar: string; nombre: string; numero: number; tuyo: boolean; celdas: Celda[] }[];
  mio: Mio | null;
  lugares: Lugar[];
  pagos: Pago[];
}
interface Lectura { hoy: string; area_al_dia: boolean; tandas: Tanda[] }
interface CuentaDelArea { cuenta: string; nombre: string; clase: string; moneda: string; tanda?: boolean }

const c = (monto: string | null | undefined): number => (monto ? (pesosToCents(monto) ?? 0) : 0);
/** «$1,000» si son pesos justos; con centavos si no. Con los datos ocultos, la palabra que los tapa. */
const m = (monto: string | number | null | undefined): string => {
  const centavos = typeof monto === "number" ? monto : c(monto);
  return centavos % 100 === 0 ? pesosEnteros(centavos) : pesos(centavos);
};
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const larga = (f: string) => `${Number(f.slice(8))} de ${MESES[Number(f.slice(5, 7)) - 1]}`;
const corta = (f: string) => `${Number(f.slice(8))} ${MESES[Number(f.slice(5, 7)) - 1]!.slice(0, 3)}`;
const diaSemana = (f: string) => diaCorto(f).split(" ")[0]!.slice(0, 3);
const cortaConDia = (f: string) => `${diaSemana(f)} ${Number(f.slice(8))}`;
const mensajeDe = (e: unknown) => (e instanceof ErrorDeAccion ? e.message : "No se pudo. Intenta de nuevo.");
const lista = (xs: string[]) => (xs.length <= 1 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} y ${xs.at(-1)}`);

function cadencia(t: Tanda): string {
  if (t.frecuencia === "semanal") return `cada ${diaCorto(t.primera_fecha).split(" ")[0]}`;
  if (t.frecuencia === "quincenal") return "el día 15 y el último de cada mes";
  const dia = Number(t.primera_fecha.slice(8));
  return dia >= 29 ? "el último día de cada mes" : `el día ${dia} de cada mes`;
}
const PALABRAS = ["", "un", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve", "diez", "once", "doce"];
const enPalabras = (n: number) => PALABRAS[n] || String(n);
const cadaCuanto = (f: Tanda["frecuencia"]) => ({ semanal: "cada semana", quincenal: "cada quincena", mensual: "cada mes" })[f];

const CLAVE_CUENTA = (t: string) => `nodo.tanda.cuenta.${t}`;
const recordada = (t: string): string | null => {
  try {
    return localStorage.getItem(CLAVE_CUENTA(t));
  } catch {
    return null;
  }
};
const recordar = (t: string, cuenta: string | null) => {
  try {
    if (cuenta) localStorage.setItem(CLAVE_CUENTA(t), cuenta);
    else localStorage.removeItem(CLAVE_CUENTA(t));
  } catch {
    // dura esta visita
  }
};

// ---------------------------------------------------------------- acciones

interface Hecho { lote: string; repetido: boolean }
function useAcciones(area: string, recargar: () => void) {
  const avisar = useAviso();
  const [correr, dialogoDeConfirmacion] = useDinero();
  const enCurso = useRef(false);
  async function deshacer(lote: string) {
    try {
      await correr("finanzas.deshacer_operacion", { lote, motivo: "deshecho desde Tandas" });
      recargar();
      avisar("Deshecho");
    } catch (e) {
      if (!(e instanceof Cancelada)) avisar(mensajeDe(e));
    }
  }
  /** Una acción a la vez: un doble toque no lanza la segunda. Con `texto`, avisa y ofrece deshacer. */
  async function hacer(id: string, entrada: Record<string, unknown>, texto: string | null): Promise<Hecho | null> {
    if (enCurso.current) return null;
    enCurso.current = true;
    try {
      const r = await correr<Hecho>(id, { ...(id === "finanzas.deshacer_operacion" ? {} : { area }), motivo: "desde Tandas", ...entrada });
      recargar();
      if (texto && !r.repetido) avisar(texto, () => void deshacer(r.lote));
      return r;
    } catch (e) {
      if (!(e instanceof Cancelada)) avisar(mensajeDe(e));
      return null;
    } finally {
      enCurso.current = false;
    }
  }
  return { hacer, deshacer, dialogoDeConfirmacion };
}
type Acciones = ReturnType<typeof useAcciones>;

// ---------------------------------------------------------------- páginas

export function Tandas({ area }: { area: Area }) {
  const lectura = useAccion<Lectura>("finanzas.ver_tandas", { area: area.area });
  const cuentas = useAccion<{ cuentas: CuentaDelArea[] }>("finanzas.resumen", { area: area.area, campos: ["cuentas"] });
  const [elegida, setElegida] = useState<string | null>(null);
  const [nueva, setNueva] = useState(false);
  const escribe = area.nivel !== "leer";
  const propias = useMemo(() => (cuentas.datos?.cuentas ?? []).filter((x) => !x.tanda && !["credito", "prestamo", "inversion", "retiro"].includes(x.clase) && x.moneda === "MXN"), [cuentas.datos]);
  const acc = useAcciones(area.area, () => {
    lectura.recargar();
    cuentas.recargar();
  });
  return (
    <div className="tn">
      <Atras a={`/a/${area.area}`} nombre={area.nombre} />
      <div className="cab-pagina">
        <h1 className="titulo-pagina">Tandas</h1>
        {escribe && lectura.datos?.area_al_dia && (
          <div className="botones">
            <button type="button" className="boton pri" onClick={() => setNueva(true)}>
              Nueva tanda
            </button>
          </div>
        )}
      </div>
      <Cargable lectura={lectura} que="tus tandas">
        {(d) => {
          if (!d.area_al_dia) return <SinActualizar area={area} alActualizar={lectura.recargar} />;
          const t = d.tandas.find((x) => x.tanda === elegida) ?? d.tandas[0];
          return (
            <>
              {d.tandas.length === 0 ? (
                <SinTandas escribe={escribe} alCrear={() => setNueva(true)} />
              ) : (
                <>
                  {d.tandas.length > 1 && <Selector2 tandas={d.tandas} actual={t!.tanda} alElegir={setElegida} />}
                  {t && (t.rol === "participo" ? <Participo key={t.tanda} t={t} area={area} propias={propias} acc={acc} escribe={escribe} /> : <Organizo key={t.tanda} t={t} area={area} propias={propias} acc={acc} escribe={escribe} />)}
                </>
              )}
              <p className="pie-pagina">Una tanda depende de que todos cumplan. Nodo lleva la cuenta: no guarda el dinero ni responde por nadie.</p>
              {nueva && <NuevaTanda area={area} propias={propias} alCerrar={() => setNueva(false)} alCrear={(id) => { setNueva(false); setElegida(id); lectura.recargar(); cuentas.recargar(); }} />}
            </>
          );
        }}
      </Cargable>
      {acc.dialogoDeConfirmacion}
    </div>
  );
}

function Selector2({ tandas, actual, alElegir }: { tandas: Tanda[]; actual: string; alElegir: (id: string) => void }) {
  const nombre = useNombre();
  return (
    <div className="tn-dos" role="group" aria-label="Tus tandas">
      {tandas.map((t) => (
        <button key={t.tanda} type="button" aria-pressed={t.tanda === actual} onClick={() => alElegir(t.tanda)}>
          <b>{nombre(t.nombre)}</b>
          <small>
            {t.rol === "participo" ? "Participas." : "Organizas."} {t.terminada ? "Terminó" : t.rol === "participo" && t.mio?.tu_turno ? `Turno ${t.mio.tu_turno.numero} de ${t.n}` : `Va el ${t.turno_actual} de ${t.n}`}
          </small>
          <span>
            <Mascara texto={m(t.aportacion)} />
            <small>{cadaCuanto(t.frecuencia)}</small>
          </span>
        </button>
      ))}
    </div>
  );
}

function SinTandas({ escribe, alCrear }: { escribe: boolean; alCrear: () => void }) {
  return (
    <section className="hoja tn-vacio" aria-label="Todavía no tienes tandas">
      <DibujoSinTandas />
      <div>
        <h2>Todavía no tienes tandas</h2>
        <p className="gris">Una tanda es un grupo que pone la misma cantidad cada semana, quincena o mes; en cada turno, una persona se lleva todo. Aquí llevas la cuenta de lo que pones, de lo que te toca cobrar y, si la organizas, de quién ya te dio su parte.</p>
        <p className="gris">Lo que mueves en una tanda no cuenta como gasto ni como ingreso: es dinero tuyo que se aparta y regresa.</p>
        {escribe ? (
          <button type="button" className="boton pri" onClick={alCrear}>
            Anotar mi primera tanda
          </button>
        ) : (
          <p className="gris">Quien administra el área puede anotarlas.</p>
        )}
      </div>
    </section>
  );
}

/** Quién ya puso y quién falta; lo anota quien lleva la tanda. */
function Gente({ t, nombres, personas, alTocar, tocan }: { t: Tanda; nombres: string[]; personas: Persona[]; alTocar: (p: Persona) => void; tocan: boolean }) {
  const nombre = useNombre();
  return (
    <ul className="tn-gente">
      {personas.map((p) => {
        const pago = p.resta === "0.00" || p.pago !== null;
        const etiqueta = `${p.tuyo ? "Tú" : p.nombre}: ${pago ? "ya pagó" : "falta"}`;
        return (
          <li key={p.lugar}>
            {tocan && !p.tuyo ? (
              <button type="button" aria-pressed={pago} aria-label={etiqueta} onClick={() => alTocar(p)}>
                <Per nombre={p.nombre} color={colorDePersona(nombres, p.nombre)} />
                <span>{nombre(p.nombre)}</span>
              </button>
            ) : (
              <span className="sola" role="img" aria-label={etiqueta}>
                <Per nombre={p.nombre} color={colorDePersona(nombres, p.nombre)} />
                <span>{p.tuyo ? "Tú" : nombre(p.nombre)}</span>
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

// ---------------------------------------------------------------- participas

function Participo({ t, area, propias, acc, escribe }: { t: Tanda; area: Area; propias: CuentaDelArea[]; acc: Acciones; escribe: boolean }) {
  const [dialogo, setDialogo] = useState<"pago" | "cobro" | "editar" | null>(null);
  const nombre = useNombre();
  const mio = t.mio!;
  const nombres = t.lugares.map((l) => l.nombre);
  const sig = mio.siguiente_pago;
  const turno = mio.tu_turno;
  const mios = t.turnos.filter((x) => x.tuyo);
  const rueda = t.turnos.map((x) => ({ numero: x.numero, nombre: x.nombre, tuyo: x.tuyo, estado: x.estado }));
  const quePasa = (() => {
    if (t.terminada) return { dicho: "Esta tanda terminó", detalle: `Pusiste ${m(mio.pones_en_total)} y recibiste ${m(mio.cobrado)}. No ganas ni pierdes: lo juntas.` };
    if (turno) return { dicho: `Te tocan ${m(turno.monto)} el ${larga(turno.fecha)}`, detalle: `Tienes el turno ${turno.numero}. Pones ${m(t.aportacion)} ${cadencia(t)}.` };
    return { dicho: `Ya cobraste ${m(mio.cobrado)}`, detalle: mio.despues_de_cobrar.pagos ? `Te faltan ${mio.despues_de_cobrar.pagos} ${mio.despues_de_cobrar.pagos === 1 ? "pago" : "pagos"}, ${m(mio.despues_de_cobrar.monto)}: apártalos.` : "Ya pusiste todo lo que te tocaba." };
  })();
  const gente = (xs: Persona[]) => xs;
  async function marcarAjeno(p: Persona) {
    const a = t.actual!;
    const ya = p.resta === "0.00" || p.pago !== null;
    if (ya) {
      const pago = t.pagos.filter((x) => x.lugar === p.lugar && x.turno === a.numero).at(-1);
      if (pago?.lote) await acc.hacer("finanzas.deshacer_operacion", { lote: pago.lote }, null);
      return;
    }
    await acc.hacer("finanzas.anotar_pago_de_tanda", { tanda: t.tanda, lugar: p.lugar, turno: a.numero, sin_movimiento: true, huella: `tanda:${t.tanda}:${p.lugar}:${a.numero}:${p.resta}` }, `${p.nombre} ya pagó`);
  }
  return (
    <div className="doce">
      <section className="hoja" style={{ "--n": t.terminada ? 12 : 7 } as never} aria-label="Tu turno">
        <div className="tn-hero">
          <Rueda turnos={rueda} nombres={nombres} centro={{ grande: m(t.pozo), chico: t.terminada ? "terminó" : `va el ${t.turno_actual} de ${t.n}` }} descripcion={`${t.n} turnos. ${t.terminada ? "Terminó." : `Va el ${t.turno_actual}.`} ${mios.length ? `Tú tienes el ${mios.map((x) => x.numero).join(" y el ")}.` : ""}`} />
          <div className="tn-texto">
            <p className="dicho">
              <Mascara texto={taparImportes(quePasa.dicho)} />
            </p>
            <p className="gris">
              <Mascara texto={taparImportes(quePasa.detalle)} />
            </p>
            <div>
              <p className="tn-debe">
                <span>
                  Llevas {mio.pagos_hechos} de {mio.pagos_en_total} pagos
                </span>
                <b className="num">
                  <Mascara texto={m(mio.puesto)} />
                </b>
              </p>
              <div className="tn-barra" role="img" aria-label={`${mio.pagos_hechos} de ${mio.pagos_en_total} pagos`}>
                <i style={{ width: `${mio.pagos_en_total ? (mio.pagos_hechos * 100) / mio.pagos_en_total : 0}%` }} />
              </div>
            </div>
            <div className="botones">
              {escribe && sig && (
                <button type="button" className="boton pri" onClick={() => setDialogo("pago")}>
                  Ya pagué la del {Number(sig.fecha.slice(8))}
                </button>
              )}
              {escribe && turno?.ya_toca && (
                <button type="button" className={sig ? "boton" : "boton pri"} onClick={() => setDialogo("cobro")}>
                  Ya cobré mi turno
                </button>
              )}
              {escribe && (
                <button type="button" className="boton" onClick={() => setDialogo("editar")}>
                  Editar
                </button>
              )}
            </div>
          </div>
        </div>
      </section>

      {t.actual ? (
        <section className="hoja" style={{ "--n": 5 } as never} aria-label="El turno que va">
          <h2>
            <span style={{ color: "var(--tinta)", fontSize: "16px" }}>
              Turno {t.actual.numero}, recibe {t.actual.tuyo ? "Tú" : nombre(t.actual.nombre)}
            </span>
            <span>{diaCorto(t.actual.fecha)}</span>
          </h2>
          <p className="tn-cifra">
            <Mascara texto={m(t.actual.reunido)} /> <small>de {m(t.pozo)} reunidos</small>
          </p>
          <div className="tn-barra" style={{ margin: "0 0 16px" }} role="img" aria-label={`${t.actual.pagaron.length} de ${t.n} ya pagaron`}>
            <i style={{ width: `${(t.actual.pagaron.length * 100) / t.n}%` }} />
          </div>
          {t.actual.faltan.length > 0 && (
            <>
              <h3 className="mini-titulo">Faltan {t.actual.faltan.length}</h3>
              <Gente t={t} nombres={nombres} personas={gente(t.actual.faltan)} tocan={escribe} alTocar={(p) => void marcarAjeno(p)} />
            </>
          )}
          {t.actual.pagaron.length > 0 && (
            <>
              <h3 className="mini-titulo">Ya pagaron {t.actual.pagaron.length}</h3>
              <Gente t={t} nombres={nombres} personas={gente(t.actual.pagaron)} tocan={escribe} alTocar={(p) => void marcarAjeno(p)} />
            </>
          )}
          <p className="chica" style={{ paddingTop: 12, marginTop: "auto" }}>
            {t.organiza ? `Lo marca ${nombre(t.organiza)}, que la organiza.` : "Lo anotas tú."} {escribe && "Toca a quien ya pagó para anotarlo."}
          </p>
        </section>
      ) : t.terminada ? null : (
        <section className="hoja" style={{ "--n": 5 } as never}>
          <h2>Ya pasaron todos los turnos</h2>
          <p className="tn-fin">
            <Mascara texto={taparImportes(`${mio.despues_de_cobrar.pagos ? `Te faltan ${mio.despues_de_cobrar.pagos} ${mio.despues_de_cobrar.pagos === 1 ? "pago" : "pagos"}, ${m(mio.falta_por_poner)}. ` : ""}${turno ? `Tu turno sigue sin cobrar: ${m(turno.monto)}.` : ""}`)} />
          </p>
          <p className="chica">La tanda termina cuando hayas puesto y cobrado todo lo tuyo.</p>
        </section>
      )}

      <section className="hoja" style={{ "--n": 7 } as never} aria-label="Lo que sale y lo que entra">
        <h2>Lo que sale y lo que entra</h2>
        <Flujo t={t} />
      </section>

      <section className="hoja" style={{ "--n": 5 } as never} aria-label="En tus finanzas">
        <h2>En tus finanzas</h2>
        <ul className="tn-renglones">
          {t.terminada ? (
            <>
              <li>
                <span className="crece">
                  <b>Pusiste</b>
                  <small>En los {t.n} turnos</small>
                </span>
                <span className="der">
                  <Mascara texto={m(mio.puesto)} />
                </span>
              </li>
              <li>
                <span className="crece">
                  <b>Cobraste</b>
                  <small>Tu turno</small>
                </span>
                <span className="der">
                  <Mascara texto={m(mio.cobrado)} />
                </span>
              </li>
              <li>
                <span className="crece">
                  <b>Con la tanda</b>
                  <small>{c(mio.saldo_con_la_tanda) === 0 ? "Quedaron a mano" : "Lo que queda entre la tanda y tú"}</small>
                </span>
                <span className="der">
                  <Mascara texto={m(mio.saldo_con_la_tanda)} />
                </span>
              </li>
            </>
          ) : (
            <>
          {sig && (
            <li>
              <span className="crece">
                <b>Tu próximo pago</b>
                <small>
                  Está en <Link href={`/a/${area.area}/vence`}>Lo que vence</Link>
                </small>
              </span>
              <span className="der">
                <Mascara texto={m(sig.resta)} />
                <small>{larga(sig.fecha)}</small>
              </span>
            </li>
          )}
          {turno ? (
            <li>
              <span className="crece">
                <b>Tu turno</b>
                <small>Entrada esperada, no cuenta como sueldo</small>
              </span>
              <span className="der">
                <Mascara texto={m(turno.monto)} />
                <small>{larga(turno.fecha)}</small>
              </span>
            </li>
          ) : (
            <li>
              <span className="crece">
                <b>Tu turno</b>
                <small>Ya lo cobraste</small>
              </span>
              <span className="der">
                <Mascara texto={m(mio.cobrado)} />
              </span>
            </li>
          )}
          {mio.despues_de_cobrar.pagos > 0 && (
            <li>
              <span className="crece">
                <b>{turno ? "Después de cobrar" : "Lo que falta por poner"}</b>
                <small>
                  {turno ? `Te quedan ${mio.despues_de_cobrar.pagos} ${mio.despues_de_cobrar.pagos === 1 ? "pago" : "pagos"}: apártalos` : `${mio.despues_de_cobrar.pagos} ${mio.despues_de_cobrar.pagos === 1 ? "pago" : "pagos"}, es una deuda con la tanda`}
                </small>
              </span>
              <span className="der">
                <Mascara texto={m(mio.despues_de_cobrar.monto)} />
                {mio.despues_de_cobrar.hasta && <small>hasta el {larga(mio.despues_de_cobrar.hasta)}</small>}
              </span>
            </li>
          )}
            </>
          )}
        </ul>
        <p className="tn-nota">
          <Mascara texto={taparImportes(`Pones ${m(mio.pones_en_total)} en total y recibes ${m(mio.recibes_en_total)}. No ganas ni pierdes: lo juntas.`)} />
        </p>
      </section>

      <section className="hoja" style={{ "--n": 12 } as never} aria-label={`Los ${enPalabras(t.n)} turnos`}>
        <h2>Los {enPalabras(t.n)} turnos</h2>
        <ol className="tn-turnos" style={{ "--c": Math.min(t.n, 5) } as never}>
          {t.turnos.map((x) => (
            <li key={x.numero} className={x.tuyo ? "mio" : undefined}>
              <Per nombre={x.nombre} color={colorDePersona(nombres, x.nombre)} />
              <span>
                <b>{x.tuyo ? "Tú" : nombre(x.nombre)}</b>
                <small>{x.estado === "recibio" ? "Recibió" : x.estado === "actual" ? "Recibe" : `Turno ${x.numero}`}</small>
              </span>
              <time dateTime={x.fecha}>{corta(x.fecha)}</time>
            </li>
          ))}
        </ol>
      </section>

      {dialogo === "pago" && sig && (
        <DialogoDeMovimiento
          titulo={`Ya pagué la del ${larga(sig.fecha)}`}
          texto={`Anota los ${m(sig.resta)} que pusiste en «${nombre(t.nombre)}». Sale de tu cuenta contra la tanda: no es un gasto.`}
          tanda={t.tanda}
          propias={propias}
          cuentaInicial={t.cuenta_pago}
          accion="Anotar pago"
          alCerrar={() => setDialogo(null)}
          alMandar={async (v) => {
            const r = await acc.hacer("finanzas.anotar_pago_de_tanda", { tanda: t.tanda, lugar: sig.lugar, turno: sig.turno, ...v.entrada, huella: `tanda:${t.tanda}:${sig.lugar}:${sig.turno}:${sig.resta}` }, "Pago anotado");
            if (r) setDialogo(null);
          }}
        />
      )}
      {dialogo === "cobro" && turno && (
        <DialogoDeMovimiento
          titulo="Ya cobré mi turno"
          texto={`Anota lo que recibiste de «${nombre(t.nombre)}». Entra a tu cuenta contra la tanda: no es un ingreso. Lo que falta por poner queda como deuda con la tanda.`}
          tanda={t.tanda}
          propias={propias}
          cuentaInicial={t.cuenta_pago}
          accion="Anotar cobro"
          monto={{ etiqueta: "Lo que recibiste", inicial: turno.monto }}
          alCerrar={() => setDialogo(null)}
          alMandar={async (v) => {
            const r = await acc.hacer("finanzas.cobrar_tanda", { tanda: t.tanda, lugar: turno.lugar, ...(v.monto ? { monto: v.monto } : {}), ...v.entrada, huella: `tanda:${t.tanda}:${turno.lugar}:cobro` }, "Cobro anotado");
            if (r) setDialogo(null);
          }}
        />
      )}
      {dialogo === "editar" && <EditarTanda t={t} propias={propias} acc={acc} alCerrar={() => setDialogo(null)} />}
    </div>
  );
}

function Flujo({ t }: { t: Tanda }) {
  const mio = t.mio!;
  const filas = t.matriz.filter((f) => f.tuyo);
  const cobra = new Map(t.lugares.filter((l) => l.tuyo).map((l) => [l.numero, l.entregado !== null]));
  const nombreMes = (f: string) => MESES[Number(f.slice(5, 7)) - 1]!.slice(0, 3);
  return (
    <>
      <div className="tn-flujo-marco">
        <ul className="tn-flujo" style={{ "--cols": t.n, "--ancho": t.n > 12 ? "34px" : "0px" } as never}>
          {t.turnos.map((x) => {
            const celdas = filas.map((f) => f.celdas[x.numero - 1]!);
            const pagado = celdas.every((x2) => x2.resta === "0.00");
            const parcial = !pagado && celdas.some((x2) => c(x2.pagado) > 0);
            return (
              <li key={x.numero} className={pagado ? "hecho" : parcial ? "parcial" : undefined}>
                <span className={`sube${cobra.get(x.numero) ? " hecha" : ""}`}>{cobra.has(x.numero) && <><em>+<Mascara texto={m(t.pozo)} /></em><i /></>}</span>
                <span className="baja">
                  <i />
                </span>
                <b>{Number(x.fecha.slice(8))}</b>
                <small>{nombreMes(x.fecha)}</small>
              </li>
            );
          })}
        </ul>
      </div>
      <p className="tn-claves">
        <span>
          <i className="k1" />
          Pagado
        </span>
        <span>
          <i />
          Por pagar, <Mascara texto={m(t.aportacion)} />
        </span>
        <span>
          <i className="k3" />
          Por recibir
        </span>
        {c(mio.falta_por_poner) === 0 && <span className="gris">Todo pagado</span>}
      </p>
    </>
  );
}

// ---------------------------------------------------------------- organizas

function Organizo({ t, area, propias, acc, escribe }: { t: Tanda; area: Area; propias: CuentaDelArea[]; acc: Acciones; escribe: boolean }) {
  const nombre = useNombre();
  const oculto = useOculto();
  const avisar = useAviso();
  const nombres = t.lugares.map((l) => l.nombre);
  const [dialogo, setDialogo] = useState<"destino" | "entrega" | "editar" | null>(null);
  const [destino, setDestino] = useState<{ cuenta: string | null; sin: boolean }>(() => ({ cuenta: recordada(t.tanda) ?? null, sin: recordada(`${t.tanda}.sin`) === "1" }));
  const [paraQuien, setParaQuien] = useState<string | null>(null);
  const a = t.actual;
  const cuentaPorDefecto = destino.cuenta ?? propias.find((x) => x.nombre === t.cuenta_pago_nombre)?.cuenta ?? null;
  const nombreDeCuenta = propias.find((x) => x.cuenta === cuentaPorDefecto)?.nombre ?? t.cuenta_pago_nombre;
  const filaDe = (lugar: string) => t.matriz.find((f) => f.lugar === lugar)!;
  const faltan = a?.faltan.filter((p) => !p.tuyo) ?? [];
  const elegido = faltan.find((p) => p.lugar === paraQuien) ?? faltan[0];
  const mensaje = elegido && a ? mensajeDeCobro(elegido.nombre, c(elegido.resta), a.fecha) : null;
  const quienRecibe = a ? t.lugares.find((l) => l.lugar === a.lugar)! : null;

  async function tocar(lugar: string) {
    if (!a) return;
    const fila = filaDe(lugar);
    const celda = fila.celdas[a.numero - 1]!;
    if (celda.resta === "0.00") {
      const pago = t.pagos.filter((p) => p.lugar === lugar && p.turno === a.numero).at(-1);
      if (pago?.lote) await acc.hacer("finanzas.deshacer_operacion", { lote: pago.lote }, null);
      return;
    }
    if (!fila.tuyo && !destino.sin && !cuentaPorDefecto) {
      avisar("Antes elige a qué cuenta entra lo que te dan, o márcalo sin anotar dinero.");
      setDialogo("destino");
      return;
    }
    await acc.hacer(
      "finanzas.anotar_pago_de_tanda",
      { tanda: t.tanda, lugar, turno: a.numero, ...(destino.sin ? { sin_movimiento: true } : cuentaPorDefecto ? { cuenta: cuentaPorDefecto } : {}), huella: `tanda:${t.tanda}:${lugar}:${a.numero}:${celda.resta}` },
      `${fila.tuyo ? "Tu parte" : fila.nombre} marcada`,
    );
  }
  async function copiar() {
    if (!mensaje) return;
    try {
      await navigator.clipboard.writeText(mensaje);
    } catch {
      const x = document.createElement("textarea");
      x.value = mensaje;
      document.body.appendChild(x);
      x.select();
      document.execCommand("copy");
      x.remove();
    }
    avisar("Mensaje copiado");
  }
  const orden = t.lugares.filter((l) => l.entregado === null);
  const recibieron = t.lugares.filter((l) => l.entregado !== null).map((l) => (l.tuyo ? "Tú" : nombre(l.nombre)));
  async function mover(lugar: string, direccion: "subir" | "bajar") {
    await acc.hacer("finanzas.cambiar_orden_de_tanda", { tanda: t.tanda, lugar, direccion }, "Orden cambiado");
  }

  return (
    <div className="doce">
      <section className="hoja" style={{ "--n": t.terminada ? 12 : 7 } as never} aria-label="El turno que va">
        {a ? (
          <>
            <h2>
              <span style={{ color: "var(--tinta)", fontSize: "16px" }}>
                Turno {a.numero}, recibe {a.tuyo ? "Tú" : nombre(a.nombre)}
              </span>
              <span>{diaCorto(a.fecha)}</span>
            </h2>
            <p className="chica" style={{ margin: "-4px 0 12px" }}>
              {escribe ? "Toca a cada quien cuando te dé su parte." : "Así va el turno."}
            </p>
            <div className="tn-cosas">
              {t.lugares.map((l) => {
                const celda = filaDe(l.lugar).celdas[a.numero - 1]!;
                const pago = celda.resta === "0.00";
                const dia = celda.fecha ? cortaConDia(celda.fecha) : "";
                const texto = pago ? `Pagó el ${dia}` : c(celda.pagado) > 0 ? `Falta ${m(celda.resta)}` : "Falta";
                return (
                  <button key={l.lugar} type="button" className="tn-cosa" aria-pressed={pago} disabled={!escribe} onClick={() => void tocar(l.lugar)} aria-label={`${l.tuyo ? "Tú" : l.nombre}, turno ${l.numero}: ${texto}`}>
                    <Per nombre={l.nombre} color={colorDePersona(nombres, l.nombre)} />
                    <span>
                      {l.tuyo ? "Tú" : nombre(l.nombre)}
                      <small>
                        Turno {l.numero}. {taparImportes(texto)}
                      </small>
                    </span>
                    <i className="tn-tilde" aria-hidden="true" />
                  </button>
                );
              })}
            </div>
          </>
        ) : (
          <>
            <h2>Tanda terminada</h2>
            <p className="tn-fin">Ya entregaste los {t.n} turnos. Lo que juntaste de otros ya regresó a ellos, así que tu patrimonio quedó como estaba.</p>
            {escribe && (
              <div className="botones" style={{ marginTop: 12 }}>
                <button type="button" className="boton" onClick={() => setDialogo("editar")}>
                  Editar tanda
                </button>
              </div>
            )}
          </>
        )}
      </section>

      {!t.terminada && (
      <section className="hoja tn-reunido" style={{ "--n": 5 } as never} aria-label="Lo que tienes guardado">
        <h2>Lo que tienes guardado</h2>
        {a ? (
          <>
            <p className="tn-cifra">
              <Mascara texto={m(a.reunido)} /> <small>de {m(t.pozo)}</small>
            </p>
            <div className="tn-barra" style={{ margin: "0 0 10px" }} role="img" aria-label={`${a.pagaron.length} de ${t.n} ya pagaron`}>
              <i style={{ width: `${(a.pagaron.length * 100) / t.n}%` }} />
            </div>
            <p style={{ margin: 0 }}>{faltan.length ? <Mascara texto={taparImportes(`Faltan ${lista(faltan.map((p) => (oculto ? PALABRA : p.nombre)))}: ${m(faltan.reduce((s, p) => s + c(p.resta), 0))}.`)} /> : "Ya pagaron todos."}</p>
            <p className="chica">Es dinero de la tanda. No suma a tu patrimonio.</p>
            {mensaje && elegido && (
              <>
                {faltan.length > 1 && (
                  <Selector etiqueta="Mensaje para" value={elegido.lugar} onChange={(e) => setParaQuien(e.target.value)}>
                    {faltan.map((p) => (
                      <option key={p.lugar} value={p.lugar}>
                        {nombre(p.nombre)}
                      </option>
                    ))}
                  </Selector>
                )}
                <blockquote className="tn-mensaje">
                  <Mascara texto={oculto ? PALABRA : mensaje} />
                </blockquote>
              </>
            )}
            <div className="botones">
              {mensaje && (
                <button type="button" className="boton pri" onClick={() => void copiar()}>
                  Copiar mensaje
                </button>
              )}
              {escribe && quienRecibe && (
                <button type="button" className={mensaje ? "boton" : "boton pri"} onClick={() => setDialogo("entrega")}>
                  {a.tuyo ? "Marcar mi turno" : `Entregar a ${nombre(a.nombre)}`}
                </button>
              )}
            </div>
            <p className="chica">{mensaje ? "El mensaje lo mandas tú. Nodo no les escribe." : "Nodo no le escribe a nadie."}</p>
            {escribe && (
              <p className="chica tn-destino">
                {destino.sin ? "No se anota dinero en tus cuentas." : nombreDeCuenta ? `Lo que te dan entra a ${nombreDeCuenta}.` : "Aún no eliges a qué cuenta entra lo que te dan."}{" "}
                <button type="button" className="boton texto" onClick={() => setDialogo("destino")}>
                  Cambiar
                </button>
              </p>
            )}
          </>
        ) : (
          <p className="tn-fin">No queda nada guardado de esta tanda.</p>
        )}
      </section>

            )}

      <section className="hoja" style={{ "--n": t.terminada ? 12 : 7 } as never} aria-label="Pagos por turno">
        <h2>Pagos por turno</h2>
        <div className="tn-cuadricula-marco">
          <div className="tn-cuadricula" role="table" aria-label="Pagos por persona y turno" style={{ "--cols": t.n } as never}>
            <div role="row">
              <span role="columnheader">Persona</span>
              {t.turnos.map((x) => (
                <b key={x.numero} role="columnheader" className={x.numero === t.turno_actual ? "hoy" : undefined}>
                  {x.numero}
                </b>
              ))}
            </div>
            {t.matriz.map((f) => (
              <div role="row" key={f.lugar}>
                <span role="rowheader" className="nombre">
                  {f.tuyo ? "Tú" : nombre(f.nombre)}
                </span>
                {f.celdas.map((x) => {
                  const clase = x.estado === "a_tiempo" ? "a" : x.estado === "tarde" || x.estado === "parcial" ? "d" : x.estado === "no_toca" ? "n" : "";
                  const dicho = { a_tiempo: "pagó a tiempo", tarde: "pagó unos días después", parcial: `pagó una parte, falta ${m(x.resta)}`, falta: "falta", no_toca: "todavía no toca" }[x.estado];
                  return (
                    <span role="cell" key={x.turno} aria-label={`${oculto ? "" : f.nombre}, turno ${x.turno}: ${taparImportes(dicho)}`}>
                      <i className={`tn-m ${clase}`} aria-hidden="true" />
                    </span>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
        <p className="tn-claves">
          <span>
            <i className="m-a" />A tiempo
          </span>
          <span>
            <i className="m-d" />
            Unos días después
          </span>
          <span>
            <i className="m-f" />
            Falta
          </span>
          <span>
            <i className="m-n" />
            No toca
          </span>
        </p>
      </section>

      {!t.terminada && (
      <section className="hoja" style={{ "--n": 5 } as never} aria-label="El orden">
        <h2>El orden</h2>
        <ul className="tn-orden">
          {orden.map((l, k) => {
            const turno = t.turnos.find((x) => x.numero === l.numero)!;
            const bloqueado = l.numero === t.turno_actual;
            const sube = !bloqueado && k > 0 && orden[k - 1]!.numero !== t.turno_actual;
            const baja = !bloqueado && k < orden.length - 1;
            return (
              <li key={l.lugar}>
                <span className="n">{l.numero}</span>
                <Per nombre={l.nombre} color={colorDePersona(nombres, l.nombre)} tam={44} />
                <span className="crece">
                  <b style={{ fontWeight: 500 }}>{l.tuyo ? "Tú" : nombre(l.nombre)}</b>
                  <small>{corta(turno.fecha)}</small>
                </span>
                {bloqueado ? (
                  <span className="chica">Ya no se mueve</span>
                ) : (
                  escribe && (
                    <span className="mover">
                      <button type="button" className="boton" disabled={!sube} aria-label={`Subir a ${oculto ? "esta persona" : l.nombre}`} onClick={() => void mover(l.lugar, "subir")}>
                        ↑
                      </button>
                      <button type="button" className="boton" disabled={!baja} aria-label={`Bajar a ${oculto ? "esta persona" : l.nombre}`} onClick={() => void mover(l.lugar, "bajar")}>
                        ↓
                      </button>
                    </span>
                  )
                )}
              </li>
            );
          })}
        </ul>
        {recibieron.length > 0 && <p className="tn-nota">{recibieron.length === 1 ? `${recibieron[0]} ya recibió.` : `${lista(recibieron)} ya recibieron.`}</p>}
        {escribe && (
          <div className="botones" style={{ marginTop: 12 }}>
            <button type="button" className="boton" onClick={() => setDialogo("editar")}>
              Editar tanda
            </button>
          </div>
        )}
      </section>
      )}

      {dialogo === "destino" && (
        <DialogoDeDestino
          propias={propias}
          inicial={destino}
          cuentaHabitual={t.cuenta_pago}
          alCerrar={() => setDialogo(null)}
          alGuardar={(d) => {
            recordar(t.tanda, d.cuenta);
            recordar(`${t.tanda}.sin`, d.sin ? "1" : null);
            setDestino(d);
            setDialogo(null);
          }}
        />
      )}
      {dialogo === "entrega" && a && quienRecibe && (
        <DialogoDeMovimiento
          titulo={a.tuyo ? "Marcar mi turno" : `Entregar a ${nombre(a.nombre)}`}
          texto={
            a.tuyo
              ? "Es tu turno: lo reunido ya está contigo. Solo se marca como entregado."
              : `${faltan.length ? `Aún faltan ${faltan.length}: se entrega lo reunido. ` : ""}Sale de tu cuenta contra la tanda: no es un gasto.`
          }
          tanda={t.tanda}
          propias={propias}
          cuentaInicial={cuentaPorDefecto ? (propias.find((x) => x.cuenta === cuentaPorDefecto)?.cuenta ?? null) : t.cuenta_pago}
          sinCuenta={a.tuyo}
          accion={a.tuyo ? "Marcar entregado" : "Entregar"}
          monto={a.tuyo ? undefined : { etiqueta: "Lo que entregas", inicial: a.reunido }}
          alCerrar={() => setDialogo(null)}
          alMandar={async (v) => {
            const r = await acc.hacer("finanzas.entregar_tanda", { tanda: t.tanda, lugar: a.lugar, ...(v.monto ? { monto: v.monto } : {}), ...v.entrada, huella: `tanda:${t.tanda}:${a.lugar}:entrega` }, a.tuyo ? "Turno marcado" : `Entregado a ${a.nombre}`);
            if (r) setDialogo(null);
          }}
        />
      )}
      {dialogo === "editar" && <EditarTanda t={t} propias={propias} acc={acc} alCerrar={() => setDialogo(null)} />}
    </div>
  );
}

// ---------------------------------------------------------------- diálogos

interface Resultado {
  entrada: Record<string, unknown>;
  monto: string | null;
}
function DialogoDeMovimiento(p: {
  titulo: string;
  texto: string;
  tanda: string;
  propias: CuentaDelArea[];
  cuentaInicial: string | null;
  accion: string;
  monto?: { etiqueta: string; inicial: string } | undefined;
  sinCuenta?: boolean;
  alCerrar: () => void;
  alMandar: (r: Resultado) => Promise<void>;
}) {
  const [cuenta, setCuenta] = useState<string>(() => {
    const guardada = recordada(p.tanda);
    return [guardada, p.cuentaInicial].find((x) => x && p.propias.some((c) => c.cuenta === x)) ?? p.propias[0]?.cuenta ?? "";
  });
  const [sin, setSin] = useState(p.sinCuenta === true || p.propias.length === 0);
  const [monto, setMonto] = useState(p.monto?.inicial ?? "");
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  async function mandar(e: FormEvent) {
    e.preventDefault();
    if (ocupado) return;
    if (p.monto && !(c(monto) > 0)) return setError("Escribe cuánto fue, en pesos.");
    setOcupado(true);
    if (!sin && cuenta) recordar(p.tanda, cuenta);
    await p.alMandar({ entrada: sin ? { sin_movimiento: true } : { cuenta }, monto: p.monto ? monto : null });
    setOcupado(false);
  }
  return (
    <Dialogo abierto onCerrar={p.alCerrar} titulo={p.titulo} clase="ficha-tanda" area="finanzas">
      <form className="ficha-tanda" onSubmit={(e) => void mandar(e)}>
        <p style={{ margin: 0 }}>{p.texto}</p>
        {p.monto && <Campo etiqueta={p.monto.etiqueta} inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value)} error={error} />}
        {!p.sinCuenta && (
          <>
            {!sin && (
              <Selector etiqueta="Cuenta" value={cuenta} onChange={(e) => setCuenta(e.target.value)}>
                {p.propias.map((x) => (
                  <option key={x.cuenta} value={x.cuenta}>
                    {x.nombre}
                  </option>
                ))}
              </Selector>
            )}
            <label className="opcion">
              <input type="checkbox" checked={sin} onChange={(e) => setSin(e.target.checked)} />
              No anotar movimiento en mis cuentas
            </label>
            {sin && <p className="chica">Úsalo si el dinero ya salió antes o no lo llevas en Nodo: solo queda marcado y tus cuentas no cambian. La cuenta de la tanda sí lo cuenta, para que lo puesto y lo cobrado cuadren.</p>}
          </>
        )}
        <div className="acciones">
          <button type="button" className="boton" onClick={p.alCerrar}>
            Cancelar
          </button>
          <button type="submit" className="boton pri" disabled={ocupado}>
            {p.accion}
          </button>
        </div>
      </form>
    </Dialogo>
  );
}

function DialogoDeDestino({ propias, inicial, cuentaHabitual, alCerrar, alGuardar }: { propias: CuentaDelArea[]; inicial: { cuenta: string | null; sin: boolean }; cuentaHabitual: string | null; alCerrar: () => void; alGuardar: (d: { cuenta: string | null; sin: boolean }) => void }) {
  const [cuenta, setCuenta] = useState(inicial.cuenta ?? cuentaHabitual ?? propias[0]?.cuenta ?? "");
  const [sin, setSin] = useState(inicial.sin);
  return (
    <Dialogo abierto onCerrar={alCerrar} titulo="¿A qué cuenta entra lo que te dan?" clase="ficha-tanda" area="finanzas">
      <form className="ficha-tanda" onSubmit={(e) => { e.preventDefault(); alGuardar({ cuenta: sin ? null : cuenta || null, sin }); }}>
        <p style={{ margin: 0 }}>Cada parte que marques se anota como un movimiento entre esa cuenta y la tanda. No es un ingreso: es dinero de otros que pasa por tu cuenta.</p>
        {!sin && (
          <Selector etiqueta="Cuenta" value={cuenta} onChange={(e) => setCuenta(e.target.value)}>
            {propias.map((x) => (
              <option key={x.cuenta} value={x.cuenta}>
                {x.nombre}
              </option>
            ))}
          </Selector>
        )}
        <label className="opcion">
          <input type="checkbox" checked={sin} onChange={(e) => setSin(e.target.checked)} />
          Solo marcar, sin anotar dinero en mis cuentas
        </label>
        <div className="acciones">
          <button type="button" className="boton" onClick={alCerrar}>
            Cancelar
          </button>
          <button type="submit" className="boton pri">
            Guardar
          </button>
        </div>
      </form>
    </Dialogo>
  );
}

function EditarTanda({ t, propias, acc, alCerrar }: { t: Tanda; propias: CuentaDelArea[]; acc: Acciones; alCerrar: () => void }) {
  const [nombre, setNombre] = useState(t.nombre);
  const [organiza, setOrganiza] = useState(t.organiza ?? "");
  const [cuenta, setCuenta] = useState(propias.find((x) => x.nombre === t.cuenta_pago_nombre)?.cuenta ?? "");
  const [nombres, setNombres] = useState<Record<string, string>>(() => Object.fromEntries(t.lugares.map((l) => [l.lugar, l.nombre])));
  const [quitar, setQuitar] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const intocada = t.pagos.length === 0 && t.lugares.every((l) => l.entregado === null);
  async function guardar(e: FormEvent) {
    e.preventDefault();
    if (ocupado) return;
    setOcupado(true);
    const cambios = t.lugares.filter((l) => nombres[l.lugar]!.trim() && nombres[l.lugar]!.trim() !== l.nombre).map((l) => ({ lugar: l.lugar, nombre: nombres[l.lugar]!.trim() }));
    const r = await acc.hacer(
      "finanzas.cambiar_tanda",
      { tanda: t.tanda, ...(nombre.trim() && nombre.trim() !== t.nombre ? { nombre: nombre.trim() } : {}), organiza: organiza.trim() || null, cuenta_pago: cuenta || null, ...(cambios.length ? { nombres: cambios } : {}) },
      "Tanda actualizada",
    );
    setOcupado(false);
    if (r) alCerrar();
  }
  return (
    <>
      <Dialogo abierto={!quitar} onCerrar={alCerrar} titulo="Editar tanda" clase="ficha-tanda" area="finanzas">
        <form className="ficha-tanda" onSubmit={(e) => void guardar(e)}>
          <Campo etiqueta="Nombre de la tanda" value={nombre} maxLength={40} onChange={(e) => setNombre(e.target.value)} />
          {t.rol === "participo" && <Campo etiqueta="Quién la organiza" value={organiza} maxLength={40} onChange={(e) => setOrganiza(e.target.value)} />}
          <Selector etiqueta={t.rol === "participo" ? "Cuenta de la que sueles poner" : "Cuenta a la que entra lo que juntas"} value={cuenta} onChange={(e) => setCuenta(e.target.value)}>
            <option value="">Ninguna: la elijo cada vez</option>
            {propias.map((x) => (
              <option key={x.cuenta} value={x.cuenta}>
                {x.nombre}
              </option>
            ))}
          </Selector>
          <fieldset style={{ border: 0, padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: 8 }}>
            <legend className="mini-titulo" style={{ padding: 0 }}>
              Los nombres
            </legend>
            {t.lugares.map((l) => (
              <Campo key={l.lugar} etiqueta={`Turno ${l.numero}`} value={nombres[l.lugar] ?? ""} maxLength={40} onChange={(e) => setNombres({ ...nombres, [l.lugar]: e.target.value })} />
            ))}
          </fieldset>
          <p className="chica">{intocada ? "Para cambiar la cantidad, la frecuencia o el primer día, anota otra tanda y quita esta." : "La cantidad, la frecuencia y el primer día ya no cambian: ya hay pagos anotados."}</p>
          <div className="acciones">
            <button type="button" className="boton" onClick={() => setQuitar(true)}>
              Quitar tanda
            </button>
            <button type="button" className="boton" onClick={alCerrar}>
              Cancelar
            </button>
            <button type="submit" className="boton pri" disabled={ocupado}>
              Guardar
            </button>
          </div>
        </form>
      </Dialogo>
      <Confirmar
        abierto={quitar}
        titulo="¿Quitar esta tanda?"
        texto="Se quita de tu lista con todo lo que anotaste. Solo se puede si no movió dinero en tus cuentas; si ya lo hizo, primero deshaz esos movimientos."
        accion="Sí, quitar"
        onCerrar={() => setQuitar(false)}
        onConfirmar={async () => {
          const r = await acc.hacer("finanzas.quitar_tanda", { tanda: t.tanda }, "Tanda quitada");
          if (r) alCerrar();
          else setQuitar(false);
        }}
      />
    </>
  );
}

// ---------------------------------------------------------------- nueva tanda

interface Fila { nombre: string; tuyo: boolean; clave: number }
const siguienteQuincena = (hoy: string): string => {
  const [y, mo, d] = hoy.split("-").map(Number) as [number, number, number];
  const ultimo = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  const dia = d < 15 ? 15 : d < ultimo ? ultimo : 15;
  const mes = d < ultimo || d < 15 ? mo : mo + 1;
  return new Date(Date.UTC(y, mes - 1, dia)).toISOString().slice(0, 10);
};
const enDias = (hoy: string, n: number) => new Date(Date.parse(`${hoy}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

function NuevaTanda({ area, propias, alCerrar, alCrear }: { area: Area; propias: CuentaDelArea[]; alCerrar: () => void; alCrear: (id: string) => void }) {
  const [paso, setPaso] = useState(1);
  const [rol, setRol] = useState<"participo" | "organizo">("participo");
  const [nombre, setNombre] = useState("");
  const [organiza, setOrganiza] = useState("");
  const [aportacion, setAportacion] = useState("");
  const [frecuencia, setFrecuencia] = useState<"semanal" | "quincenal" | "mensual">("quincenal");
  const hoy = new Intl.DateTimeFormat("en-CA").format(new Date());
  const [primera, setPrimera] = useState(siguienteQuincena(hoy));
  const [cuenta, setCuenta] = useState("");
  const clave = useRef(3);
  const [filas, setFilas] = useState<Fila[]>([{ nombre: "Tú", tuyo: true, clave: 0 }, { nombre: "", tuyo: false, clave: 1 }, { nombre: "", tuyo: false, clave: 2 }]);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [yaPuse, setYaPuse] = useState(false);
  const [yaCobre, setYaCobre] = useState(false);
  const [yaEntregue, setYaEntregue] = useState(false);
  const avisar = useAviso();
  const [correr, confirmacion] = useDinero();
  const llenas = filas.filter((f) => f.nombre.trim());
  useEffect(() => {
    if (frecuencia === "quincenal") setPrimera((p) => (p ? p : siguienteQuincena(hoy)));
  }, [frecuencia, hoy]);

  function alElegirFrecuencia(f: typeof frecuencia) {
    setFrecuencia(f);
    setPrimera(f === "quincenal" ? siguienteQuincena(hoy) : f === "semanal" ? enDias(hoy, 7) : enDias(hoy, 30));
  }
  function siguiente() {
    setError(null);
    if (paso === 1 && !nombre.trim()) return setError("Ponle un nombre a la tanda, como «Oficina» o «Familia».");
    if (paso === 2) {
      if (!(c(aportacion.replace(/[$,\s]/g, "")) > 0)) return setError("Escribe cuánto pone cada número en cada turno, en pesos.");
      if (!primera) return setError("Elige el día del primer turno.");
    }
    setPaso(paso + 1);
  }
  async function crear(e: FormEvent) {
    e.preventDefault();
    if (ocupado) return;
    setError(null);
    if (llenas.length < 2) return setError("Una tanda lleva al menos dos números. Escribe el nombre de cada quien.");
    if (rol === "participo" && !llenas.some((f) => f.tuyo)) return setError("Marca cuál de los números es tuyo.");
    setOcupado(true);
    try {
      const r = await correr<{ tanda: string }>("finanzas.crear_tanda", {
        area: area.area,
        nombre: nombre.trim(),
        rol,
        aportacion: aportacion.replace(/[$,\s]/g, ""),
        frecuencia,
        primera_fecha: primera,
        participantes: llenas.map((f) => ({ nombre: f.nombre.trim(), tuyo: f.tuyo })),
        ...(organiza.trim() && rol === "participo" ? { organiza: organiza.trim() } : {}),
        ...(cuenta ? { cuenta_pago: cuenta } : {}),
        ...(rol === "participo" && yaPuse ? { ya_puesto: true } : {}),
        ...(rol === "participo" && yaCobre ? { ya_cobrado: true } : {}),
        ...(rol === "organizo" && yaEntregue ? { ya_entregado: true } : {}),
        motivo: "tanda nueva desde Tandas",
      });
      avisar("Tanda anotada");
      alCrear(r.tanda);
    } catch (x) {
      if (!(x instanceof Cancelada)) setError(mensajeDe(x));
    }
    setOcupado(false);
  }
  const cambiar = (clv: number, parte: Partial<Fila>) => setFilas(filas.map((f) => (f.clave === clv ? { ...f, ...parte } : f)));
  const mover = (k: number, d: -1 | 1) => {
    const copia = [...filas];
    const otro = copia[k + d];
    if (!otro) return;
    copia[k + d] = copia[k]!;
    copia[k] = otro;
    setFilas(copia);
  };
  const n = llenas.length;
  // si el primer turno ya pasó, se pregunta qué de eso ya se hizo: lo que no se conteste queda pendiente
  const dias = n >= 2 && primera ? fechasDeTurnos(frecuencia, primera, n) : [];
  const pasaron = dias.filter((f) => f < hoy).length;
  const tuTurnoPaso = filas.filter((f) => f.nombre.trim()).some((f, k) => f.tuyo && dias[k] !== undefined && dias[k]! < hoy);
  return (
    <Dialogo abierto onCerrar={alCerrar} titulo="Nueva tanda" clase="ficha-tanda" area="finanzas">
      <ol className="tn-pasos" aria-label={`Paso ${paso} de 3`}>
        {[1, 2, 3].map((k) => (
          <li key={k} aria-current={k === paso ? "step" : undefined} className={k < paso ? "hecho" : undefined} />
        ))}
      </ol>
      <form className="ficha-tanda" onSubmit={(e) => (paso < 3 ? (e.preventDefault(), siguiente()) : void crear(e))} noValidate>
        {paso === 1 && (
          <>
            <div className="elige" role="group" aria-label="¿Qué haces en ella?">
              <button type="button" aria-pressed={rol === "participo"} onClick={() => setRol("participo")}>
                <b>Participo</b>
                <small>Pongo mi parte y cobro mi turno</small>
              </button>
              <button type="button" aria-pressed={rol === "organizo"} onClick={() => setRol("organizo")}>
                <b>Organizo</b>
                <small>Junto lo de todos y entrego cada turno</small>
              </button>
            </div>
            <Campo etiqueta="Nombre de la tanda" value={nombre} maxLength={40} placeholder="Oficina" onChange={(e) => setNombre(e.target.value)} />
            {rol === "participo" && <Campo etiqueta="Quién la organiza (si quieres anotarlo)" value={organiza} maxLength={40} onChange={(e) => setOrganiza(e.target.value)} />}
          </>
        )}
        {paso === 2 && (
          <>
            <Campo etiqueta="Cuánto pone cada número en cada turno" inputMode="decimal" placeholder="1000" value={aportacion} onChange={(e) => setAportacion(e.target.value)} />
            <Selector etiqueta="Cada cuánto" value={frecuencia} onChange={(e) => alElegirFrecuencia(e.target.value as typeof frecuencia)}>
              <option value="semanal">Cada semana</option>
              <option value="quincenal">Cada quincena (el 15 y el último día)</option>
              <option value="mensual">Cada mes</option>
            </Selector>
            <Campo etiqueta="Día del primer turno" type="date" value={primera} onChange={(e) => setPrimera(e.target.value)} ayuda={frecuencia === "quincenal" ? "Una tanda quincenal empieza el 15 o el último día del mes." : undefined} />
            <Selector etiqueta={rol === "participo" ? "Cuenta de la que sueles poner (opcional)" : "Cuenta a la que entra lo que juntas (opcional)"} value={cuenta} onChange={(e) => setCuenta(e.target.value)}>
              <option value="">La elijo cada vez</option>
              {propias.map((x) => (
                <option key={x.cuenta} value={x.cuenta}>
                  {x.nombre}
                </option>
              ))}
            </Selector>
          </>
        )}
        {paso === 3 && (
          <>
            <p style={{ margin: 0 }}>Escribe los nombres en el orden de los turnos. Si alguien tiene dos números, escríbelo dos veces. Son solo nombres: Nodo no les escribe a nadie.</p>
            {filas.map((f, k) => (
              <div className="fila-nombre" key={f.clave}>
                <span className="n">{k + 1}</span>
                <input type="text" aria-label={`Nombre del turno ${k + 1}`} value={f.nombre} maxLength={40} autoComplete="off" onChange={(e) => cambiar(f.clave, { nombre: e.target.value })} />
                <label className="tuyo">
                  <input type="checkbox" checked={f.tuyo} onChange={(e) => cambiar(f.clave, { tuyo: e.target.checked })} />
                  Es mío
                </label>
                <button type="button" className="boton" aria-label={`Subir el turno ${k + 1}`} disabled={k === 0} onClick={() => mover(k, -1)}>
                  ↑
                </button>
                <button type="button" className="boton" aria-label={`Quitar el turno ${k + 1}`} disabled={filas.length <= 2} onClick={() => setFilas(filas.filter((x) => x.clave !== f.clave))}>
                  ×
                </button>
              </div>
            ))}
            <div className="acciones" style={{ justifyContent: "flex-start" }}>
              <button type="button" className="boton" disabled={filas.length >= 60} onClick={() => setFilas([...filas, { nombre: "", tuyo: false, clave: clave.current++ }])}>
                Añadir número
              </button>
            </div>
            {pasaron > 0 && (
              <fieldset className="ya-paso">
                <legend>
                  Ya {pasaron === 1 ? "pasó 1 turno" : `pasaron ${pasaron} turnos`}
                </legend>
                {rol === "participo" ? (
                  <>
                    <label className="opcion">
                      <input type="checkbox" checked={yaPuse} onChange={(e) => setYaPuse(e.target.checked)} />
                      Ya puse mis pagos de {pasaron === 1 ? "ese turno" : "esos turnos"}
                    </label>
                    {tuTurnoPaso && (
                      <label className="opcion">
                        <input type="checkbox" checked={yaCobre} onChange={(e) => setYaCobre(e.target.checked)} />
                        Ya cobré mi turno
                      </label>
                    )}
                  </>
                ) : (
                  <label className="opcion">
                    <input type="checkbox" checked={yaEntregue} onChange={(e) => setYaEntregue(e.target.checked)} />
                    Todos pagaron y ya entregué {pasaron === 1 ? "ese turno" : "esos turnos"}
                  </label>
                )}
                <p className="chica">Se marcan sin mover dinero de tus cuentas. Lo que no marques queda como pendiente.</p>
              </fieldset>
            )}
            {n >= 2 && c(aportacion.replace(/[$,\s]/g, "")) > 0 && (
              <p className="resumen">
                Son {n} números: cada turno se cobran {m(c(aportacion.replace(/[$,\s]/g, "")) * n)}. El primero cobra el {larga(primera)}.
              </p>
            )}
          </>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="acciones">
          <button type="button" className="boton" onClick={paso === 1 ? alCerrar : () => setPaso(paso - 1)}>
            {paso === 1 ? "Cancelar" : "Atrás"}
          </button>
          <button type="submit" className="boton pri" disabled={ocupado}>
            {paso < 3 ? "Siguiente" : "Crear tanda"}
          </button>
        </div>
      </form>
      {confirmacion}
    </Dialogo>
  );
}
