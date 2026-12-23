import { type ReactNode, useMemo, useState } from "react";
import { Link } from "wouter";
import { accion, useAccion } from "../lib/api.ts";
import { diaMes, montoTexto } from "../lib/formato.ts";
import { Mascara } from "../lib/Mascara.tsx";
import { useOculto } from "../lib/useOculto.ts";
import { type Area, useAreas } from "../marco/areas.tsx";
import { Atras } from "../ui/Atras.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Selector } from "../ui/Campo.tsx";
import { Cargable } from "../ui/Estados.tsx";
import { type DestinoLeido, MODOS, type Modo } from "./Casilla.tsx";
import { rutaDe } from "./Conexion.tsx";
import { DosTickets, Ticket } from "./dibujos.tsx";
import "./dinero.css";

// «Lo que te cuesta cada cosa»: lo conectado de Finanzas, junto por viaje, mascota, auto, casa o salud, por mes y por año. Debajo, lo que
// parece repetido y todavía no se conecta, y qué hacer con los gastos de cada área.

interface Cosa { area: string; area_nombre: string; modulo: string; cosa: string | null; nombre: string; moneda: string; total: string; gastos: number; por_mes: string[] }
interface Separado { movimiento: string; conexion: string; area_nombre: string; en_area: Lado; en_finanzas: Lado }
interface Costos { hoy: string; anio: number; cosas: Cosa[]; separados: Separado[] }
const MESES = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
/** Las áreas que llevan gastos propios (las que declaran su dinero en su módulo). */
const CON_GASTOS = ["casa", "salud", "viajes", "mascotas", "auto", "deseados"];
const A_LA_VISTA = 5;
const num = (t: string) => Number(t);
const clave = (c: Cosa) => `${c.area}|${c.cosa ?? ""}|${c.moneda}`;
/** «Tu casa» si el área se llama como su módulo; con otro nombre, el suyo. */
const COMO: Record<string, string> = { Casa: "Tu casa", Salud: "Tu salud", "Por comprar": "Lo que querías comprar" };
const nombreDe = (c: Cosa) => (c.cosa ? c.nombre : (COMO[c.nombre] ?? c.nombre));

function Tickets({ cosas, valor }: { cosas: Cosa[]; valor: (c: Cosa) => number }) {
  const oculto = useOculto();
  const mayor = Math.max(1, ...cosas.map(valor));
  return (
    <ul className="cx-tickets">
      {cosas.map((c) => (
        <li key={clave(c)} data-area={c.modulo}>
          <Ticket modulo={c.modulo} oculto={oculto} parte={valor(c) / mayor} tramos={valor(c) === num(c.total) ? c.por_mes.map(num) : [valor(c)]} />
          <span>{nombreDe(c)}</span>
        </li>
      ))}
    </ul>
  );
}

const Importe = ({ v, moneda }: { v: number; moneda: string }) => <Mascara texto={montoTexto(v.toFixed(2), moneda)} />;

export function LoQueTeCuesta({ area }: { area: Area }) {
  const [anio, setAnio] = useState<number | null>(null);
  const [mes, setMes] = useState("");
  const lectura = useAccion<Costos>("finanzas.lo_que_te_cuesta", { area: area.area, ...(anio ? { anio } : {}) });
  const escribe = area.nivel !== "leer";
  return (
    <div className="cx-pagina" data-area="finanzas">
      <Atras a={`/a/${area.area}`} nombre={area.nombre} />
      <div className="cab-pagina">
        <h1 className="titulo-pagina">Lo que te cuesta cada cosa</h1>
        {lectura.datos && (
          <div className="cx-periodo">
            <Selector etiqueta="Mes" value={mes} onChange={(e) => setMes(e.target.value)}>
              <option value="">Todo el año</option>
              {MESES.map((m, i) => (
                <option key={m} value={i}>
                  {m}
                </option>
              ))}
            </Selector>
            <Selector etiqueta="Año" value={lectura.datos.anio} onChange={(e) => setAnio(Number(e.target.value))}>
              {[0, 1, 2, 3].map((n) => Number(lectura.datos!.hoy.slice(0, 4)) - n).map((a) => (
                <option key={a}>{a}</option>
              ))}
            </Selector>
          </div>
        )}
      </div>
      <Cargable lectura={lectura} que="lo que te cuesta cada cosa">
        {(l) => <Costos area={area} l={l} mes={mes === "" ? null : Number(mes)} />}
      </Cargable>
      {escribe && !!lectura.datos?.separados.length && <Separados area={area} lista={lectura.datos.separados} />}
      {escribe && <Parecidos area={area} alConectar={lectura.recargar} />}
      {escribe && <Conexiones />}
    </div>
  );
}

function Costos({ area, l, mes }: { area: Area; l: Costos; mes: number | null }) {
  const oculto = useOculto();
  const valor = (c: Cosa) => (mes === null ? num(c.total) : num(c.por_mes[mes]!));
  // en orden de lo que costaron en ese periodo, y en pesos primero: las monedas no se comparan entre sí
  const cosas = useMemo(() => l.cosas.filter((c) => valor(c) !== 0).sort((a, b) => Number(b.moneda === "MXN") - Number(a.moneda === "MXN") || valor(b) - valor(a)), [l, mes]);
  const cuando = mes === null ? `en ${l.anio}` : `en ${MESES[mes]!.toLowerCase()} de ${l.anio}`;
  if (!cosas.length)
    return (
      <section className="hoja cx-vacio">
        <figure>
          <DosTickets />
        </figure>
        <div>
          <h2>{l.cosas.length ? `Nada ${cuando}` : "Anótalo una vez y velo en los dos lados"}</h2>
          <p>{l.cosas.length ? "Elige otro mes o todo el año." : "Al anotar un gasto de un viaje, de tu casa, de tu salud o de tu mascota, enciende «También en Finanzas». Aquí se junta lo que te cuesta cada cosa."}</p>
          {!l.cosas.length && (
            <Link className="boton pri" href={`/a/${area.area}/movimientos`}>
              Decir de qué son mis gastos
            </Link>
          )}
        </div>
      </section>
    );
  const primera = cosas[0]!;
  const enPesos = cosas.filter((c) => c.moneda === primera.moneda);
  const total = enPesos.reduce((s, c) => s + valor(c), 0);
  return (
    <>
      <section className="hoja cx-costos" aria-label="Lo que más te cuesta">
        <div className="cx-dicho">
          <p>{enPesos.length === 1 ? `Lo que te ha costado ${cuando}` : `Lo que más te ha costado ${cuando}`}</p>
          <h2>
            <Link href={rutaDe(primera)}>{nombreDe(primera)}</Link>
          </h2>
          <p className="cx-cifra">
            <Importe v={valor(primera)} moneda={primera.moneda} />
          </p>
          {enPesos.length > 1 && (
            <p>
              {mes === null && `${primera.gastos === 1 ? "Es un gasto" : `Son ${primera.gastos} gastos`}. `}Las {enPesos.length} cosas juntas suman <Importe v={total} moneda={primera.moneda} />.
            </p>
          )}
          {!oculto && <small>{mes === null ? "Cada tramo del ticket es un mes en que gastaste." : "El largo del ticket es lo que costó."}</small>}
        </div>
        <Tickets cosas={enPesos.slice(0, A_LA_VISTA)} valor={valor} />
      </section>
      {cosas.length > 1 && <section className="hoja cx-lista">
        <h2>Lo demás</h2>
        <ul>
          {cosas.slice(1).map((c) => (
            <li key={clave(c)}>
              <span>
                <Link href={rutaDe(c)}>{nombreDe(c)}</Link>
                <small>{[c.cosa ? c.area_nombre : null, mes === null ? `${c.gastos} ${c.gastos === 1 ? "gasto" : "gastos"}` : null, valor(c) < 0 ? "te devolvieron más de lo que gastaste" : null].filter(Boolean).join(" · ")}</small>
              </span>
              <b>
                <Importe v={valor(c)} moneda={c.moneda} />
              </b>
            </li>
          ))}
        </ul>
      </section>}
    </>
  );
}

interface Lado { concepto: string; monto: string; moneda: string; fecha: string }
/** Los que alguien corrigió de un solo lado: se abre el movimiento y ahí se elige cuál vale. */
function Separados({ area, lista }: { area: Area; lista: Separado[] }) {
  const coleccion = area.colecciones.find((c) => c.clave === "movimientos")?.coleccion;
  return (
    <section className="hoja cx-lista">
      <h2>{lista.length === 1 ? "Un gasto ya no dice lo mismo en los dos lados" : `${lista.length} gastos ya no dicen lo mismo en los dos lados`}</h2>
      <ul>
        {lista.map((s) => (
          <li key={s.conexion}>
            <span>
              <Link href={`/a/${area.area}?registro=${s.movimiento}&coleccion=${coleccion}`}>{s.en_finanzas.concepto}</Link>
              <small>
                En {s.area_nombre}, <Mascara texto={montoTexto(s.en_area.monto, s.en_area.moneda)} />. Ábrelo para elegir cuál vale.
              </small>
            </span>
            <b>
              <Mascara texto={montoTexto(s.en_finanzas.monto, s.en_finanzas.moneda)} />
            </b>
          </li>
        ))}
      </ul>
    </section>
  );
}

interface Par { registro: string; movimiento: string; seguro: boolean; area_nombre: string; modulo: string; en_area: Lado; en_finanzas: Lado }

/** «Encontré 6 gastos que parecen los mismos»: se ven los pares, se quitan los que no, y solo entonces se conectan. */
function Parecidos({ area, alConectar }: { area: Area; alConectar: () => void }) {
  const lectura = useAccion<{ total: number; pares: Par[] }>("finanzas.gastos_parecidos", { area: area.area });
  const avisar = useAviso();
  const [fuera, setFuera] = useState<string[]>([]);
  const [ocupado, setOcupado] = useState(false);
  const pares = lectura.datos?.pares ?? [];
  if (!pares.length) return null;
  const elegidos = pares.filter((p) => !fuera.includes(p.registro));
  const uno = pares.length === 1;
  async function conectar() {
    setOcupado(true);
    try {
      const r = await accion<{ conectados: number; conexiones: string[] }>("finanzas.conectar_gastos", { area: area.area, pares: elegidos.map((p) => ({ registro: p.registro, movimiento: p.movimiento })), motivo: "son el mismo gasto, desde la web" });
      const volver = () => (lectura.recargar(), alConectar());
      volver();
      avisar(r.conectados === 1 ? "Un gasto conectado" : `${r.conectados} gastos conectados`, async () => {
        await accion("finanzas.soltar_conexion", { conexiones: r.conexiones, motivo: "deshecho desde la web" }).catch((e: Error) => avisar(e.message));
        volver();
      });
    } catch (e) {
      avisar(e instanceof Error ? e.message : "No se pudo. Inténtalo otra vez.");
    } finally {
      setOcupado(false);
    }
  }
  return (
    <section className="hoja cx-parecidos">
      <div className="cx-cab">
        <div>
          <h2>{uno ? "Encontré un gasto que parece el mismo" : `Encontré ${lectura.datos!.total} gastos que parecen los mismos`}</h2>
          <p>Están en su área y en Finanzas, sin conectar. Quita los que no sean; no cambia ningún monto.</p>
        </div>
        <button type="button" className="boton pri" disabled={ocupado || !elegidos.length} onClick={() => void conectar()}>
          {elegidos.length === 1 ? "Conectar 1" : `Conectar ${elegidos.length}`}
        </button>
      </div>
      <ul>
        {pares.map((p) => (
          <li key={p.registro} data-area={p.modulo}>
            <label className="cx-casilla">
              <input type="checkbox" checked={!fuera.includes(p.registro)} onChange={(e) => setFuera(e.target.checked ? fuera.filter((x) => x !== p.registro) : [...fuera, p.registro])} />
              <span>
                {p.en_area.concepto}
                <small>{`${p.area_nombre} · ${diaMes(p.en_area.fecha)}`}</small>
              </span>
            </label>
            <span>
              {p.en_finanzas.concepto}
              <small>{`Finanzas · ${diaMes(p.en_finanzas.fecha)}`}</small>
            </span>
            <b>
              <Mascara texto={montoTexto(p.en_finanzas.monto, p.en_finanzas.moneda)} />
              {p.en_area.monto !== p.en_finanzas.monto && (
                <small>
                  <Mascara texto={montoTexto(p.en_area.monto, p.en_area.moneda)} /> en {p.area_nombre}
                </small>
              )}
            </b>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Conexiones(): ReactNode {
  const { areas } = useAreas();
  const suyas = areas.filter((a) => CON_GASTOS.includes(a.modulo) && a.nivel !== "leer");
  if (!suyas.length) return null;
  return (
    <section className="hoja cx-areas">
      <h2>Los gastos de cada área</h2>
      <p>«Anotar solo» los lleva a Finanzas sin preguntar, menos los de $5,000 o más.</p>
      <ul>
        {suyas.map((a) => (
          <Preferencia key={a.area} area={a} />
        ))}
      </ul>
    </section>
  );
}

function Preferencia({ area }: { area: Area }) {
  const lectura = useAccion<DestinoLeido>("finanzas.destino_de_gasto", { area: area.area });
  const avisar = useAviso();
  const d = lectura.datos;
  async function poner(cambio: { modo?: Modo; cuenta?: string }) {
    if (!d) return;
    try {
      await accion("finanzas.preferir_conexion", { area: area.area, modo: cambio.modo ?? d.modo, en: d.en, cuenta: cambio.cuenta ?? d.cuenta, motivo: "desde la web" });
      lectura.recargar();
    } catch (e) {
      avisar(e instanceof Error ? e.message : "No se pudo. Inténtalo otra vez.");
    }
  }
  return (
    <li>
      <span>{area.nombre}</span>
      <Selector etiqueta="Sus gastos" value={d?.modo ?? "preguntar"} disabled={!d?.cuentas.length} onChange={(e) => void poner({ modo: e.target.value as Modo })}>
        {MODOS.map(([m, t]) => (
          <option key={m} value={m}>
            {t}
          </option>
        ))}
      </Selector>
      <Selector etiqueta="Cuenta habitual" value={d?.cuenta ?? ""} disabled={!d?.cuentas.length || d.modo === "no"} onChange={(e) => void poner({ cuenta: e.target.value })}>
        {!d?.cuentas.length && <option value="">Sin cuentas</option>}
        {d?.cuentas.map((c) => (
          <option key={c.cuenta} value={c.cuenta}>
            {c.nombre}
          </option>
        ))}
      </Selector>
    </li>
  );
}

/** En la portada de Finanzas: los tickets de este año y la entrada a la página. Sin nada conectado no ocupa lugar. */
export function CostosEnPortada({ areaId }: { areaId: string }) {
  const lectura = useAccion<Costos>("finanzas.lo_que_te_cuesta", { area: areaId });
  const cosas = (lectura.datos?.cosas ?? []).filter((c) => c.moneda === "MXN" && num(c.total) > 0);
  if (!cosas.length) return null;
  const primera = cosas[0]!;
  return (
    <section className="hoja cx-costos cx-portada" data-area="finanzas" aria-label="Lo que te cuesta cada cosa">
      <div className="cx-dicho">
        <p>Lo que más te ha costado este año</p>
        <h2>{nombreDe(primera)}</h2>
        <p className="cx-cifra">
          <Importe v={num(primera.total)} moneda="MXN" />
        </p>
        <Link className="boton" href={`/a/${areaId}/finanzas/costos`}>
          Ver cada cosa
        </Link>
      </div>
      <Tickets cosas={cosas.slice(0, A_LA_VISTA)} valor={(c) => num(c.total)} />
    </section>
  );
}
