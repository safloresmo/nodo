import { Objeto } from "../ui/objetos/Objeto.tsx";
import "../ui/objetos/losa-areas.css";
import { useState } from "react";
import { accion, ErrorDeAccion, useAccion } from "../lib/api.ts";
import { hoyLocal } from "../lib/formato.ts";
import { useNivel } from "../tablero/nivel.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Cargando, ErrorCarga } from "../ui/Estados.tsx";
import { OfertaPlegable } from "../ui/OfertaPlegable.tsx";
import { Librero } from "./Librero.tsx";
import { HojaDeEntrega, HojaDeLibro, HojaDeLibroNuevo, HojaDeMateria, HojaDeMateriaNueva, type Inicial } from "./Hojas.tsx";
import { escribir, huboCambioDeEstudio, mensajeDe, useResumen } from "./cambios.ts";
import { type Comprado, type Entrega, type Libro, type Materia, type Resumen, claveDeLomo, diaYMes } from "./datos.ts";
import "./estudio.css";

/** «Añadir libro» y «Añadir materia o curso»: van en la cabecera del área y abren sus hojas aquí mismo. */
export function BotonesDeEstudio({ areaId }: { areaId: string }) {
  const { escribe } = useNivel(areaId);
  const resumen = useResumen(areaId);
  const [hoja, setHoja] = useState<"libro" | "materia" | null>(null);
  if (!escribe || !resumen.datos) return null;
  return (
    <>
      <button type="button" className="boton" onClick={() => setHoja("materia")}>
        Añadir materia o curso
      </button>
      <button type="button" className="boton pri" onClick={() => setHoja("libro")}>
        Añadir libro
      </button>
      <HojaDeLibroNuevo areaId={areaId} abierto={hoja === "libro"} onCerrar={() => setHoja(null)} />
      <HojaDeMateriaNueva areaId={areaId} abierto={hoja === "materia"} onCerrar={() => setHoja(null)} />
    </>
  );
}

const CLAVE_CANTIDAD = "nodo.estudio.paginas";
const cantidadGuardada = (): number => {
  const n = Number(globalThis.localStorage?.getItem(CLAVE_CANTIDAD));
  return Number.isInteger(n) && n >= 1 && n <= 500 ? n : 20;
};

function Leyendo({ areaId, libros, puede, abrir }: { areaId: string; libros: Libro[]; puede: boolean; abrir: (l: Libro) => void }) {
  const avisar = useAviso();
  const [ocupado, setOcupado] = useState<string | null>(null);
  const n = cantidadGuardada();
  async function leer(l: Libro) {
    setOcupado(l.id);
    try {
      const r = await escribir<{ termino: boolean; contadas: number; ritmo: { frase: string | null } }>("estudio.leer_paginas", { area: areaId, libro: l.id, paginas: n, fecha: hoyLocal() });
      avisar(r.termino ? `¡Terminaste «${l.titulo}»!` : (r.ritmo.frase ?? `Leíste ${r.contadas} páginas`));
    } catch (e) {
      avisar(mensajeDe(e));
    } finally {
      setOcupado(null);
    }
  }
  return (
    <section className="e-leyendo" aria-label="Lo que estás leyendo">
      {libros.map((l) => (
        <article key={l.id} className="hoja e-tarjeta losa" style={{ "--color": claveDeLomo(l.color) } as React.CSSProperties}>
          <div className="e-cab-losa">
            <button type="button" className="e-titulo-boton" onClick={() => abrir(l)}>
              <h2>{l.titulo}</h2>
              {l.autor && <span className="e-sub">{l.autor}</span>}
            </button>
            <Objeto que="libro" tamano="grande" />
          </div>
          <p className="losa-cifra">
            {l.porcentaje}% <small>{l.leidas} de {l.paginas} páginas</small>
          </p>
          <div className="e-barra" role="img" aria-label={`${l.porcentaje}% leído`}>
            <i style={{ width: `${l.porcentaje}%` }} />
          </div>
          <p className="e-ritmo">{l.ritmo?.frase ? `${l.ritmo.frase}.` : (l.ritmo?.razon ?? "")}</p>
          {puede && (
            <div className="e-botones">
              <button type="button" className="boton pri" disabled={ocupado === l.id} onClick={() => void leer(l)}>
                Leí {n} páginas
              </button>
              <button type="button" className="boton" onClick={() => abrir(l)}>
                Otra cantidad
              </button>
            </div>
          )}
        </article>
      ))}
    </section>
  );
}

function Entregas({ lista, areaId, puede, anotar }: { lista: Entrega[]; areaId: string; puede: boolean; anotar?: (() => void) | undefined }) {
  const avisar = useAviso();
  async function hecha(e: Entrega) {
    try {
      await escribir("estudio.hacer_entrega", { area: areaId, entrega: e.id });
      avisar(`«${e.entrega}» hecha`);
    } catch (x) {
      avisar(mensajeDe(x));
    }
  }
  return (
    <section className="hoja e-lista" aria-labelledby="e-viene">
      <h2 id="e-viene">Lo que viene</h2>
      {lista.length === 0 ? (
        <p className="gris">Sin entregas ni exámenes pendientes. Anota los que tengas con su fecha y saldrán en «Tu día» desde un día antes.</p>
      ) : (
        <ul className="e-renglones">
          {lista.slice(0, 8).map((e) => (
            <li key={e.id} className={e.dias < 0 ? "atrasado" : undefined}>
              <span className="crece">
                <b>{e.entrega}</b>
                <small>{[e.tipo, e.materia_nombre].filter(Boolean).join(" · ")}</small>
              </span>
              <span className="der">
                <b>{e.dias < 0 ? "Atrasada" : e.dias === 0 ? "Hoy" : diaYMes(e.fecha)}</b>
                <small>{e.dias === 0 ? "" : e.cuando}</small>
              </span>
              {puede && (
                <button type="button" className="boton e-chico" onClick={() => void hecha(e)} aria-label={`Marcar «${e.entrega}» como hecha`}>
                  Marcar hecha
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {puede && anotar && (
        <div className="e-botones">
          <button type="button" className="boton" onClick={anotar}>
            Anotar entrega o examen
          </button>
        </div>
      )}
    </section>
  );
}

function Materias({ lista, areaId, puede, abrir }: { lista: Materia[]; areaId: string; puede: boolean; abrir: (m: Materia) => void }) {
  const avisar = useAviso();
  async function leccion(m: Materia) {
    if (!m.siguiente) return;
    try {
      await escribir("estudio.marcar_leccion", { area: areaId, leccion: m.siguiente.id });
      avisar(`«${m.siguiente.titulo}» hecha`);
    } catch (x) {
      avisar(mensajeDe(x));
    }
  }
  return (
    <section className="hoja e-lista" aria-labelledby="e-cursos">
      <h2 id="e-cursos">Cursos y materias</h2>
      {lista.length === 0 ? (
        <p className="gris">Añade un curso con sus lecciones y verás su avance crecer con cada una que hagas.</p>
      ) : (
        <ul className="e-materias">
          {lista.map((m) => (
            <li key={m.id}>
              <button type="button" className="e-titulo-boton" onClick={() => abrir(m)}>
                <b>{m.materia}</b>
                <small>{[m.tipo, m.profesor].filter(Boolean).join(" · ")}</small>
              </button>
              <div className="e-barra" role="img" aria-label={m.avance === null ? "sin avance" : `${m.avance}% de avance`}>
                <i style={{ width: `${m.avance ?? 0}%` }} />
              </div>
              <p className="e-cifra">
                {m.lecciones.total > 0 ? `${m.lecciones.hechas} de ${m.lecciones.total} lecciones` : m.avance !== null ? `${m.avance}% de avance` : "Sin lecciones aún"}
                {m.minutos_semana > 0 ? ` · ${m.minutos_semana} min esta semana` : ""}
              </p>
              {puede && m.siguiente && (
                <button type="button" className="boton e-chico e-siguiente" onClick={() => void leccion(m)}>
                  <span>Hice: {m.siguiente.titulo}</span>
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function PorComprar({ areaId, alElegir }: { areaId: string; alElegir: (i: Inicial) => void }) {
  const lectura = useAccion<{ comprados: Comprado[] }>("estudio.comprados_de_por_comprar", { area: areaId });
  if (!lectura.datos?.comprados.length) return null;
  return (
    <details className="hoja e-comprados">
      <summary>¿Compraste algún libro? ({lectura.datos.comprados.length} compras en «Por comprar»)</summary>
      <ul className="e-renglones">
        {lectura.datos.comprados.map((c) => (
          <li key={c.deseado}>
            <span className="crece">
              <b>{c.cosa}</b>
              <small>{c.comprado_el ? `Comprado el ${diaYMes(c.comprado_el)}` : "Comprado"}</small>
            </span>
            <button type="button" className="boton e-chico" onClick={() => alElegir({ titulo: c.cosa, deseado: c.deseado })}>
              Al librero
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}

function Activar({ areaId }: { areaId: string }) {
  const avisar = useAviso();
  const { define } = useNivel(areaId);
  const [ocupado, setOcupado] = useState(false);
  async function activar() {
    setOcupado(true);
    try {
      await accion("estudio.convertir_estudio", { area: areaId, motivo: "activar el librero desde la web" });
      avisar("Estudio activado: ya tienes tu librero");
      huboCambioDeEstudio();
      location.reload();
    } catch (e) {
      avisar(e instanceof ErrorDeAccion ? e.message : "No se pudo activar. Inténtalo otra vez.");
    } finally {
      setOcupado(false);
    }
  }
  if (!define) return null;
  return (
    <OfertaPlegable clave={`estudio.${areaId}`} titulo="Estudio, con tu librero">
      {(ahoraNo) => (
        <section className="e-activar" aria-label="Activar el librero">
          <div className="hoja oferta-hoja">
            <h2>Estudio, con tu librero</h2>
            <p className="gris">Añade tus libros con sus lomos, «Leí 20 páginas» en un toque, tus frases y el avance de tus cursos por lección. No se pierde nada de lo que ya tienes.</p>
            <button type="button" className="boton pri" disabled={ocupado} onClick={() => void activar()}>
              Activar
            </button>{" "}
            {ahoraNo}
          </div>
        </section>
      )}
    </OfertaPlegable>
  );
}

function Vacio({ areaId, puede }: { areaId: string; puede: boolean }) {
  const [hoja, setHoja] = useState<"libro" | "materia" | null>(null);
  return (
    <section className="hoja e-vacio" aria-labelledby="e-vacio-t">
      <div className="e-estante-vacio" aria-hidden="true" />
      <div>
        <h2 id="e-vacio-t">Tu librero está vacío</h2>
        <p>Añade un libro con sus páginas y su lomo se irá coloreando con lo que leas. También puedes llevar tus cursos, con su avance por lección, y tus entregas.</p>
        {puede ? (
          <div className="e-botones">
            <button type="button" className="boton pri" onClick={() => setHoja("libro")}>
              Añadir libro
            </button>
            <button type="button" className="boton" onClick={() => setHoja("materia")}>
              Añadir materia o curso
            </button>
          </div>
        ) : (
          <p className="gris">Quien administra el área puede añadir el primero.</p>
        )}
      </div>
      <HojaDeLibroNuevo areaId={areaId} abierto={hoja === "libro"} onCerrar={() => setHoja(null)} />
      <HojaDeMateriaNueva areaId={areaId} abierto={hoja === "materia"} onCerrar={() => setHoja(null)} />
    </section>
  );
}

function Cifras({ r }: { r: Resumen }) {
  const l = r.lectura;
  return (
    <section className="hoja e-cifras" aria-label="Tus números">
      <dl>
        <div>
          <dt>Páginas esta semana</dt>
          <dd>{l.paginas_semana}</dd>
        </div>
        <div>
          <dt>Libros leídos en {r.anio}</dt>
          <dd>{l.terminados_anio}</dd>
        </div>
        <div>
          <dt>Estudio esta semana</dt>
          <dd>{r.estudio.semana_min > 0 ? r.estudio.semana_texto : "—"}</dd>
        </div>
        <div>
          <dt>Estudio en {r.anio}</dt>
          <dd>{r.estudio.anio_min > 0 ? r.estudio.anio_texto : "—"}</dd>
        </div>
      </dl>
    </section>
  );
}

function Frases({ r, abrir }: { r: Resumen; abrir: (id: string) => void }) {
  if (r.frases.length === 0) return null;
  return (
    <section className="hoja e-frases" aria-labelledby="e-frases-t">
      <h2 id="e-frases-t">Frases que guardaste</h2>
      <ul>
        {r.frases.slice(0, 4).map((f) => (
          <li key={f.id}>
            <blockquote>{f.texto}</blockquote>
            <button type="button" className="e-enlace-suave" onClick={() => abrir(f.libro)}>
              {f.libro_titulo}
              {f.pagina ? `, p. ${f.pagina}` : ""}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** La portada del área: lo que lees, el librero, lo que viene, tus cursos y tus frases. */
export function PanelEstudio({ areaId }: { areaId: string }) {
  const resumen = useResumen(areaId);
  const { escribe } = useNivel(areaId);
  const [libro, setLibro] = useState<string | null>(null);
  const [materia, setMateria] = useState<string | null>(null);
  const [entrega, setEntrega] = useState(false);
  const [nuevo, setNuevo] = useState<Inicial | null>(null);
  if (resumen.error) return resumen.error.codigo === "invalido" ? <Activar areaId={areaId} /> : <ErrorCarga que="tu estudio" error={resumen.error} reintentar={resumen.recargar} />;
  if (!resumen.datos) return <Cargando que="tu estudio" />;
  const r = resumen.datos;
  if (r.libros.length === 0 && r.materias.length === 0 && r.entregas.length === 0) return <Vacio areaId={areaId} puede={escribe} />;
  const leyendo = r.libros.filter((l) => l.estado === "Leyendo");
  const abierto = r.libros.find((l) => l.id === libro) ?? null;
  return (
    <div className="e-portada">
      {leyendo.length > 0 && <Leyendo areaId={areaId} libros={leyendo} puede={escribe} abrir={(l) => setLibro(l.id)} />}
      <section className="hoja e-estante" aria-labelledby="e-librero">
        <h2 id="e-librero">Tu librero</h2>
        {r.libros.length === 0 ? <p className="gris">Aún no hay libros. «Añadir libro» pone el primero en el estante.</p> : <Librero libros={r.libros} alAbrir={(l) => setLibro(l.id)} />}
        <p className="e-leyenda">El lomo mide lo que mide el libro y se colorea con lo que llevas leído.</p>
      </section>
      <Cifras r={r} />
      <div className="e-doce">
        <Entregas lista={r.entregas} areaId={areaId} puede={escribe} anotar={r.materias.length > 0 ? () => setEntrega(true) : undefined} />
        <Materias lista={r.materias} areaId={areaId} puede={escribe} abrir={(m) => setMateria(m.id)} />
      </div>
      <Frases r={r} abrir={(id) => setLibro(id)} />
      {escribe && <PorComprar areaId={areaId} alElegir={setNuevo} />}
      <HojaDeLibro areaId={areaId} libro={abierto} frases={r.frases} abierto={abierto !== null} onCerrar={() => setLibro(null)} />
      <HojaDeMateria areaId={areaId} materia={r.materias.find((m) => m.id === materia) ?? null} abierto={materia !== null} onCerrar={() => setMateria(null)} />
      <HojaDeEntrega areaId={areaId} materias={r.materias} abierto={entrega} onCerrar={() => setEntrega(false)} />
      <HojaDeLibroNuevo areaId={areaId} inicial={nuevo ?? undefined} abierto={nuevo !== null} onCerrar={() => setNuevo(null)} />
    </div>
  );
}
