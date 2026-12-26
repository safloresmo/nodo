import { CabLosa } from "../ui/objetos/CabLosa.tsx";
import { type CSSProperties, type ReactNode, useState } from "react";
import { Link, Redirect, useLocation } from "wouter";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { montoTexto } from "../lib/formato.ts";
import { Mascara } from "../lib/Mascara.tsx";
import { useOculto } from "../lib/useOculto.ts";
import { useAreas } from "../marco/areas.tsx";
import { Atras } from "../ui/Atras.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Confirmar } from "../ui/Dialogo.tsx";
import { Cargable } from "../ui/Estados.tsx";
import { Circulo, DibujoDeRegalo, FotoDeIdea, textoOculto } from "./Dibujo.tsx";
import { EditorDeIdea, EditorDePersona, HojaDeCompra, HojaDePrecio, HojaDePresupuesto, ORDINALES_DE_AVISO } from "./Editores.tsx";
import { PestanasDeDeseados } from "./Pestanas.tsx";
import { type IdeaLeida, type Lectura, type PersonaLeida, cuandoEs, diaLargo, diaMes, diaMesCorto, enCuanto, fraseDeFecha, nombreVisible, notaDeIdea, principal } from "./datos.ts";
import "./regalos.css";

const mensajeDe = (e: unknown) => (e instanceof ErrorDeAccion ? (e.codigo === "no_disponible" ? "Sin conexión: esto necesita señal." : e.message) : "No se pudo. Inténtalo otra vez.");
/** «$1,500» (sin centavos cuando son cero) y tapado con «ocultar datos». */
const din = (v: string) => <Mascara texto={montoTexto(v).replace(/\.00$/, "")} />;
const dinTexto = (v: string) => montoTexto(v).replace(/\.00$/, "");
const TONOS = ["caja-0", "caja-1", "caja-2", "caja-3", "caja-4", "caja-5"];

function useRegalos() {
  return useAccion<Lectura>("nucleo.leer_regalos", {});
}

/** El área de «Por comprar» de la página; si no es una, la página no existe. */
function useAreaDeDeseados(areaId: string) {
  const { areas } = useAreas();
  return areas.find((a) => a.area === areaId && a.modulo === "deseados") ?? null;
}

/** Un estado vacío como tarjeta: el dibujo al lado del texto y el botón principal a la vista. */
function TarjetaVacia({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <section className="hoja reg-vacio" aria-label={titulo}>
      <div className="vacio-dibujo" aria-hidden="true">
        <DibujoDeRegalo nombre="" tono="caja-0" />
      </div>
      <div className="vacio-texto">
        <h2>{titulo}</h2>
        {children}
      </div>
    </section>
  );
}

function SinArea() {
  return (
    <div className="estado">
      <p className="estado-titulo">Esta área no existe o no tienes acceso a ella.</p>
      <Link href="/" className="boton enlace-boton">
        Ir al inicio
      </Link>
    </div>
  );
}

/** «Navidad en 3 días» juntando lo que ya se compró para esa fecha: lo único que se comparte entre personas. */
function ocasionEnMarcha(personas: PersonaLeida[]) {
  const grupos = (["navidad", "madres"] as const)
    .map((tipo) => {
      const miembros = personas.flatMap((p) => p.fechas.filter((f) => f.tipo === tipo).map((f) => ({ p, f })));
      return miembros.length ? { tipo, miembros, dias: Math.min(...miembros.map((m) => m.f.dias)), fecha: miembros[0]!.f.proxima, texto: miembros[0]!.f.texto } : null;
    })
    .filter((g): g is NonNullable<typeof g> => g !== null && g.dias <= 60)
    .sort((a, b) => a.dias - b.dias)[0];
  if (!grupos) return null;
  const anio = Number(grupos.fecha.slice(0, 4));
  const filas = grupos.miembros.map(({ p }) => {
    const hecha = p.ideas.find((i) => i.estado !== "idea" && i.ocasion === grupos.tipo && i.ocasion_anio === anio);
    const abierta = p.ideas.find((i) => i.estado === "idea");
    return { p, hecha, abierta };
  });
  const total = filas.reduce((s, f) => s + (f.hecha?.pagado ? Number(f.hecha.pagado) : 0), 0);
  return { ...grupos, filas, listos: filas.filter((f) => f.hecha).length, total };
}

export function PaginaDeRegalos({ areaId }: { areaId: string }) {
  const area = useAreaDeDeseados(areaId);
  const lectura = useRegalos();
  const [editando, setEditando] = useState<"persona" | "idea" | null>(null);
  if (!area) return <div className="pagina regalos-pagina"><SinArea /></div>;
  return (
    <div className="pagina regalos-pagina" data-area="deseados">
      <div className="cab-pagina">
        <h1 className="titulo-pagina">{area.nombre}</h1>
        <div className="botones">
          <button type="button" className="boton" onClick={() => setEditando("persona")}>
            Añadir persona
          </button>
          <button type="button" className="boton pri" disabled={!lectura.datos?.personas.length} onClick={() => setEditando("idea")}>
            Guardar una idea
          </button>
        </div>
      </div>
      <PestanasDeDeseados areaId={areaId} actual="regalar" />
      <Cargable lectura={lectura} que="tus regalos">
        {(l) => (
          <>
            {l.personas.length === 0 ? <PortadaVacia alAnadir={() => setEditando("persona")} /> : <Portada l={l} areaId={areaId} alCambiar={lectura.recargar} />}
            {editando === "persona" && <EditorDePersona persona={null} hoy={l.hoy} alCerrar={() => setEditando(null)} alGuardar={() => (setEditando(null), lectura.recargar())} />}
            {editando === "idea" && <EditorDeIdea areaId={areaId} personas={l.personas} persona={null} idea={null} alCerrar={() => setEditando(null)} alGuardar={() => (setEditando(null), lectura.recargar())} />}
          </>
        )}
      </Cargable>
    </div>
  );
}

function PortadaVacia({ alAnadir }: { alAnadir: () => void }) {
  return (
    <TarjetaVacia titulo="Aún no tienes a nadie en tu lista">
      <p>Añade a quien le regalas, con su cumpleaños u otra fecha, y guarda ideas con su precio y su foto. Nodo te avisa a tiempo y cuenta cuánto llevas gastado en el año. Nadie más lo ve, ni quien comparte tu «Por comprar».</p>
      <button type="button" className="boton pri" onClick={alAnadir}>
        Añadir persona
      </button>
    </TarjetaVacia>
  );
}

function Portada({ l, areaId, alCambiar }: { l: Lectura; areaId: string; alCambiar: () => void }) {
  const oculto = useOculto();
  const avisar = useAviso();
  const ordenadas = [...l.personas].sort((a, b) => (principal(a)?.dias ?? 9999) - (principal(b)?.dias ?? 9999) || a.nombre.localeCompare(b.nombre, "es"));
  const siguiente = ordenadas.find((p) => principal(p));
  const fs = siguiente ? principal(siguiente) : null;
  const ocasion = ocasionEnMarcha(l.personas);
  const conPresupuesto = l.personas.filter((p) => p.presupuesto_hoy.presupuesto !== null);
  const sumar = (f: (p: PersonaLeida) => string | null) => conPresupuesto.reduce((s, p) => s + Number(f(p) ?? 0), 0).toFixed(2);

  async function avisarme(p: PersonaLeida) {
    try {
      await accion("nucleo.guardar_persona_de_regalos", { persona: p.id, version: p.version, avisar: true });
      avisar("Te avisará");
      alCambiar();
    } catch (e) {
      avisar(mensajeDe(e));
    }
  }

  return (
    <>
      <div className="doce">
        {siguiente && fs && (
          <section className="hoja losa" style={{ "--n": ocasion ? 7 : 12 } as CSSProperties} aria-labelledby="reg-sigue">
            <CabLosa id="reg-sigue" que="regalo" titulo="El que sigue" extra={enCuanto(fs.dias)} />
            <div className="sigue-regalo">
              <Circulo tono={siguiente.tono} id={siguiente.id} nombre={siguiente.nombre} foto={siguiente.foto} tamano="enorme" />
              <div>
                <p className="dicho">
                  {oculto ? textoOculto(true, "") : `${fraseDeFecha(siguiente.nombre, fs)} el ${diaMesLargo(fs.proxima)}`}
                </p>
                <p className="gris">{leyendaDeSiguiente(siguiente, l.anio)}</p>
                <div className="botones">
                  <Link href={`/a/${areaId}/regalar/${siguiente.id}`} className="boton pri enlace-boton">
                    {siguiente.ideas.some((i) => i.estado === "idea") ? "Ver sus ideas" : "Ver a la persona"}
                  </Link>
                  {!siguiente.avisar && fs.aviso_el === null ? (
                    <button type="button" className="boton" onClick={() => void avisarme(siguiente)}>
                      Avisarme antes
                    </button>
                  ) : fs.aviso_el ? (
                    <span className="te-aviso gris">Te aviso el {diaMesCorto(fs.aviso_el)}</span>
                  ) : null}
                </div>
              </div>
            </div>
            <TresIdeas p={siguiente} areaId={areaId} />
          </section>
        )}
        {ocasion && (
          <section className="hoja losa" style={{ "--n": 5 } as CSSProperties} aria-labelledby="reg-ocasion">
            <CabLosa id="reg-ocasion" que="bolsa" titulo={ocasion.texto} extra={enCuanto(ocasion.dias)} />
            <p className="cifra">
              {ocasion.listos} de {ocasion.filas.length} <small>listos{ocasion.total > 0 ? <>, {din(ocasion.total.toFixed(2))}</> : ""}</small>
            </p>
            <ul className="cosas">
              {ocasion.filas.map(({ p, hecha, abierta }) => (
                <li key={p.id}>
                  <Link href={`/a/${areaId}/regalar/${p.id}`} className="cosa" aria-pressed={Boolean(hecha)} aria-label={`${nombreVisible(oculto, p.nombre)}: ${hecha ? "listo" : "falta"}`}>
                    <Circulo tono={p.tono} id={p.id} nombre={p.nombre} foto={p.foto} />
                    <span>
                      {nombreVisible(oculto, p.nombre)}
                      <small>{hecha ? <>{textoOculto(oculto, hecha.nombre)}, {hecha.pagado ? din(hecha.pagado) : ""}</> : abierta ? <>Idea: {textoOculto(oculto, abierta.nombre)}{abierta.precio ? <>, {din(abierta.precio)}</> : ""}</> : "Sin ideas todavía"}</small>
                    </span>
                    <i className="sal-tilde" aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
      <LineaDelAnio personas={l.personas} hoy={l.hoy} areaId={areaId} />
      <h2 className="titulo-grupo">
        Tus personas {conPresupuesto.length > 0 && <span>{l.anio}: {din(sumar((p) => p.presupuesto_hoy.gastado))} de {din(sumar((p) => p.presupuesto_hoy.presupuesto))}</span>}
      </h2>
      <div className="personas">
        {ordenadas.map((p) => (
          <TarjetaDePersona key={p.id} p={p} areaId={areaId} />
        ))}
      </div>
    </>
  );
}

const diaMesLargo = diaLargo;

function leyendaDeSiguiente(p: PersonaLeida, anio: number): ReactNode {
  const n = p.ideas.filter((i) => i.estado === "idea").length;
  const ideas = n === 0 ? "Aún no tiene ideas guardadas." : `Tienes ${n} ${n === 1 ? "idea guardada" : "ideas guardadas"}.`;
  const c = p.presupuesto;
  const proxAnio = Number(principal(p)!.proxima.slice(0, 4));
  if (c.presupuesto === null) return <>{ideas} Sin presupuesto todavía.</>;
  if (proxAnio > anio && c.gastado === "0.00") return <>{ideas} Su presupuesto de {proxAnio} empieza completo: {din(c.presupuesto)}.</>;
  const h = p.presupuesto_hoy;
  return <>{ideas} Lleva {din(h.gastado)} de {din(h.presupuesto ?? c.presupuesto)} este año.</>;
}

function TresIdeas({ p, areaId }: { p: PersonaLeida; areaId: string }) {
  const oculto = useOculto();
  const ideas = p.ideas.filter((i) => i.estado === "idea").slice(0, 3);
  if (!ideas.length) return null;
  return (
    <div className="tres-ideas">
      {ideas.map((i) => (
        <Link key={i.id} href={`/a/${areaId}/regalar/${p.id}`}>
          <FotoDeIdea id={i.id} nombre={textoOculto(oculto, i.nombre)} foto={i.foto} tono={TONOS[p.tono]!} />
          <b>{textoOculto(oculto, i.nombre)}</b>
          <small>{i.precio ? din(i.precio) : "Sin precio"}</small>
        </Link>
      ))}
    </div>
  );
}

const MESES_CORTOS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

/** Los próximos doce meses en una línea. En el teléfono no se pinta: cada persona ya dice su fecha en su tarjeta. */
function LineaDelAnio({ personas, hoy, areaId }: { personas: PersonaLeida[]; hoy: string; areaId: string }) {
  const oculto = useOculto();
  const hitos: { clave: string; persona: PersonaLeida | null; texto: string; fecha: string; dias: number; fiesta: boolean; ir: string }[] = [];
  const vistos = new Set<string>();
  for (const p of personas)
    for (const f of p.fechas) {
      if (f.dias > 364) continue;
      const comun = f.tipo === "navidad" || f.tipo === "madres";
      const clave = comun ? `${f.tipo}:${f.proxima}` : `${p.id}:${f.id}`;
      if (vistos.has(clave)) continue;
      vistos.add(clave);
      hitos.push({ clave, persona: f.tipo === "cumple" ? p : null, texto: f.tipo === "cumple" ? p.nombre : comun || f.tipo === "otro" ? f.texto : fraseDeFecha(p.nombre, f), fecha: f.proxima, dias: f.dias, fiesta: f.tipo !== "cumple", ir: `/a/${areaId}/regalar/${p.id}` });
    }
  if (!hitos.length) return null;
  hitos.sort((a, b) => a.dias - b.dias);
  // lo que queda muy cerca de lo anterior baja a otra hilera; el ancho de cada rótulo cuenta (un carácter son unos 0.6 % de la línea)
  const ancho = (h: { texto: string }) => Math.max(7, h.texto.length * 0.62 + 2);
  const hileras: { izquierda: number; ancho: number }[] = [];
  const colocados = hitos.map((h) => {
    const izquierda = 4 + (h.dias / 365) * 92;
    const w = ancho(h);
    let hilera = hileras.findIndex((u) => izquierda - u.izquierda >= (u.ancho + w) / 2);
    if (hilera === -1) hilera = hileras.length < 3 ? hileras.length : hileras.indexOf([...hileras].sort((x, y) => x.izquierda - y.izquierda)[0]!);
    hileras[hilera] = { izquierda, ancho: w };
    return { ...h, izquierda, hilera };
  });
  const filas = Math.max(...colocados.map((c) => c.hilera)) + 1;
  const inicio = new Date(`${hoy}T00:00:00Z`);
  const marcas = Array.from({ length: 12 }, (_, i) => {
    const primero = new Date(Date.UTC(inicio.getUTCFullYear(), inicio.getUTCMonth() + i + 1, 1));
    const siguiente = new Date(Date.UTC(inicio.getUTCFullYear(), inicio.getUTCMonth() + i + 2, 1));
    const d0 = (primero.getTime() - inicio.getTime()) / 86_400_000;
    const d1 = (siguiente.getTime() - inicio.getTime()) / 86_400_000;
    return { linea: 4 + (d0 / 365) * 92, medio: 4 + (((d0 + d1) / 2) / 365) * 92, nombre: MESES_CORTOS[primero.getUTCMonth()]! };
  });
  return (
    <section className="hoja linea-anio" aria-labelledby="reg-anio">
      <h2 id="reg-anio">Los próximos doce meses</h2>
      <div className="anio">
        <ol className="anio-linea" style={{ "--filas": filas } as CSSProperties}>
          {marcas.map((m) => (
            <li key={m.nombre + m.linea} className="mes" aria-hidden="true">
              <s style={{ left: `${m.linea}%` }} />
              <small style={{ left: `${m.medio}%` }}>{m.nombre}</small>
            </li>
          ))}
          {colocados.map((h) => (
            <li key={h.clave} className={`hito${h.fiesta ? " fiesta" : ""}`} style={{ left: `${h.izquierda}%`, "--hilera": h.hilera } as CSSProperties}>
              <Link href={h.ir} aria-label={`${oculto ? "Una fecha" : h.texto}, ${diaMes(h.fecha)}`}>
                {h.persona ? <Circulo tono={h.persona.tono} id={h.persona.id} nombre={h.persona.nombre} foto={h.persona.foto} /> : <i aria-hidden="true" />}
                <b>{oculto ? "•••••" : h.texto}</b>
                <em>{diaMesCorto(h.fecha)}</em>
              </Link>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

function TarjetaDePersona({ p, areaId }: { p: PersonaLeida; areaId: string }) {
  const oculto = useOculto();
  const n = p.ideas.filter((i) => i.estado === "idea").length;
  const c = p.presupuesto_hoy;
  const f = principal(p);
  return (
    <Link href={`/a/${areaId}/regalar/${p.id}`} className="hoja persona" aria-label={`${nombreVisible(oculto, p.nombre)}${f ? `, ${f.texto} ${enCuanto(f.dias)}` : ", sin fecha"}`}>
      <div className="persona-arriba">
        <Circulo tono={p.tono} id={p.id} nombre={p.nombre} foto={p.foto} tamano="grande" />
        <div>
          <h2>{nombreVisible(oculto, p.nombre)}</h2>
          {p.relacion && <p className="chica">{nombreVisible(oculto, p.relacion)}</p>}
        </div>
      </div>
      <p className="persona-fecha">
        {f ? (
          <>
            <b>{diaMesLargoDe(f.proxima)}</b>
            <span>{f.tipo === "cumple" || f.tipo === "aniversario" ? f.texto : f.texto}</span>
          </>
        ) : (
          <>
            <b className="sin-fecha">Sin fecha</b>
            <span>Añade su cumpleaños para que te avise</span>
          </>
        )}
      </p>
      <div>
        {c.presupuesto !== null ? (
          <>
            <p className="debe">
              <span>En {c.anio}</span>
              <b className="num">
                {din(c.gastado)} de {din(c.presupuesto)}
              </b>
            </p>
            <div className="barra fina" role="img" aria-label={oculto ? "Presupuesto" : `${dinTexto(c.gastado)} de ${dinTexto(c.presupuesto)}`}>
              <i style={{ width: `${c.pct}%` }} />
            </div>
          </>
        ) : (
          <p className="debe">
            <span>En {c.anio}</span>
            <b className="num">{c.gastado !== "0.00" ? <>{din(c.gastado)} gastados</> : "Sin presupuesto"}</b>
          </p>
        )}
      </div>
      <p className="chica">{n === 0 ? "Sin ideas guardadas" : `${n} ${n === 1 ? "idea guardada" : "ideas guardadas"}`}</p>
    </Link>
  );
}
const diaMesLargoDe = (iso: string) => new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));

/** Quien llega desde un aviso o desde «Hoy» (sin saber el área) cae en la página de la persona, en su primer «Por comprar». */
export function IrAPersona({ id }: { id: string }) {
  const { areas } = useAreas();
  const area = areas.find((a) => a.modulo === "deseados");
  if (!area) return <Redirect to="/" replace />;
  return <Redirect to={`/a/${area.area}/regalar/${id}`} replace />;
}

// ———————————————————————————————— la página de una persona

export function PaginaDePersona({ areaId, id }: { areaId: string; id: string }) {
  const area = useAreaDeDeseados(areaId);
  const lectura = useRegalos();
  if (!area) return <div className="pagina regalos-pagina"><SinArea /></div>;
  return (
    <div className="pagina regalos-pagina" data-area="deseados">
      <Atras a={`/a/${areaId}/regalar`} nombre="Para regalar" />
      <Cargable lectura={lectura} que="tus regalos">
        {(l) => {
          const p = l.personas.find((x) => x.id === id);
          return p ? <Ficha p={p} l={l} areaId={areaId} personas={l.personas} alCambiar={lectura.recargar} /> : <TarjetaVacia titulo="Esa persona ya no está en tu lista"><Link href={`/a/${areaId}/regalar`} className="boton pri enlace-boton">Volver a Para regalar</Link></TarjetaVacia>;
        }}
      </Cargable>
    </div>
  );
}

type Hoja = { cual: "persona" } | { cual: "idea"; idea: IdeaLeida | null } | { cual: "compra"; idea: IdeaLeida } | { cual: "precio"; idea: IdeaLeida } | { cual: "presupuesto" } | { cual: "quitar-persona" } | { cual: "quitar-idea"; idea: IdeaLeida } | null;

function Ficha({ p, l, areaId, personas, alCambiar }: { p: PersonaLeida; l: Lectura; areaId: string; personas: PersonaLeida[]; alCambiar: () => void }) {
  const oculto = useOculto();
  const avisar = useAviso();
  const [, irA] = useLocation();
  const [hoja, setHoja] = useState<Hoja>(null);
  const [ocupado, setOcupado] = useState(false);
  const abiertas = p.ideas.filter((i) => i.estado === "idea");
  const porDar = p.ideas.filter((i) => i.estado === "comprado");
  const regalados = p.ideas.filter((i) => i.estado === "regalado");
  const cerrar = () => setHoja(null);
  const tras = () => (cerrar(), alCambiar());

  async function hacer(f: () => Promise<string>) {
    setOcupado(true);
    try {
      avisar(await f());
    } catch (e) {
      avisar(mensajeDe(e));
    } finally {
      setOcupado(false);
      alCambiar();
    }
  }

  const dar = (i: IdeaLeida) => hacer(async () => (await accion("nucleo.dar_regalo", { idea: i.id, version: i.version }), "Anotado como regalado"));
  const sinDar = (i: IdeaLeida) => hacer(async () => (await accion("nucleo.dar_regalo", { idea: i.id, version: i.version, dado: false }), "Vuelve a «por dar»"));
  /** Si el gasto está en Finanzas, primero se deshace allá; si eso falla, la compra se queda como estaba. */
  const deshacerCompra = (i: IdeaLeida) =>
    hacer(async () => {
      if (i.gasto) await accion("nucleo.deshacer", { renglon: i.gasto.renglon, motivo: "deshice la compra de un regalo" });
      await accion("nucleo.deshacer_compra_de_regalo", { idea: i.id, version: i.version, sin_gasto: true });
      return i.gasto ? "Compra deshecha, y también su gasto en Finanzas" : "Compra deshecha";
    });
  const quitarIdea = (i: IdeaLeida) => hacer(async () => (await accion("nucleo.archivar_idea_de_regalo", { idea: i.id, version: i.version }), cerrar(), "Idea quitada"));
  const quitarPersona = () =>
    hacer(async () => {
      const r = await accion<{ version: number }>("nucleo.archivar_persona_de_regalos", { persona: p.id, version: p.version });
      irA(`/a/${areaId}/regalar`);
      avisar("Persona quitada", () => void accion("nucleo.archivar_persona_de_regalos", { persona: p.id, version: r.version, archivada: false }).then(alCambiar, (e) => avisar(mensajeDe(e))));
      return "";
    });
  const interruptor = (cambio: Record<string, unknown>) => hacer(async () => (await accion("nucleo.guardar_persona_de_regalos", { persona: p.id, version: p.version, ...cambio }), "Guardado"));

  const f = principal(p);
  const nombre = nombreVisible(oculto, p.nombre);
  const ella = oculto ? "esta persona" : p.nombre;
  const dosGustos = [
    ["Le gusta", p.gusta],
    ["Mejor no", p.evitar],
    ["Talla", p.talla],
  ].filter((x): x is [string, string] => Boolean(x[1]));
  const c = p.presupuesto;
  const pasados = p.historia[0];

  return (
    <>
      <section className="hoja persona-hero" aria-labelledby="reg-persona">
        <div className="persona-quien">
          <Circulo tono={p.tono} id={p.id} nombre={p.nombre} foto={p.foto} tamano="enorme" />
          <div>
            <h1 id="reg-persona">{nombre}</h1>
            <p className="gris">
              {p.relacion ? `${nombreVisible(oculto, p.relacion)}. ` : ""}
              {f ? cuandoEs(f) : "Sin fecha todavía"}
            </p>
            {p.fechas.length > 1 && (
              <p className="chica">
                También: {p.fechas.filter((x) => x !== f).map((x) => `${x.texto} el ${diaMesLargoDe(x.proxima)}`).join(", ")}
              </p>
            )}
          </div>
        </div>
        <dl className="gustos">
          {dosGustos.length > 0 ? (
            dosGustos.map(([t, v]) => (
              <div key={t}>
                <dt>{t}</dt>
                <dd>{textoOculto(oculto, v)}</dd>
              </div>
            ))
          ) : (
            <div>
              <dt>Gustos</dt>
              <dd className="gris">Anota lo que le gusta, lo que no y su talla en «Cambiar datos».</dd>
            </div>
          )}
        </dl>
        <div className="botones">
          <button type="button" className="boton pri" onClick={() => setHoja({ cual: "idea", idea: null })}>
            Guardar una idea
          </button>
          <button type="button" className="boton" onClick={() => setHoja({ cual: "persona" })}>
            Cambiar datos
          </button>
        </div>
      </section>

      {porDar.length > 0 && (
        <>
          <h2 className="titulo-grupo">
            Compradas, por dar <span>{porDar.length}</span>
          </h2>
          <div className="ideas">
            {porDar.map((i) => (
              <TarjetaDeIdea key={i.id} i={i} p={p} ocupado={ocupado}>
                <div className="botones">
                  <button type="button" className="boton pri" disabled={ocupado} onClick={() => void dar(i)}>
                    Ya se lo di
                  </button>
                  <button type="button" className="boton" disabled={ocupado} onClick={() => void deshacerCompra(i)}>
                    Deshacer compra
                  </button>
                </div>
              </TarjetaDeIdea>
            ))}
          </div>
        </>
      )}

      <h2 className="titulo-grupo">
        Ideas para {ella} <span>{abiertas.length === 0 ? "ninguna" : `${abiertas.length} ${abiertas.length === 1 ? "guardada" : "guardadas"}`}</span>
      </h2>
      {abiertas.length === 0 ? (
        <TarjetaVacia titulo="Aún no hay ideas">
          <p>Guarda lo que veas que le puede gustar, con su precio, su foto o el enlace de la tienda. Las compradas y regaladas quedan en su historia.</p>
          <button type="button" className="boton pri" onClick={() => setHoja({ cual: "idea", idea: null })}>
            Guardar una idea
          </button>
        </TarjetaVacia>
      ) : (
        <div className="ideas">
          {abiertas.map((i) => (
            <TarjetaDeIdea key={i.id} i={i} p={p} ocupado={ocupado} alAbrir={() => setHoja({ cual: "idea", idea: i })}>
              <div className="botones">
                <button type="button" className="boton pri" disabled={ocupado} onClick={() => setHoja({ cual: "compra", idea: i })}>
                  Ya lo compré
                </button>
                <button type="button" className="boton" disabled={ocupado} onClick={() => setHoja({ cual: "precio", idea: i })}>
                  Precio
                </button>
                <button type="button" className="boton" disabled={ocupado} onClick={() => setHoja({ cual: "quitar-idea", idea: i })}>
                  Quitar
                </button>
              </div>
            </TarjetaDeIdea>
          ))}
        </div>
      )}

      <div className="doce">
        <section className="hoja" style={{ "--n": 7 } as CSSProperties} aria-labelledby="reg-regalado">
          <h2 id="reg-regalado">Lo que ya le regalaste</h2>
          {regalados.length === 0 ? (
            <p className="gris">Cuando marques algo como regalado, queda aquí con su fecha y cómo le fue.</p>
          ) : (
            <ul className="renglones ya-regalado">
              {regalados.map((i) => (
                <li key={i.id}>
                  <span className="mini-dib">
                    <FotoDeIdea id={i.id} nombre={textoOculto(oculto, i.nombre)} foto={i.foto} tono={TONOS[p.tono]!} />
                  </span>
                  <span className="crece">
                    <b>{textoOculto(oculto, i.nombre)}</b>
                    <small>
                      {i.ocasion ? `${i.ocasion === "otro" ? "Otra fecha" : i.ocasion === "cumple" ? "Cumpleaños" : i.ocasion === "navidad" ? "Navidad" : i.ocasion === "madres" ? "Día de las madres" : "Aniversario"} de ${i.ocasion_anio ?? i.regalado_el!.slice(0, 4)}` : `Regalado el ${diaMes(i.regalado_el!)}`}
                      {i.nota_regalo ? `. ${textoOculto(oculto, i.nota_regalo)}` : ""}
                    </small>
                  </span>
                  <span className="der">
                    {i.pagado ? din(i.pagado) : ""}
                    <button type="button" className="boton" disabled={ocupado} onClick={() => void sinDar(i)}>
                      No lo di
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="hoja" style={{ "--n": 5 } as CSSProperties} aria-labelledby="reg-presupuesto">
          <h2 id="reg-presupuesto">Presupuesto de {c.anio}</h2>
          {c.presupuesto === null ? (
            <>
              <p className="cifra">{c.gastado === "0.00" ? "Sin presupuesto" : <>{din(c.gastado)} <small>gastados</small></>}</p>
              <p className="chica">Pon cuánto quieres gastar en {ella} este año y Nodo te dice cuánto queda. Se compara con lo que compras, no con las ideas.</p>
            </>
          ) : (
            <>
              <p className="cifra">
                {c.libre !== null && Number(c.libre) < 0 ? <>{din(String(Math.abs(Number(c.libre))))} <small>de más</small></> : <>{din(c.libre!)} <small>libres</small></>}
              </p>
              <div className="barra" role="img" aria-label={oculto ? "Presupuesto" : c.gastado === "0.00" ? "Nada gastado todavía" : `${dinTexto(c.gastado)} de ${dinTexto(c.presupuesto)}`} style={{ margin: "12px 0 10px" }}>
                <i style={{ width: `${c.pct}%` }} />
              </div>
              <p className="chica">{c.gastado === "0.00" ? "Nada gastado todavía." : <>Llevas {din(c.gastado)} de {din(c.presupuesto)}.</>}</p>
            </>
          )}
          {pasados && <HistoriaDeAnios p={p} pasados={p.historia} />}
          <div className="al-fondo">
            <button type="button" className="boton" onClick={() => setHoja({ cual: "presupuesto" })}>
              {c.presupuesto === null ? "Poner presupuesto" : "Cambiar presupuesto"}
            </button>
            <button type="button" className="interruptor" aria-pressed={p.avisar} disabled={ocupado} onClick={() => void interruptor({ avisar: !p.avisar })}>
              <span>
                Avisarme antes<small>{p.avisar ? `${p.avisar_dias} días antes de sus fechas` : "No te avisa"}</small>
              </span>
              <i aria-hidden="true" />
            </button>
            {p.avisar && (
              <div className="segmentos ancho" role="group" aria-label="Cuánto antes avisar">
                {ORDINALES_DE_AVISO.map((d) => (
                  <button key={d} type="button" aria-pressed={p.avisar_dias === d} disabled={ocupado} onClick={() => void interruptor({ avisar_dias: d })}>
                    {d} días
                  </button>
                ))}
              </div>
            )}
            <button type="button" className="interruptor" aria-pressed={p.anotar_gasto} disabled={ocupado} onClick={() => void interruptor({ anotar_gasto: !p.anotar_gasto })}>
              <span>
                Anotar el gasto al comprar<small>En Finanzas, categoría Regalos, sin su nombre</small>
              </span>
              <i aria-hidden="true" />
            </button>
          </div>
        </section>
      </div>

      {hoja?.cual === "persona" && <EditorDePersona persona={p} hoy={l.hoy} alCerrar={cerrar} alGuardar={tras} alQuitar={() => setHoja({ cual: "quitar-persona" })} />}
      {hoja?.cual === "idea" && <EditorDeIdea areaId={areaId} personas={personas} persona={p} idea={hoja.idea} alCerrar={cerrar} alGuardar={tras} />}
      {hoja?.cual === "compra" && <HojaDeCompra areaId={areaId} idea={hoja.idea} persona={p} hoy={l.hoy} alCerrar={cerrar} alComprado={tras} />}
      {hoja?.cual === "precio" && <HojaDePrecio idea={hoja.idea} alCerrar={cerrar} alGuardar={tras} />}
      {hoja?.cual === "presupuesto" && <HojaDePresupuesto persona={p} alCerrar={cerrar} alGuardar={tras} />}
      <Confirmar abierto={hoja?.cual === "quitar-persona"} titulo="¿Quitar a esta persona?" texto="Se quita de tu lista con sus ideas y fechas. No se borra nada: lo que ya compraste sigue contando en el presupuesto de su año, y puedes traerla de vuelta con «Deshacer»." accion="Quitar" ocupado={ocupado} onConfirmar={() => void quitarPersona()} onCerrar={cerrar} />
      <Confirmar abierto={hoja?.cual === "quitar-idea"} titulo="¿Quitar esta idea?" texto="Se quita de la lista. Lo que ya compraste o regalaste no se quita." accion="Quitar" ocupado={ocupado} onConfirmar={() => hoja?.cual === "quitar-idea" && void quitarIdea(hoja.idea)} onCerrar={cerrar} />
    </>
  );
}

/** Lo que pasó en el último año anterior (con lo comprado por fecha) y, si hay más, la lista de años. */
function HistoriaDeAnios({ p, pasados }: { p: PersonaLeida; pasados: PersonaLeida["historia"] }) {
  const oculto = useOculto();
  const ultimo = pasados[0]!;
  const nombres: Record<string, string> = { cumple: "su cumpleaños", navidad: "Navidad", madres: "el Día de las madres", aniversario: "su aniversario", otro: "otra fecha" };
  const partes = new Map<string, number>();
  for (const i of p.ideas) if (i.estado !== "idea" && i.comprado_el?.startsWith(String(ultimo.anio))) partes.set(i.ocasion ?? "sin", (partes.get(i.ocasion ?? "sin") ?? 0) + Number(i.pagado ?? 0));
  const desglose = [...partes].map(([o, m]) => `${dinTextoNum(m)} de ${o === "sin" ? "otras compras" : nombres[o]}`);
  return (
    <>
      <p className="chica">
        En {ultimo.anio} fueron {din(ultimo.gastado)}
        {ultimo.presupuesto ? <> de {din(ultimo.presupuesto)}</> : ""}
        {desglose.length > 0 && !oculto ? `: ${desglose.join(" y ")}` : ""}.
      </p>
      {pasados.length > 1 && (
        <details className="anios-pasados">
          <summary>Años anteriores</summary>
          <ul>
            {pasados.map((a) => (
              <li key={a.anio}>
                <span>{a.anio}</span>
                <b>
                  {din(a.gastado)}
                  {a.presupuesto ? <> de {din(a.presupuesto)}</> : ""}
                </b>
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}
const dinTexto2 = new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN", maximumFractionDigits: 0 });
const dinTextoNum = (m: number) => dinTexto2.format(m);

function TarjetaDeIdea({ i, p, ocupado, alAbrir, children }: { i: IdeaLeida; p: PersonaLeida; ocupado: boolean; alAbrir?: () => void; children: ReactNode }) {
  const oculto = useOculto();
  const nota = notaDeIdea(i, dinTexto);
  return (
    <article className="hoja medicina idea" aria-busy={ocupado}>
      <FotoDeIdea id={i.id} nombre={textoOculto(oculto, i.nombre)} foto={i.foto} tono={TONOS[p.tono]!} />
      <div className="medicina-cuerpo">
        <div>
          <h2>{alAbrir ? <button type="button" className="enlace-titulo" onClick={alAbrir}>{textoOculto(oculto, i.nombre)}</button> : textoOculto(oculto, i.nombre)}</h2>
          <p className="chica">
            {textoOculto(oculto, [i.estado === "comprado" ? `Comprado el ${diaMes(i.comprado_el!)}` : null, i.nota ?? i.tienda].filter(Boolean).join(". ")) || (i.estado === "idea" ? "" : " ")}
          </p>
        </div>
        <p className="quedan">
          <strong>{i.estado === "idea" ? (i.precio ? din(i.precio) : "Sin precio") : din(i.pagado ?? "0")}</strong>
          {i.estado === "idea" ? <span className={nota.clase}>{nota.texto}</span> : <span>{i.gasto ? "Gasto anotado en Finanzas" : ""}</span>}
        </p>
        {i.enlace && !oculto && (
          <a className="enlace-tienda" href={i.enlace} target="_blank" rel="noopener noreferrer nofollow">
            Ver en la tienda
          </a>
        )}
        {children}
      </div>
    </article>
  );
}
