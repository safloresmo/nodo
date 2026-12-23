import { type CSSProperties, type FormEvent, type ReactNode, useEffect, useState, useSyncExternalStore } from "react";
import { Link, useLocation } from "wouter";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { masDias } from "../lib/formato.ts";
import { Mascara } from "../lib/Mascara.tsx";
import { PALABRA, estaOculto, taparAviso, taparImportes } from "../lib/oculto.ts";
import { useOculto } from "../lib/useOculto.ts";
import { acentoDe } from "../marco/areas.tsx";
import { Atras } from "../ui/Atras.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Cargable } from "../ui/Estados.tsx";
import { cuando } from "./Hoy.tsx";
import { ocultoEnInicio, oirOcultoEnInicio, ponerOcultoEnInicio } from "./tu-dia-estado.ts";
import "./tu-dia.css";

const MAX = 5;
const PALABRAS = ["Cero", "Una", "Dos", "Tres", "Cuatro", "Cinco"];

interface Accion {
  nombre: string;
  entrada: Record<string, unknown>;
  deshacer: { nombre: string; entrada: Record<string, unknown>; lote: boolean };
}
type Destino = "manana" | "otro_dia" | "ya_no";
interface Cosa {
  id: string;
  texto: string;
  area?: string;
  area_nombre?: string;
  modulo?: string;
  clave?: string;
  ir?: string;
  hecho: boolean;
  hecho_at?: string;
  destino?: Destino;
  pasa_a?: string;
  viene_de?: string;
  monto?: string;
  detalle?: string;
  accion?: Accion;
}
interface Candidata {
  clave: string;
  area: string;
  area_nombre: string;
  modulo: string;
  texto: string;
  detalle?: string;
  monto?: string;
  ir: string;
  fecha: string;
  urgencia: "ahora" | "hoy" | "pronto" | "info";
  accion?: Accion;
}
interface Fijo {
  hora: string;
  texto: string;
  area: string;
  ir: string;
  turno: boolean;
}
interface Plan {
  version: number;
  planeado: string | null;
  cerrado: string | null;
  linea: string | null;
  cosas: Cosa[];
}
interface Lectura {
  fecha: string;
  hora: string;
  plan: Plan | null;
  candidatas: Candidata[];
  fijos: Fijo[];
  omitidos: number;
  manana: { fecha: string; fijos: Fijo[]; cosas: { texto: string; area_nombre?: string }[] };
  hechos?: { otras: number; grupos: { coleccion: string; area: string; n: number }[] };
  anteriores: { dia: string; linea: string | null; hechas: number; total: number; cerrado: boolean }[];
}

const NO_HAY_SENAL = "Hace falta señal para guardar tu día. Se queda como estaba.";
const diaSemana = (iso: string) => new Intl.DateTimeFormat("es-MX", { weekday: "long", day: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`));
const diaCorto = (iso: string) => new Intl.DateTimeFormat("es-MX", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`)).replace(/\./g, "");
const cosas = (n: number) => (n === 1 ? "1 cosa" : `${n} cosas`);

/** El mensaje de un fallo al guardar: sin señal lo dice claro; un conflicto pide volver a leer. */
function falloDe(e: unknown): string {
  if (e instanceof ErrorDeAccion) {
    if (e.codigo === "no_disponible") return NO_HAY_SENAL;
    if (e.codigo === "conflicto") return "Tu día cambió en otro dispositivo. Ya se actualizó: revisa y vuelve a intentar.";
  }
  return (e as Error).message;
}

function useOcultoEnInicio(): boolean {
  return useSyncExternalStore(oirOcultoEnInicio, ocultoEnInicio, () => false);
}

function Pagina({ children }: { children: ReactNode }) {
  return (
    <div className="pagina tu-dia-pagina">
      <Atras a="/" nombre="Inicio" />
      {children}
    </div>
  );
}

export function TuDia({ cierre }: { cierre: boolean }) {
  const lectura = useAccion<Lectura>("nucleo.leer_dia", cierre ? { cierre: true } : {});
  useOculto();
  return (
    <Pagina>
      <div className="cab-pagina">
        <h1 className="titulo-pagina">{cierre ? "Cierra tu día" : "Planea tu día"}</h1>
      </div>
      <Cargable lectura={lectura} que="tu día">
        {(datos) => (cierre ? <Cierre datos={datos} recargar={lectura.recargar} /> : <Planea datos={datos} recargar={lectura.recargar} />)}
      </Cargable>
    </Pagina>
  );
}

// ---------------------------------------------------------------- planear

interface Entrada {
  /** La clave del pendiente, o el id de la cosa que ya está en el plan. */
  k: string;
  clave?: string;
  id?: string;
  texto: string;
  area_nombre?: string;
  modulo?: string;
  ir?: string;
  fecha?: string;
  urgencia?: string;
  detalle?: string;
  monto?: string;
  nueva?: boolean;
}

const deCandidata = (c: Candidata): Entrada => ({ k: c.clave, clave: c.clave, texto: c.texto, area_nombre: c.area_nombre, modulo: c.modulo, ir: c.ir, fecha: c.fecha, urgencia: c.urgencia, ...(c.detalle ? { detalle: c.detalle } : {}), ...(c.monto ? { monto: c.monto } : {}) });
const deCosa = (c: Cosa): Entrada => ({ k: c.clave ?? c.id, ...(c.clave ? { clave: c.clave } : {}), id: c.id, texto: c.texto, ...(c.area_nombre ? { area_nombre: c.area_nombre } : {}), ...(c.modulo ? { modulo: c.modulo } : {}), ...(c.ir ? { ir: c.ir } : {}), ...(c.detalle ? { detalle: c.detalle } : {}), ...(c.monto ? { monto: c.monto } : {}) });

function titulo(n: number, turno: Fijo | undefined, hora: string): string {
  if (n === 0) return "Elige unas pocas cosas para hoy";
  const que = n === 1 ? "Una cosa" : `${PALABRAS[n]} cosas`;
  return turno && turno.hora > hora ? `${que} antes de tu turno de las ${turno.hora}` : `${que} para hoy`;
}

function Planea({ datos, recargar }: { datos: Lectura; recargar: () => void }) {
  const [, ir] = useLocation();
  const avisar = useAviso();
  const { plan } = datos;
  const [orden, setOrden] = useState<Entrada[] | null>(null);
  const [escribiendo, setEscribiendo] = useState(false);
  const [texto, setTexto] = useState("");
  const [ocupado, setOcupado] = useState<string | null>(null);
  const oculto = useOcultoEnInicio();
  const guardado = (plan?.cosas ?? []).filter((c) => !c.destino);
  // la selección es lo que se ve; se siembra del plan guardado y se vuelve a sembrar cuando el servidor trae otra versión
  const sembrada = guardado.map(deCosa);
  const seleccion = orden ?? sembrada;
  useEffect(() => setOrden(null), [plan?.version, datos.fecha]);

  if (plan?.cerrado) {
    return (
      <div className="doce">
        <section className="hoja foco tu-dia" style={{ "--n": 12 } as CSSProperties}>
          <p className="dicho">Tu día ya está cerrado</p>
          <ul className="renglones">
            {plan.cosas.map((c) => (
              <li key={c.id}>
                <span className="cuando" aria-hidden="true">{c.hecho ? "✓" : "–"}</span>
                <span className="crece">
                  <b>{taparAviso(c.texto, c.clave)}</b>
                  <small>{c.hecho ? "Hecha" : c.destino === "ya_no" ? "Ya no" : c.pasa_a ? `Pasó al ${diaSemana(c.pasa_a)}` : "Quedó pendiente"}</small>
                </span>
              </li>
            ))}
          </ul>
          <Link href="/tu-dia/cierre" className="boton pri">Ver el cierre</Link>
        </section>
      </div>
    );
  }

  const elegida = (k: string) => seleccion.some((e) => e.k === k);
  const lleno = seleccion.length >= MAX;
  const poner = (f: (a: Entrada[]) => Entrada[]) => setOrden(f(seleccion));
  const alternar = (e: Entrada) => poner((a) => (a.some((x) => x.k === e.k) ? a.filter((x) => x.k !== e.k) : a.length >= MAX ? a : [...a, e]));

  const candidatas = datos.candidatas.map(deCandidata);
  const deLaLista = new Set(candidatas.map((c) => c.k));
  // lo que ya está en el plan y no es una candidata de hoy (escrito a mano, o de otro día que ya no aparece) y lo que se escribe ahora
  const aparte = [...sembrada, ...seleccion.filter((e) => e.nueva)].filter((e, i, todo) => !deLaLista.has(e.k) && todo.findIndex((x) => x.k === e.k) === i);
  // lo ya elegido que sigue siendo de un área se queda con ella; lo escrito a mano va en «Algo más»
  const porArea = new Map<string, Entrada[]>();
  for (const e of [...candidatas, ...aparte.filter((x) => x.area_nombre)]) porArea.set(e.area_nombre ?? "", [...(porArea.get(e.area_nombre ?? "") ?? []), e]);
  const grupos = [...porArea];
  const sueltas = aparte.filter((x) => !x.area_nombre);
  const turno = datos.fijos.find((f) => f.turno);

  function escribir(ev: FormEvent) {
    ev.preventDefault();
    const t = texto.trim();
    if (!t || lleno) return;
    poner((a) => [...a, { k: `nueva-${a.length}-${t}`, texto: t, nueva: true }]);
    setTexto("");
    setEscribiendo(false);
  }

  async function guardar() {
    setOcupado("guardar");
    try {
      await accion("nucleo.planear_dia", { cosas: seleccion.map((e) => (e.clave ? { clave: e.clave } : e.id ? { id: e.id } : { texto: e.texto })), version: plan?.version ?? 0 });
      avisar(plan?.planeado ? "Tu plan quedó guardado" : "Tu día quedó planeado");
      if (plan?.planeado) recargar();
      else ir("/");
    } catch (e) {
      avisar(falloDe(e));
      if (e instanceof ErrorDeAccion && e.codigo !== "no_disponible") recargar();
    } finally {
      setOcupado(null);
    }
  }

  async function hacer(c: Cosa) {
    if (!plan) return;
    setOcupado(c.id);
    try {
      let version = plan.version;
      const resultado = c.accion ? await accion<{ lote?: string }>(c.accion.nombre, c.accion.entrada) : undefined;
      // se anota aquí la hora; si falla, lo hecho en el área ya cuenta por el libro
      let anotado = false;
      try {
        version = (await accion<{ version: number }>("nucleo.marcar_cosa_del_dia", { cosa: c.id, hecho: true, version })).version;
        anotado = true;
      } catch {
        /* nada */
      }
      recargar();
      avisar(`Hecha: ${taparAviso(c.texto, c.clave)}`, async () => {
        try {
          if (c.accion) await accion(c.accion.deshacer.nombre, { ...c.accion.deshacer.entrada, ...(c.accion.deshacer.lote ? { lote: resultado?.lote } : {}) });
          if (anotado) await accion("nucleo.marcar_cosa_del_dia", { cosa: c.id, hecho: false, version });
          avisar("Deshecho");
        } catch (e) {
          avisar(falloDe(e));
        }
        recargar();
      });
    } catch (e) {
      avisar(falloDe(e));
      recargar();
    } finally {
      setOcupado(null);
    }
  }

  async function desmarcar(c: Cosa) {
    if (!plan) return;
    setOcupado(c.id);
    try {
      await accion("nucleo.marcar_cosa_del_dia", { cosa: c.id, hecho: false, version: plan.version });
    } catch (e) {
      avisar(falloDe(e));
    } finally {
      recargar();
      setOcupado(null);
    }
  }

  const delPlan = (e: Entrada) => guardado.find((c) => (e.id && c.id === e.id) || (e.clave && c.clave === e.clave));
  const hechas = guardado.filter((c) => c.hecho).length;

  return (
    <>
      <div className="doce">
        <section className="hoja" style={{ "--n": 7 } as CSSProperties}>
          <h2>
            Elige unas pocas <span aria-live="polite">{seleccion.length} de {MAX} como máximo</span>
          </h2>
          <div className="dos-grupos">
            {grupos.map(([area, items]) => (
              <section className="grupo-dia" key={area} data-area={acentoDe(items[0]?.modulo)} aria-label={area}>
                <h3>{area}</h3>
                {items.map((e) => (
                  <Elegible key={e.k} e={e} elegida={elegida(e.k)} bloqueada={lleno && !elegida(e.k)} fecha={datos.fecha} alternar={() => alternar(e)} />
                ))}
              </section>
            ))}
            <section className="grupo-dia" data-area="inicio" aria-label="Algo más">
              <h3>Algo más</h3>
              {sueltas.map((e) => (
                <Elegible key={e.k} e={e} elegida={elegida(e.k)} bloqueada={lleno && !elegida(e.k)} fecha={datos.fecha} alternar={() => alternar(e)} />
              ))}
              {escribiendo ? (
                <form className="escribir" onSubmit={escribir}>
                  <input aria-label="Qué quieres hacer hoy" maxLength={200} value={texto} onChange={(ev) => setTexto(ev.target.value)} autoFocus />
                  <button type="submit" className="boton pri" disabled={!texto.trim() || lleno}>Añadir</button>
                </form>
              ) : (
                <button type="button" className="boton otra" data-area="finanzas" disabled={lleno} onClick={() => setEscribiendo(true)}>
                  Escribir otra cosa
                </button>
              )}
            </section>
          </div>
          {candidatas.length === 0 && aparte.length === 0 && <p className="chica">Hoy tus áreas no tienen nada pendiente. Puedes escribir lo que quieras hacer.</p>}
          {datos.omitidos > 0 && <p className="chica">Y {cosas(datos.omitidos)} más en tus áreas que aquí no caben.</p>}
        </section>

        <section className="hoja foco tu-dia" style={{ "--n": 5 } as CSSProperties} aria-label="Tu plan de hoy">
          <p className="dicho">{titulo(seleccion.length, turno, datos.hora)}</p>
          <ul className="renglones">
            {seleccion.map((e, i) => {
              const c = delPlan(e);
              return (
                <li key={e.k} className={c?.hecho ? "hecha" : undefined} data-area={acentoDe(e.modulo)}>
                  <span className="cuando">{i + 1}</span>
                  <span className="crece">
                    <b>{taparAviso(e.texto, e.clave)}</b>
                    <small>{e.area_nombre ?? "Escrita por ti"}</small>
                  </span>
                  {c && plan?.planeado && <AccionDeCosa c={c} ocupado={ocupado !== null} hacer={() => void hacer(c)} desmarcar={() => void desmarcar(c)} />}
                </li>
              );
            })}
            {datos.fijos.map((f) => (
              <li key={`${f.hora}-${f.texto}`}>
                <span className="cuando">{f.hora}</span>
                <span className="crece">
                  <b>{taparImportes(f.texto)}</b>
                  <small>{f.area}</small>
                </span>
              </li>
            ))}
          </ul>
          {plan?.planeado && guardado.length > 0 && <p className="chica">{hechas} de {guardado.length} hechas.</p>}
          <button type="button" className="boton pri empezar" disabled={ocupado !== null || (seleccion.length === 0 && !plan)} onClick={() => void guardar()}>
            {plan?.planeado ? "Guardar el plan" : "Empezar el día"}
          </button>
        </section>

        {datos.anteriores.length > 0 && (
          <section className="hoja anteriores" style={{ "--n": 12 } as CSSProperties}>
            <h2>Días anteriores</h2>
            <ul className="renglones">
              {datos.anteriores.map((a) => (
                <li key={a.dia}>
                  <span className="cuando">{diaCorto(a.dia)}</span>
                  <span className="crece">
                    <b>{a.total > 0 ? `${a.hechas} de ${a.total}` : "Sin plan"}</b>
                    {a.linea && <small>{a.linea}</small>}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
      {oculto && (
        <p className="chica">
          <button type="button" className="boton texto" onClick={() => ponerOcultoEnInicio(false)}>Mostrar «Tu día» en el Inicio</button>
        </p>
      )}
      <div className="barra-plan" role="region" aria-label="Tu plan">
        <span aria-live="polite">{seleccion.length === 1 ? "1 elegida" : `${seleccion.length} elegidas`}</span>
        <button type="button" className="boton pri" disabled={ocupado !== null || (seleccion.length === 0 && !plan)} onClick={() => void guardar()}>
          {plan?.planeado ? "Guardar el plan" : "Empezar el día"}
        </button>
      </div>
    </>
  );
}

function Elegible({ e, elegida, bloqueada, fecha, alternar }: { e: Entrada; elegida: boolean; bloqueada: boolean; fecha: string; alternar: () => void }) {
  const atraso = e.fecha && e.urgencia ? cuando(e.fecha, fecha, e.urgencia as "ahora" | "hoy" | "pronto" | "info") : null;
  const sub = [e.detalle ? taparImportes(e.detalle) : null].filter(Boolean).join(", ");
  return (
    <button type="button" className="cosa" aria-pressed={elegida} disabled={bloqueada} onClick={alternar}>
      <span>
        {taparAviso(e.texto, e.clave)}
        <small>
          {atraso && <b className={e.urgencia === "ahora" ? "rojo" : undefined}>{atraso}</b>}
          {atraso && (sub || e.monto) ? ", " : ""}
          {sub}
          {sub && e.monto ? ", " : ""}
          {e.monto && <Mascara texto={estaOculto() ? PALABRA : e.monto} />}
          {!atraso && !sub && !e.monto && (e.fecha ? "Para hoy" : e.nueva ? "Escrita por ti" : "")}
        </small>
      </span>
      <i className="sal-tilde" aria-hidden="true" />
    </button>
  );
}

/** Lo que se puede hacer con una cosa del plan: hacerla con la acción de su área, marcarla si es de la persona, o abrir su pantalla. */
function AccionDeCosa({ c, ocupado, hacer, desmarcar }: { c: Cosa; ocupado: boolean; hacer: () => void; desmarcar: () => void }) {
  if (c.hecho) {
    return c.hecho_at && !c.clave ? (
      <button type="button" className="boton hecha-boton" disabled={ocupado} onClick={desmarcar} aria-label={`Hecha: ${c.texto}. Quitar la marca`}>
        Hecha ✓
      </button>
    ) : (
      <span className="hecha-texto">Hecha ✓</span>
    );
  }
  if (c.accion || !c.clave) {
    return (
      <button type="button" className="boton" disabled={ocupado} onClick={hacer} aria-label={`Marcar como hecha: ${c.texto}`}>
        Hecha
      </button>
    );
  }
  return c.ir ? (
    <Link href={c.ir} className="boton" aria-label={`Abrir ${c.texto}`}>
      Abrir
    </Link>
  ) : null;
}

// ---------------------------------------------------------------- cerrar

function Cierre({ datos, recargar }: { datos: Lectura; recargar: () => void }) {
  const [, ir] = useLocation();
  const avisar = useAviso();
  const { plan, hechos } = datos;
  const cerrado = Boolean(plan?.cerrado);
  const [decisiones, setDecisiones] = useState<Record<string, { destino: Destino; dia: string }>>({});
  const [linea, setLinea] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const todas = plan?.cosas ?? [];
  const hechasPlan = todas.filter((c) => c.hecho);
  const pendientes = todas.filter((c) => !c.hecho && (cerrado || c.destino !== "ya_no"));
  const cuentan = todas.filter((c) => c.destino !== "ya_no");
  const otras = hechos?.otras ?? 0;
  const manana = datos.manana.fecha;
  const decision = (c: Cosa) => decisiones[c.id] ?? { destino: (c.destino ?? "manana") as Destino, dia: c.pasa_a && c.destino === "otro_dia" ? c.pasa_a : masDias(datos.fecha, 2) };
  const textoLinea = linea ?? plan?.linea ?? "";

  const resumen =
    cuentan.length > 0
      ? `Hiciste ${hechasPlan.length} de ${cuentan.length}${otras === 1 ? ", y otra cosa que no estaba en el plan" : otras > 1 ? `, y otras ${otras} cosas que no estaban en el plan` : ""}`
      : otras > 0
        ? `Hoy anotaste ${cosas(otras)}`
        : "Hoy no quedó nada anotado";

  const pasanAManana = pendientes.filter((c) => decision(c).destino === "manana");

  async function cerrar() {
    setOcupado(true);
    try {
      await accion("nucleo.cerrar_dia", {
        version: plan?.version ?? 0,
        linea: textoLinea.trim() || null,
        decisiones: pendientes.map((c) => ({ cosa: c.id, destino: decision(c).destino, ...(decision(c).destino === "otro_dia" ? { dia: decision(c).dia } : {}) })),
      });
      avisar("Tu día quedó cerrado");
      ir("/");
    } catch (e) {
      avisar(falloDe(e));
      if (e instanceof ErrorDeAccion && e.codigo !== "no_disponible" && e.codigo !== "limite") recargar();
    } finally {
      setOcupado(false);
    }
  }

  return (
    <div className="doce cierre">
      <div className="cierre-columna">
        <section className="hoja cierre-hechos" aria-labelledby="resumen-dia">
          <h2 id="resumen-dia" className="resumen-dia">{resumen}</h2>
          {(hechasPlan.length > 0 || (hechos?.grupos.length ?? 0) > 0) && (
            <ul className="hechos">
              {hechasPlan.map((c) => (
                <li key={c.id} className="hecho" data-area={acentoDe(c.modulo)}>
                  <Palomita />
                  <span className="crece">
                    <b>{taparAviso(c.texto, c.clave)}</b>
                    <small><b>De tu plan</b>{c.area_nombre ? `, ${c.area_nombre}` : ""}</small>
                  </span>
                </li>
              ))}
              {(hechos?.grupos ?? []).map((g) => (
                <li key={`${g.area}-${g.coleccion}`} className="hecho">
                  <Palomita />
                  <span className="crece">
                    <b>{taparImportes(g.coleccion)}</b>
                    <small>{g.area}, {g.n === 1 ? "1 cosa" : `${g.n} cosas`}</small>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="hoja cerrar-dia" aria-labelledby="manana-titulo">
          <h2 id="manana-titulo">
            Mañana <span>{diaSemana(manana)}</span>
          </h2>
          <ul className="renglones">
            {datos.manana.fijos.map((f) => (
              <li key={`${f.hora}-${f.texto}`}>
                <span className="crece">
                  <b>{taparImportes(f.texto)}</b>
                  <small>{f.area}</small>
                </span>
                <span className="der">{f.hora}</span>
              </li>
            ))}
            {(cerrado ? datos.manana.cosas : [...datos.manana.cosas, ...pasanAManana.map((c) => ({ texto: c.texto, area_nombre: "Pasa de hoy" }))]).map((c, i) => (
              <li key={`${c.texto}-${i}`}>
                <span className="crece">
                  <b>{taparImportes(c.texto)}</b>
                  <small>{c.area_nombre ?? "Tu plan"}</small>
                </span>
              </li>
            ))}
            {datos.manana.fijos.length === 0 && datos.manana.cosas.length === 0 && pasanAManana.length === 0 && (
              <li>
                <span className="crece"><small>Nada anotado para mañana.</small></span>
              </li>
            )}
          </ul>
          {cerrado ? (
            <p className="chica al-fondo">Cerraste tu día a las {new Intl.DateTimeFormat("es-MX", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(plan!.cerrado!))}.</p>
          ) : (
            <button type="button" className="boton pri al-fondo" data-area="finanzas" disabled={ocupado} onClick={() => void cerrar()}>
              Cerrar el día
            </button>
          )}
        </section>
      </div>
      <div className="cierre-columna">
        {(pendientes.length > 0 || cuentan.length > 0) && (
        <section className="hoja" aria-labelledby="quedo-titulo">
          <h2 id="quedo-titulo">Lo que quedó</h2>
          {pendientes.length === 0 ? (
            <div className="quedo-vacio">
              <svg viewBox="0 0 120 92" aria-hidden="true" focusable="false">
                {Array.from({ length: Math.min(cuentan.length, 4) }, (_, i) => (
                  <g key={i}>
                    <rect x="8" y={4 + i * 22} width="104" height="18" rx="9" className="fila" />
                    <circle cx="19" cy={13 + i * 22} r="7" className="hecha" />
                    <path d={`M15.5 ${13 + i * 22} l2.5 2.5 l5 -5`} className="visto" />
                  </g>
                ))}
              </svg>
              <p className="chica">Todo lo de tu plan quedó hecho.</p>
            </div>
          ) : (
            <ul className="renglones">
              {pendientes.map((c) => {
                const d = decision(c);
                return (
                  <li key={c.id} className="pendiente">
                    <span className="crece">
                      <b>{taparAviso(c.texto, c.clave)}</b>
                      <small>{c.area_nombre ?? "Escrita por ti"}</small>
                    </span>
                    <span className="segmentos" role="group" aria-label={`Qué hacer con: ${c.texto}`}>
                      {(["manana", "otro_dia", "ya_no"] as const).map((dest) => (
                        <button key={dest} type="button" aria-pressed={d.destino === dest} disabled={cerrado} onClick={() => setDecisiones({ ...decisiones, [c.id]: { ...d, destino: dest } })}>
                          {dest === "manana" ? "Mañana" : dest === "otro_dia" ? "Otro día" : "Ya no"}
                        </button>
                      ))}
                    </span>
                    {d.destino === "otro_dia" && (
                      <label className="otro-dia">
                        Qué día
                        <input type="date" min={masDias(datos.fecha, 1)} max={masDias(datos.fecha, 365)} value={d.dia} disabled={cerrado} onChange={(e) => e.target.value && setDecisiones({ ...decisiones, [c.id]: { ...d, dia: e.target.value } })} />
                      </label>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
        )}
        <section className="hoja nota" aria-labelledby="linea-titulo">
          <h2 id="linea-titulo">Una línea de hoy</h2>
          {pendientes.length === 0 && cuentan.length === 0 && <p className="chica">No planeaste cosas para hoy, así que no quedó nada pendiente.</p>}
          <textarea aria-label="Una línea de hoy" placeholder="Escribe una línea, si quieres" maxLength={280} readOnly={cerrado} value={textoLinea} onChange={(e) => setLinea(e.target.value)} />
          <p className="chica">{cerrado ? "Se guardó con tu plan de hoy." : "Se guarda con tu plan de hoy. Es opcional."}</p>
        </section>
      </div>
    </div>
  );
}

function Palomita() {
  return (
    <svg className="palomita" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 12.5L9.5 18L20 6.5" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
