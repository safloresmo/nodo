import { type FormEvent, type ReactNode, useState } from "react";
import { accion } from "../lib/api.ts";
import { hoyLocal } from "../lib/formato.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { aEntero, escribir, mensajeDe } from "./cambios.ts";
import { type Candidato, COLORES, ESTADOS, type Libro, type Materia, TIPOS_DE_ENTREGA, claveDeLomo, diaYMes } from "./datos.ts";
import type { Frase } from "./datos.ts";

// Las hojas de Estudio: añadir un libro (con búsqueda en Open Library), la ficha de un libro, una materia o curso con sus lecciones, y una
// entrega. Piden lo mínimo y escriben con las acciones del módulo; las reglas las pone el servidor.

function Hoja({ abierto, onCerrar, titulo, children }: { abierto: boolean; onCerrar: () => void; titulo: string; children: ReactNode }) {
  return (
    <Dialogo abierto={abierto} onCerrar={onCerrar} titulo={titulo} clase="e-hoja" area="estudio">
      {children}
    </Dialogo>
  );
}

function Pie({ ocupado, error, onCerrar, guardar = "Guardar", izquierda }: { ocupado: boolean; error: string | null; onCerrar: () => void; guardar?: string; izquierda?: ReactNode }) {
  return (
    <>
      {error && (
        <p role="alert" className="e-error">
          {error}
        </p>
      )}
      <div className="acciones">
        {izquierda}
        <button type="button" className="boton" onClick={onCerrar}>
          Cerrar
        </button>
        <button type="submit" className="boton pri" disabled={ocupado}>
          {ocupado ? "Guardando…" : guardar}
        </button>
      </div>
    </>
  );
}

function useEnvio(onCerrar?: () => void) {
  const avisar = useAviso();
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function enviar(e: FormEvent | null, hacer: () => Promise<string | void>) {
    e?.preventDefault();
    setError(null);
    setOcupado(true);
    try {
      const texto = await hacer();
      if (texto) avisar(texto);
      onCerrar?.();
    } catch (x) {
      setError(mensajeDe(x));
    } finally {
      setOcupado(false);
    }
  }
  return { ocupado, error, enviar };
}

// ---------- un libro nuevo ----------

export interface Inicial {
  titulo?: string;
  /** El renglón de «Por comprar» del que viene. */
  deseado?: string;
}

export function HojaDeLibroNuevo({ areaId, inicial, abierto, onCerrar }: { areaId: string; inicial?: Inicial | undefined; abierto: boolean; onCerrar: () => void }) {
  return (
    <Hoja abierto={abierto} onCerrar={onCerrar} titulo="Añadir un libro">
      <FormularioDeLibro areaId={areaId} inicial={inicial} onCerrar={onCerrar} />
    </Hoja>
  );
}

function FormularioDeLibro({ areaId, inicial, onCerrar }: { areaId: string; inicial: Inicial | undefined; onCerrar: () => void }) {
  const [consulta, setConsulta] = useState("");
  const [candidatos, setCandidatos] = useState<Candidato[] | null>(null);
  const [buscando, setBuscando] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const [titulo, setTitulo] = useState(inicial?.titulo ?? "");
  const [autor, setAutor] = useState("");
  const [paginas, setPaginas] = useState("");
  const [isbn, setIsbn] = useState("");
  const [olid, setOlid] = useState("");
  const [color, setColor] = useState("");
  const [estado, setEstado] = useState("Por leer");
  const { ocupado, error, enviar } = useEnvio(onCerrar);

  async function buscar() {
    setBuscando(true);
    setAviso(null);
    setCandidatos(null);
    try {
      const r = await accion<{ candidatos: Candidato[] }>("estudio.buscar_libro", { area: areaId, consulta: consulta.trim() });
      setCandidatos(r.candidatos);
      if (!r.candidatos.length) setAviso("Open Library no encontró nada con eso. Puedes escribirlo a mano.");
    } catch (e) {
      setAviso(`${mensajeDe(e)} Puedes añadirlo a mano.`);
    } finally {
      setBuscando(false);
    }
  }
  function elegir(c: Candidato) {
    setTitulo(c.titulo);
    setAutor(c.autor ?? "");
    setIsbn(c.isbn ?? "");
    setOlid(c.olid ?? "");
    setPaginas(c.paginas ? String(c.paginas) : "");
    setCandidatos(null);
    setAviso(c.paginas ? null : "Open Library no trae las páginas de este libro: escríbelas.");
  }
  return (
    <form
      className="e-formulario"
      onSubmit={(e) =>
        enviar(e, async () => {
          const n = aEntero(paginas);
          if (n === undefined || n < 1) throw new Error("Escribe cuántas páginas tiene (un número).");
          const comun = { area: areaId, titulo: titulo.trim(), paginas: n, ...(autor.trim() ? { autor: autor.trim() } : {}), ...(isbn.trim() ? { isbn: isbn.trim() } : {}) };
          if (inicial?.deseado) await escribir("estudio.traer_de_por_comprar", { ...comun, deseado: inicial.deseado });
          else await escribir("estudio.definir_libro", { ...comun, ...(olid ? { olid } : {}), ...(color ? { color } : {}), estado });
          return `«${titulo.trim()}» ya está en tu librero`;
        })
      }
    >
      <div className="e-busca">
        <Campo etiqueta="Buscar por ISBN o título (Open Library)" value={consulta} onChange={(e) => setConsulta(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (consulta.trim().length >= 2) void buscar(); } }} placeholder="9786073104517 o Pedro Páramo" />
        <button type="button" className="boton" disabled={buscando || consulta.trim().length < 2} onClick={() => void buscar()}>
          {buscando ? "Buscando…" : "Buscar"}
        </button>
      </div>
      {aviso && <p className="e-aviso" role="status">{aviso}</p>}
      {candidatos && candidatos.length > 0 && (
        <ul className="e-candidatos" aria-label="Lo que encontró Open Library">
          {candidatos.map((c, i) => (
            <li key={`${c.olid}${i}`}>
              <button type="button" onClick={() => elegir(c)}>
                <b>{c.titulo}</b>
                <small>{[c.autor, c.anio, c.paginas ? `${c.paginas} páginas` : "páginas sin dato"].filter(Boolean).join(" · ")}</small>
              </button>
            </li>
          ))}
        </ul>
      )}
      <Campo etiqueta="Título" value={titulo} onChange={(e) => setTitulo(e.target.value)} required maxLength={200} />
      <Campo etiqueta="Autor (opcional)" value={autor} onChange={(e) => setAutor(e.target.value)} maxLength={200} />
      <div className="e-dos">
        <Campo etiqueta="Páginas" inputMode="numeric" value={paginas} onChange={(e) => setPaginas(e.target.value)} required placeholder="144" />
        {!inicial?.deseado && (
          <Selector etiqueta="Estado" value={estado} onChange={(e) => setEstado(e.target.value)}>
            {ESTADOS.filter((x) => x !== "Abandonado").map((x) => (
              <option key={x}>{x}</option>
            ))}
          </Selector>
        )}
      </div>
      {!inicial?.deseado && (
        <Selector etiqueta="Color del lomo" value={color} onChange={(e) => setColor(e.target.value)} ayuda="Sin elegir, sale del título.">
          <option value="">Sin elegir</option>
          {COLORES.map((x) => (
            <option key={x}>{x}</option>
          ))}
        </Selector>
      )}
      <Pie ocupado={ocupado} error={error} onCerrar={onCerrar} guardar="Poner en el librero" />
    </form>
  );
}

// ---------- la ficha de un libro ----------

const CANTIDADES = [10, 20, 30, 50];

export function HojaDeLibro({ areaId, libro, frases, abierto, onCerrar }: { areaId: string; libro: Libro | null; frases: Frase[]; abierto: boolean; onCerrar: () => void }) {
  return (
    <Hoja abierto={abierto && libro !== null} onCerrar={onCerrar} titulo={libro?.titulo ?? ""}>
      {libro && <FichaDeLibro areaId={areaId} libro={libro} frases={frases.filter((f) => f.libro === libro.id)} onCerrar={onCerrar} />}
    </Hoja>
  );
}

function FichaDeLibro({ areaId, libro, frases, onCerrar }: { areaId: string; libro: Libro; frases: Frase[]; onCerrar: () => void }) {
  const [otra, setOtra] = useState("");
  const [frase, setFrase] = useState("");
  const [pagina, setPagina] = useState("");
  const [seguro, setSeguro] = useState(false);
  const { ocupado, error, enviar } = useEnvio();
  const avisar = useAviso();
  const termino = libro.leidas >= libro.paginas;
  const leer = (n: number) => enviar(null, async () => {
    globalThis.localStorage?.setItem("nodo.estudio.paginas", String(n));
    const r = await escribir<{ termino: boolean; ritmo: { frase: string | null } }>("estudio.leer_paginas", { area: areaId, libro: libro.id, paginas: n, fecha: hoyLocal() });
    avisar(r.termino ? "¡Lo terminaste!" : (r.ritmo.frase ?? `Leíste ${n} páginas`));
    onCerrar();
  });
  const cambiar = (patch: Record<string, unknown>, texto: string) => enviar(null, async () => {
    await escribir("estudio.definir_libro", { area: areaId, libro: libro.id, version: libro.version, ...patch });
    avisar(texto);
    onCerrar();
  });
  return (
    <div className="e-ficha">
      <p className="e-sub">{[libro.autor, `${libro.paginas} páginas`, libro.estado].filter(Boolean).join(" · ")}</p>
      <div className="e-barra" role="img" aria-label={`${libro.porcentaje}% leído`} style={{ "--color": claveDeLomo(libro.color) } as React.CSSProperties}>
        <i style={{ width: `${libro.porcentaje}%` }} />
      </div>
      <p className="e-cifra">
        <b>{libro.leidas}</b> de {libro.paginas} páginas · {libro.porcentaje}%
      </p>
      {libro.ritmo?.frase && <p className="e-ritmo">{libro.ritmo.frase}.</p>}
      {libro.ritmo && !libro.ritmo.frase && libro.ritmo.razon && <p className="e-aviso">{libro.ritmo.razon}</p>}
      {!termino && (
        <section aria-label="Anotar lo que leíste">
          <h3>Hoy leí</h3>
          <div className="e-botones">
            {CANTIDADES.map((n) => (
              <button key={n} type="button" className="boton" disabled={ocupado} onClick={() => void leer(n)}>
                {n} páginas
              </button>
            ))}
          </div>
          <form className="e-en-linea" onSubmit={(e) => { e.preventDefault(); const n = aEntero(otra); if (n) void leer(n); }}>
            <Campo etiqueta="Otra cantidad" inputMode="numeric" value={otra} onChange={(e) => setOtra(e.target.value)} placeholder="35" />
            <button type="submit" className="boton" disabled={ocupado || !aEntero(otra)}>
              Anotar
            </button>
          </form>
        </section>
      )}
      <section aria-label="Frases">
        <h3>Frases</h3>
        {frases.length === 0 && <p className="gris">Aún no guardas ninguna de este libro.</p>}
        <ul className="e-frases-lista">
          {frases.map((f) => (
            <li key={f.id}>
              <q>{f.texto}</q>
              <small>{f.pagina ? `página ${f.pagina}` : ""}</small>
            </li>
          ))}
        </ul>
        <form
          className="e-formulario"
          onSubmit={(e) =>
            enviar(e, async () => {
              await escribir("estudio.guardar_frase", { area: areaId, libro: libro.id, texto: frase.trim(), ...(aEntero(pagina) ? { pagina: aEntero(pagina) } : {}) });
              setFrase("");
              setPagina("");
              avisar("Frase guardada");
            })
          }
        >
          <label className="campo">
            <span>Guardar una frase</span>
            <textarea value={frase} onChange={(e) => setFrase(e.target.value)} rows={3} maxLength={1000} />
          </label>
          <div className="e-en-linea">
            <Campo etiqueta="Página (opcional)" inputMode="numeric" value={pagina} onChange={(e) => setPagina(e.target.value)} />
            <button type="submit" className="boton" disabled={ocupado || !frase.trim()}>
              Guardar
            </button>
          </div>
        </form>
      </section>
      {error && (
        <p role="alert" className="e-error">
          {error}
        </p>
      )}
      <div className="e-botones e-pie">
        {libro.estado !== "Leyendo" && !termino && (
          <button type="button" className="boton" disabled={ocupado} onClick={() => void cambiar({ estado: "Leyendo" }, "Lo estás leyendo")}>
            Empezar a leerlo
          </button>
        )}
        {libro.estado === "Leyendo" && (
          <button type="button" className="boton" disabled={ocupado} onClick={() => void cambiar({ estado: "Abandonado" }, "Lo dejaste")}>
            Lo dejé
          </button>
        )}
        {!termino && (
          <button type="button" className="boton" disabled={ocupado} onClick={() => void cambiar({ estado: "Leído" }, "Lo marcaste como leído")}>
            Ya lo leí
          </button>
        )}
        {seguro ? (
          <button
            type="button"
            className="boton"
            disabled={ocupado}
            onClick={() => void enviar(null, async () => { await escribir("estudio.archivar_libro", { area: areaId, libro: libro.id }); avisar("Archivado con sus lecturas y frases"); onCerrar(); })}
          >
            Sí, archivarlo
          </button>
        ) : (
          <button type="button" className="boton" onClick={() => setSeguro(true)}>
            Archivar
          </button>
        )}
        <button type="button" className="boton pri" onClick={onCerrar}>
          Cerrar
        </button>
      </div>
    </div>
  );
}

// ---------- una materia o curso ----------

export function HojaDeMateriaNueva({ areaId, abierto, onCerrar }: { areaId: string; abierto: boolean; onCerrar: () => void }) {
  return (
    <Hoja abierto={abierto} onCerrar={onCerrar} titulo="Añadir materia o curso">
      <FormularioDeMateria areaId={areaId} onCerrar={onCerrar} />
    </Hoja>
  );
}

function FormularioDeMateria({ areaId, onCerrar }: { areaId: string; onCerrar: () => void }) {
  const [nombre, setNombre] = useState("");
  const [tipo, setTipo] = useState("Curso");
  const [profesor, setProfesor] = useState("");
  const [lecciones, setLecciones] = useState("");
  const { ocupado, error, enviar } = useEnvio(onCerrar);
  return (
    <form
      className="e-formulario"
      onSubmit={(e) =>
        enviar(e, async () => {
          await escribir("estudio.definir_materia", { area: areaId, nombre: nombre.trim(), tipo, ...(profesor.trim() ? { profesor: profesor.trim() } : {}) });
          const titulos = lecciones.split("\n").map((t) => t.trim()).filter(Boolean).slice(0, 100);
          if (titulos.length) await escribir("estudio.anadir_lecciones", { area: areaId, materia: nombre.trim(), titulos });
          return `«${nombre.trim()}» ya está en tu estudio`;
        })
      }
    >
      <Campo etiqueta="Nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} required maxLength={120} />
      <Selector etiqueta="Es una" value={tipo} onChange={(e) => setTipo(e.target.value)}>
        <option>Curso</option>
        <option>Materia</option>
      </Selector>
      <Campo etiqueta="Profesor o plataforma (opcional)" value={profesor} onChange={(e) => setProfesor(e.target.value)} maxLength={120} />
      <label className="campo">
        <span>Lecciones (una por renglón, opcional)</span>
        <textarea value={lecciones} onChange={(e) => setLecciones(e.target.value)} rows={4} placeholder={"Introducción\nPrimeros pasos"} />
        <small>Con lecciones, el avance sale de las que vas haciendo.</small>
      </label>
      <Pie ocupado={ocupado} error={error} onCerrar={onCerrar} />
    </form>
  );
}

export function HojaDeMateria({ areaId, materia, abierto, onCerrar }: { areaId: string; materia: Materia | null; abierto: boolean; onCerrar: () => void }) {
  return (
    <Hoja abierto={abierto && materia !== null} onCerrar={onCerrar} titulo={materia?.materia ?? ""}>
      {materia && <FichaDeMateria areaId={areaId} materia={materia} onCerrar={onCerrar} />}
    </Hoja>
  );
}

function FichaDeMateria({ areaId, materia, onCerrar }: { areaId: string; materia: Materia; onCerrar: () => void }) {
  const [nuevas, setNuevas] = useState("");
  const [minutos, setMinutos] = useState("");
  const { ocupado, error, enviar } = useEnvio();
  const avisar = useAviso();
  const marcar = (id: string, hecha: boolean) => enviar(null, async () => { await escribir("estudio.marcar_leccion", { area: areaId, leccion: id, hecha }); });
  return (
    <div className="e-ficha">
      <p className="e-sub">{[materia.tipo, materia.profesor, materia.avance !== null ? `${materia.avance}% de avance` : null].filter(Boolean).join(" · ")}</p>
      <section aria-label="Lecciones">
        <h3>Lecciones</h3>
        {materia.lista.length === 0 && <p className="gris">Sin lecciones. Añade las de tu curso y su avance se calcula solo.</p>}
        <ul className="e-lecciones">
          {materia.lista.map((l) => (
            <li key={l.id}>
              <label className="e-casilla">
                <input type="checkbox" checked={l.hecha} disabled={ocupado} onChange={(e) => void marcar(l.id, e.target.checked)} />
                <span className={l.hecha ? "hecha" : undefined}>{l.titulo}</span>
              </label>
            </li>
          ))}
        </ul>
        <form
          className="e-formulario"
          onSubmit={(e) =>
            enviar(e, async () => {
              const titulos = nuevas.split("\n").map((t) => t.trim()).filter(Boolean).slice(0, 100);
              await escribir("estudio.anadir_lecciones", { area: areaId, materia: materia.id, titulos });
              setNuevas("");
              avisar(titulos.length === 1 ? "Lección añadida" : "Lecciones añadidas");
            })
          }
        >
          <label className="campo">
            <span>Añadir lecciones (una por renglón)</span>
            <textarea value={nuevas} onChange={(e) => setNuevas(e.target.value)} rows={3} />
          </label>
          <button type="submit" className="boton" disabled={ocupado || !nuevas.trim()}>
            Añadir
          </button>
        </form>
      </section>
      <section aria-label="Estudio">
        <h3>Estudié</h3>
        <p className="gris">Esta semana: {materia.minutos_semana} min · en total: {Math.round(materia.minutos_total / 6) / 10} h</p>
        <form className="e-en-linea" onSubmit={(e) => enviar(e, async () => { const m = aEntero(minutos); if (!m || m > 720) throw new Error("Escribe los minutos (1 a 720)."); await escribir("estudio.anotar_estudio", { area: areaId, materia: materia.id, minutos: m, fecha: hoyLocal() }); setMinutos(""); avisar(`${m} minutos anotados`); })}>
          <Campo etiqueta="Minutos" inputMode="numeric" value={minutos} onChange={(e) => setMinutos(e.target.value)} placeholder="45" />
          <button type="submit" className="boton" disabled={ocupado || !minutos.trim()}>
            Anotar
          </button>
        </form>
      </section>
      {error && (
        <p role="alert" className="e-error">
          {error}
        </p>
      )}
      <div className="e-botones e-pie">
        <button type="button" className="boton pri" onClick={onCerrar}>
          Cerrar
        </button>
      </div>
    </div>
  );
}

// ---------- una entrega ----------

export function HojaDeEntrega({ areaId, materias, abierto, onCerrar }: { areaId: string; materias: Materia[]; abierto: boolean; onCerrar: () => void }) {
  return (
    <Hoja abierto={abierto} onCerrar={onCerrar} titulo="Anotar una entrega o examen">
      {materias.length > 0 && <FormularioDeEntrega areaId={areaId} materias={materias} onCerrar={onCerrar} />}
    </Hoja>
  );
}

function FormularioDeEntrega({ areaId, materias, onCerrar }: { areaId: string; materias: Materia[]; onCerrar: () => void }) {
  const [materia, setMateria] = useState(materias[0]!.id);
  const [entrega, setEntrega] = useState("");
  const [tipo, setTipo] = useState<string>("Tarea");
  const [fecha, setFecha] = useState(hoyLocal());
  const { ocupado, error, enviar } = useEnvio(onCerrar);
  return (
    <form className="e-formulario" onSubmit={(e) => enviar(e, async () => { await escribir("estudio.anotar_entrega", { area: areaId, materia, entrega: entrega.trim(), fecha, tipo }); return `Anotado para el ${diaYMes(fecha)}`; })}>
      <Selector etiqueta="Materia o curso" value={materia} onChange={(e) => setMateria(e.target.value)}>
        {materias.map((m) => (
          <option key={m.id} value={m.id}>
            {m.materia}
          </option>
        ))}
      </Selector>
      <Campo etiqueta="Qué es" value={entrega} onChange={(e) => setEntrega(e.target.value)} required maxLength={200} />
      <div className="e-dos">
        <Selector etiqueta="Tipo" value={tipo} onChange={(e) => setTipo(e.target.value)}>
          {TIPOS_DE_ENTREGA.map((x) => (
            <option key={x}>{x}</option>
          ))}
        </Selector>
        <Campo etiqueta="Fecha" type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} required />
      </div>
      <Pie ocupado={ocupado} error={error} onCerrar={onCerrar} />
    </form>
  );
}
