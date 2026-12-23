import { type FormEvent, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { ETIQUETA_DE_TIPO, LARGO_DE_NOMBRE, TIPOS_DE_CUARTO, TOPE_DE_CUARTOS, clave, sugerirTipo } from "@nodo/casa/cuartos";
import { accion, useAccion } from "../lib/api.ts";
import { useAreas } from "../marco/areas.tsx";
import { Atras } from "../ui/Atras.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Cargable } from "../ui/Estados.tsx";
import { Casita, type NotaDeCuarto } from "./inventario/Casita.tsx";
import { cosasTexto } from "./inventario/datos.ts";
import { MOTIVO, mensajeDe } from "./inventario/Dialogos.tsx";
import "./inventario/inventario.css";

interface Lectura {
  configurado: boolean;
  version: string;
  puede_definir: boolean;
  cuartos: { nombre: string; tipo: string; fijo: boolean; cosas: number; quehaceres: number }[];
}
interface Fila {
  llave: number;
  nombre: string;
  tipo: string;
  /** El nombre con que ya existe; vacío si es nuevo. */
  origen: string;
  fijo: boolean;
  elegido: boolean;
  cosas: number;
  quehaceres: number;
}

const usos = (n: { cosas: number; quehaceres: number }) => {
  const q = n.quehaceres === 1 ? "1 quehacer" : `${n.quehaceres} quehaceres`;
  return n.cosas || n.quehaceres ? [n.cosas ? cosasTexto(n.cosas) : "", n.quehaceres ? q : ""].filter(Boolean).join(" y ") : "Sin nada todavía";
};

/** «Tus cuartos»: cada casa elige los suyos, en su orden y con su dibujo, y la casita se dibuja mientras los escribes. */
export function PaginaDeCuartos({ areaId }: { areaId: string }) {
  const { areas } = useAreas();
  const area = areas.find((a) => a.area === areaId);
  const lectura = useAccion<Lectura>(area?.modulo === "casa" ? "casa.ver_cuartos" : null, { area: areaId });
  if (!area || area.modulo !== "casa") {
    return (
      <div className="pagina inventario-pagina" data-area="casa">
        <div className="estado"><p>Esta área no existe, no es de Casa o no tienes acceso a ella.</p></div>
      </div>
    );
  }
  return (
    <div className="pagina inventario-pagina" data-area="casa">
      <Atras a={`/a/${areaId}/casa/inventario`} nombre="Inventario" />
      <div className="cab-pagina"><h1 className="titulo-pagina">Tus cuartos</h1></div>
      <Cargable lectura={lectura} que="tus cuartos">
        {(d) => <Editor key={d.version} areaId={areaId} d={d} alGuardar={lectura.recargar} />}
      </Cargable>
    </div>
  );
}

function Editor({ areaId, d, alGuardar }: { areaId: string; d: Lectura; alGuardar: () => void }) {
  const avisar = useAviso();
  const contador = useRef(0);
  const nueva = (parcial: Partial<Fila>): Fila => ({ llave: contador.current++, nombre: "", tipo: "otro", origen: "", fijo: false, elegido: false, cosas: 0, quehaceres: 0, ...parcial });
  const original = useMemo(() => d.cuartos.map((c) => nueva({ nombre: c.nombre, tipo: c.tipo, origen: c.nombre, fijo: c.fijo, cosas: c.cosas, quehaceres: c.quehaceres })), [d]);
  const [filas, setFilas] = useState<Fila[]>(original);
  const [quitadas, setQuitadas] = useState<{ fila: Fila; destino: string }[]>([]);
  const [nuevoNombre, setNuevoNombre] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const puede = d.puede_definir;

  const cambiar = (llave: number, parcial: (f: Fila) => Partial<Fila>) => setFilas((l) => l.map((f) => (f.llave === llave ? { ...f, ...parcial(f) } : f)));
  const mover = (i: number, delta: number) => setFilas((l) => {
    const j = i + delta;
    if (j < 0 || j >= l.length) return l;
    const copia = [...l];
    [copia[i], copia[j]] = [copia[j]!, copia[i]!];
    return copia;
  });
  const escribir = (f: Fila, texto: string): Partial<Fila> => ({ nombre: texto, ...(f.elegido ? {} : sugerirTipo(texto) === "otro" ? {} : { tipo: sugerirTipo(texto) }) });

  function anadir(e?: FormEvent) {
    e?.preventDefault();
    const nombre = nuevoNombre.replace(/\s+/g, " ").trim();
    if (!nombre || filas.length >= TOPE_DE_CUARTOS) return;
    // los dos fijos van siempre al final
    setFilas((l) => {
      const fijos = l.filter((f) => f.fijo);
      return [...l.filter((f) => !f.fijo), nueva({ nombre, tipo: sugerirTipo(nombre) }), ...fijos];
    });
    setNuevoNombre("");
  }

  const nombresFinales = filas.map((f) => f.nombre.replace(/\s+/g, " ").trim());
  const problema = (f: Fila, i: number): string | null => {
    const n = nombresFinales[i]!;
    if (!n) return "Ponle un nombre.";
    if (n.length > LARGO_DE_NOMBRE) return `Hasta ${LARGO_DE_NOMBRE} letras.`;
    if (nombresFinales.some((x, j) => j !== i && clave(x) === clave(n))) return "Ya hay otro cuarto con ese nombre.";
    return null;
  };
  const hayProblema = filas.some(problema);
  const firma = (l: Fila[], n: string[]) => JSON.stringify(l.map((f, i) => [f.origen, n[i], f.tipo]));
  const cambios = quitadas.length > 0 || firma(filas, nombresFinales) !== firma(original, original.map((f) => f.nombre));

  function quitar(f: Fila) {
    const destino = filas.find((x) => x.fijo && x.nombre === "Toda la casa")?.nombre ?? "Toda la casa";
    setFilas((l) => l.filter((x) => x.llave !== f.llave));
    if (f.origen) setQuitadas((q) => [...q, { fila: f, destino }]);
  }
  function dejar(q: { fila: Fila }) {
    setQuitadas((l) => l.filter((x) => x !== q));
    setFilas((l) => {
      const fijos = l.filter((f) => f.fijo);
      return [...l.filter((f) => !f.fijo), q.fila, ...fijos];
    });
  }

  async function guardar() {
    setOcupado(true);
    setError(null);
    try {
      const pasan_a: Record<string, string> = {};
      for (const q of quitadas) if (q.fila.cosas || q.fila.quehaceres) pasan_a[q.fila.origen] = q.destino;
      const r = await accion<{ lote: string | null; sin_cambios: boolean }>("casa.definir_cuartos", {
        area: areaId,
        version: d.version,
        cuartos: filas.map((f, i) => ({ nombre: nombresFinales[i]!, tipo: f.tipo, ...(f.origen && f.origen !== nombresFinales[i] ? { antes: f.origen } : {}) })),
        ...(Object.keys(pasan_a).length ? { pasan_a } : {}),
        motivo: MOTIVO,
      });
      avisar(r.sin_cambios ? "Tus cuartos ya estaban así" : "Tus cuartos quedaron guardados", r.lote ? () => void accion("nucleo.deshacer_carga", { lote: r.lote, motivo: "deshecho desde Casa" }).then(alGuardar).catch((e) => avisar(mensajeDe(e))) : undefined);
      alGuardar();
    } catch (e) {
      setError(mensajeDe(e));
    } finally {
      setOcupado(false);
    }
  }

  const notas: Record<string, NotaDeCuarto> = {};
  const casita = filas.map((f, i) => {
    const n = nombresFinales[i] || "…";
    notas[n] = { texto: f.cosas || f.quehaceres ? usos(f) : "Sin nada todavía", etiqueta: usos(f), atrasado: false };
    return { cuarto: n, tipo: f.tipo, cosas: f.cosas, total: "0", sin_precio: 0 };
  });

  return (
    <div className="doce cuartos-doce">
      <section className="hoja hoja-casa" style={{ "--n": 5 } as React.CSSProperties} aria-label="Tu casa con sus cuartos">
        <Casita cuartos={casita} elegido={null} notas={notas} />
      </section>
      <section className="hoja cuartos-edicion" style={{ "--n": 7 } as React.CSSProperties}>
        <h2>{filas.length} de {TOPE_DE_CUARTOS} cuartos</h2>
        {!d.configurado && <p className="gris chica">Estos son los de siempre. {puede ? "Cámbialos y guarda para que sean solo tuyos." : "Quien administra la casa puede cambiarlos."}</p>}
        {d.configurado && !puede && <p className="gris chica">Quien administra la casa puede cambiarlos.</p>}
        <ul className="cuartos-lista">
          {filas.map((f, i) => {
            const mal = puede ? problema(f, i) : null;
            const ultimoMovible = filas.filter((x) => !x.fijo).length - 1;
            return (
              <li key={f.llave} className="cuarto-fila">
                {puede && !f.fijo ? (
                  <>
                    <label className={`campo cuarto-campo${mal ? " con-error" : ""}`}>
                      <span className="oculto-a-la-vista">Nombre del cuarto {i + 1}</span>
                      <input value={f.nombre} maxLength={LARGO_DE_NOMBRE + 10} autoComplete="off" aria-invalid={mal ? true : undefined} onChange={(e) => cambiar(f.llave, (x) => escribir(x, e.target.value))} />
                      {mal && <small role="alert">{mal}</small>}
                    </label>
                    <label className="campo cuarto-dibujo">
                      <span className="oculto-a-la-vista">Dibujo de {f.nombre || "este cuarto"}</span>
                      <select value={f.tipo} onChange={(e) => cambiar(f.llave, () => ({ tipo: e.target.value, elegido: true }))}>
                        {TIPOS_DE_CUARTO.map((t) => <option key={t} value={t}>{ETIQUETA_DE_TIPO[t]}</option>)}
                      </select>
                    </label>
                    <div className="cuarto-botones">
                      <button type="button" className="boton" aria-label={`Subir ${f.nombre || "el cuarto"}`} disabled={i === 0} onClick={() => mover(i, -1)}>Subir</button>
                      <button type="button" className="boton" aria-label={`Bajar ${f.nombre || "el cuarto"}`} disabled={i >= ultimoMovible} onClick={() => mover(i, 1)}>Bajar</button>
                      <button type="button" className="boton" aria-label={`Quitar ${f.nombre || "el cuarto"}`} onClick={() => quitar(f)}>Quitar</button>
                    </div>
                  </>
                ) : (
                  <p className="cuarto-nombre"><b>{f.nombre}</b>{f.fijo && <small>Siempre está</small>}</p>
                )}
                <small className="gris cuarto-usos">{usos(f)}</small>
              </li>
            );
          })}
        </ul>
        {puede && quitadas.length > 0 && (
          <ul className="cuartos-quitados" aria-label="Cuartos que se quitan">
            {quitadas.map((q) => {
              const lleva = q.fila.cosas > 0 || q.fila.quehaceres > 0;
              return (
                <li key={q.fila.llave}>
                  <span><b>{q.fila.nombre}</b> se quita{lleva ? `. Lo suyo (${usos(q.fila)}) pasa a:` : "."}</span>
                  {lleva && (
                    <label className="campo">
                      <span className="oculto-a-la-vista">Lo de {q.fila.nombre} pasa a</span>
                      <select value={q.destino} onChange={(e) => setQuitadas((l) => l.map((x) => (x === q ? { ...x, destino: e.target.value } : x)))}>
                        {nombresFinales.map((n) => <option key={n} value={n}>{n}</option>)}
                      </select>
                    </label>
                  )}
                  <button type="button" className="boton" onClick={() => dejar(q)}>Dejarlo</button>
                </li>
              );
            })}
          </ul>
        )}
        {puede && (
          <form className="cuarto-nuevo" onSubmit={anadir}>
            <label className="campo">
              <span>Añadir un cuarto</span>
              <input value={nuevoNombre} maxLength={LARGO_DE_NOMBRE + 10} autoComplete="off" disabled={filas.length >= TOPE_DE_CUARTOS} placeholder="Estudio, Recámara 3…" onChange={(e) => setNuevoNombre(e.target.value)} />
            </label>
            <button type="submit" className="boton" disabled={!nuevoNombre.trim() || filas.length >= TOPE_DE_CUARTOS}>Añadir</button>
          </form>
        )}
        {puede && filas.length >= TOPE_DE_CUARTOS && <p className="gris chica">Una casa tiene hasta {TOPE_DE_CUARTOS} cuartos.</p>}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="botones al-fondo">
          {puede ? (
            <>
              <button type="button" className="boton pri" disabled={ocupado || hayProblema || !cambios} onClick={() => void guardar()}>{ocupado ? "Guardando…" : "Guardar mis cuartos"}</button>
              {cambios && <button type="button" className="boton" disabled={ocupado} onClick={() => { setFilas(original); setQuitadas([]); setError(null); }}>Descartar cambios</button>}
            </>
          ) : (
            <Link className="boton" href={`/a/${areaId}/casa/inventario`}>Volver al inventario</Link>
          )}
        </div>
      </section>
    </div>
  );
}
