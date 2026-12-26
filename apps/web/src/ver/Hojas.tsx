import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { accion } from "../lib/api.ts";
import { hoyLocal } from "../lib/formato.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { escribir, huboCambioDeVer, mensajeDe } from "./cambios.ts";
import { FotoDeRegistro } from "../ui/FotoDeRegistro.tsx";
import { type Candidato, ESTADOS, MINUTOS_CAPITULO, TIPOS, type Titulo } from "./datos.ts";

// Las hojas de Ver y jugar: un título (nuevo o existente), los minutos de un rato de juego y la lista de plataformas. Piden lo mínimo y
// escriben con las acciones del módulo; las reglas las pone el servidor.

function Hoja({ abierto, onCerrar, titulo, children }: { abierto: boolean; onCerrar: () => void; titulo: string; children: ReactNode }) {
  return (
    <Dialogo abierto={abierto} onCerrar={onCerrar} titulo={titulo} clase="v-hoja" area="ver">
      {children}
    </Dialogo>
  );
}

function Pie({ ocupado, error, onCerrar, guardar = "Guardar", izquierda }: { ocupado: boolean; error: string | null; onCerrar: () => void; guardar?: string; izquierda?: ReactNode }) {
  return (
    <>
      {error && (
        <p role="alert" className="v-error">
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

function useEnvio(onCerrar: () => void) {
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
      onCerrar();
    } catch (x) {
      setError(mensajeDe(x));
    } finally {
      setOcupado(false);
    }
  }
  return { ocupado, error, enviar };
}

/** Un entero escrito; undefined si está vacío o no lo es. */
const aEntero = (texto: string): number | undefined => (/^\d+$/.test(texto.trim()) ? Number(texto.trim()) : undefined);

// ---------- un título ----------

export function HojaDeTitulo({ areaId, plataformas, titulo, abierto, onCerrar }: { areaId: string; plataformas: string[]; titulo: Titulo | null; abierto: boolean; onCerrar: () => void }) {
  return (
    <Hoja abierto={abierto} onCerrar={onCerrar} titulo={titulo ? titulo.nombre : "Añadir un título"}>
      <FormularioDeTitulo areaId={areaId} plataformas={plataformas} titulo={titulo} onCerrar={onCerrar} />
    </Hoja>
  );
}

function FormularioDeTitulo({ areaId, plataformas, titulo, onCerrar }: { areaId: string; plataformas: string[]; titulo: Titulo | null; onCerrar: () => void }) {
  const [nombre, setNombre] = useState(titulo?.nombre ?? "");
  const [tipo, setTipo] = useState(titulo?.tipo ?? "Serie");
  const [plataforma, setPlataforma] = useState(titulo?.plataforma ?? "");
  const [estado, setEstado] = useState(titulo?.estado ?? "Quiero ver");
  const [temporada, setTemporada] = useState(titulo?.temporada ? String(titulo.temporada) : "");
  const [capitulo, setCapitulo] = useState(titulo?.capitulo !== null && titulo?.capitulo !== undefined ? String(titulo.capitulo) : "");
  const [minutos, setMinutos] = useState(titulo?.minutos_capitulo ? String(titulo.minutos_capitulo) : "");
  const [nota, setNota] = useState(titulo?.nota ?? "");
  const [portada, setPortada] = useState(titulo?.portada ?? "");
  const { ocupado, error, enviar } = useEnvio(onCerrar);
  const [consulta, setConsulta] = useState("");
  const [candidatos, setCandidatos] = useState<Candidato[] | null>(null);
  const [buscando, setBuscando] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  // lo que trae el candidato elegido y el formulario no muestra: se guarda con el título
  const [elegido, setElegido] = useState<Candidato | null>(null);
  // la última búsqueda pedida: una respuesta de algo que ya se dejó de escribir no pisa a la nueva
  const ultima = useRef("");
  async function buscar(q = consulta.trim()) {
    if (q === ultima.current && candidatos) return;
    ultima.current = q;
    setBuscando(true);
    setAviso(null);
    try {
      const r = await accion<{ candidatos: Candidato[]; sin_respuesta: string[] }>("ver.buscar_titulo", { area: areaId, consulta: q });
      if (ultima.current !== q) return;
      setCandidatos(r.candidatos);
      if (!r.candidatos.length) setAviso("No encontré nada con eso. Puedes escribirlo a mano.");
      else if (r.sin_respuesta.length) setAviso(`${r.sin_respuesta.join(" y ")} no respondió: puede faltar alguno.`);
    } catch (e) {
      if (ultima.current === q) setAviso(`${mensajeDe(e)} Puedes añadirlo a mano.`);
    } finally {
      if (ultima.current === q) setBuscando(false);
    }
  }
  // busca sola mientras se escribe: desde tres letras y tras una pausa corta, para no preguntar en cada tecla
  useEffect(() => {
    const q = consulta.trim();
    if (q.length < 3) return;
    const t = setTimeout(() => void buscar(q), 450);
    return () => clearTimeout(t);
  }, [consulta]);
  function elegir(c: Candidato) {
    // en un título ya anotado la búsqueda solo trae su portada: lo demás lo escribió la persona
    if (titulo) {
      setPortada(c.portada ?? "");
      setCandidatos(null);
      return;
    }
    setPortada(c.portada ?? "");
    setElegido(c);
    setNombre(c.nombre);
    setTipo(c.tipo);
    setMinutos(c.minutos_capitulo ? String(c.minutos_capitulo) : "");
    setCandidatos(null);
    setAviso(null);
  }
  const lista = plataforma && !plataformas.includes(plataforma) ? [...plataformas, plataforma] : plataformas;

  return (
    <form
      className="v-formulario"
      onSubmit={(e) =>
        enviar(e, async () => {
          const t = aEntero(temporada);
          const c = aEntero(capitulo);
          const m = aEntero(minutos);
          if (tipo === "Serie" && minutos.trim() && (m === undefined || m < 1 || m > 600)) throw new Error("Los minutos de un capítulo son un número de 1 a 600.");
          const serie = tipo === "Serie";
          const comun = {
            area: areaId,
            nombre: nombre.trim(),
            tipo,
            estado,
            plataforma: plataforma || null,
            nota: nota.trim() || null,
            temporada: serie ? (t ?? null) : null,
            capitulo: serie ? (c ?? null) : null,
            minutos_capitulo: serie ? (m ?? null) : null,
          };
          const url = portada.trim();
          if (url && !/^https:\/\//i.test(url)) throw new Error("La portada debe ser una dirección que empiece con https://");
          if (titulo) await escribir("ver.definir_titulo", { ...comun, titulo: titulo.id, version: titulo.version, ...(url !== (titulo.portada ?? "") ? { portada: url || null } : {}) });
          else {
            const deLaFuente = elegido && elegido.nombre === nombre.trim() ? { total_capitulos: serie ? elegido.total_capitulos : null, proximo: serie ? elegido.proximo : null } : {};
            const nuevo = Object.fromEntries(Object.entries({ ...comun, ...deLaFuente, portada: url || null }).filter(([, v]) => v !== null));
            await escribir("ver.definir_titulo", nuevo);
          }
          return `«${nombre.trim()}» quedó anotado`;
        })
      }
    >
      {!titulo && (
        <div className="v-busca">
          <Campo etiqueta="Buscar serie o anime" value={consulta} onChange={(e) => setConsulta(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (consulta.trim().length >= 2) void buscar(); } }} placeholder="Dark" />
          <button type="button" className="boton" disabled={buscando || consulta.trim().length < 2} onClick={() => void buscar()}>
            {buscando ? "Buscando…" : "Buscar"}
          </button>
        </div>
      )}
      {aviso && <p className="v-aviso" role="status">{aviso}</p>}
      {candidatos && candidatos.length > 0 && (
        <ul className="v-candidatos" aria-label="Lo que encontré">
          {candidatos.map((c, i) => (
            <li key={`${c.fuente}${c.nombre}${i}`}>
              <button type="button" onClick={() => elegir(c)}>
                {c.portada && <img src={c.portada} alt="" width={40} height={60} loading="lazy" referrerPolicy="no-referrer" />}
                <span>
                  <b>{c.nombre}</b>
                  <small>{[c.tipo, c.anio, c.total_capitulos ? `${c.total_capitulos} capítulos` : null, c.proximo ? `próximo ${c.proximo}` : null, c.fuente].filter(Boolean).join(" · ")}</small>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {!titulo && elegido && (
        <p className="v-aviso">
          Datos de{" "}
          <a href={elegido.enlace ?? undefined} target="_blank" rel="noreferrer">{elegido.fuente}</a>
          {elegido.fuente === "TVmaze" ? " (CC BY-SA 4.0)" : ""}.
        </p>
      )}
      {titulo?.portada && <FotoDeRegistro registro={titulo.id} campo="portada" alt={`Portada de ${titulo.nombre}`} version={titulo.version} puedeReintentar={false} proporcion="2 / 3" ajuste="contain" />}
      {portada.trim() !== (titulo?.portada ?? "") && /^https:\/\//i.test(portada.trim()) && <img className="v-previa" src={portada.trim()} alt="Así quedaría la portada" width={80} height={120} referrerPolicy="no-referrer" />}
      <Campo etiqueta="Título" value={nombre} onChange={(e) => setNombre(e.target.value)} required maxLength={120} />
      <div className="v-dos">
        <Selector etiqueta="Qué es" value={tipo} onChange={(e) => setTipo(e.target.value)}>
          {TIPOS.map((x) => (
            <option key={x}>{x}</option>
          ))}
        </Selector>
        <Selector etiqueta="Estado" value={estado} onChange={(e) => setEstado(e.target.value)}>
          {ESTADOS.map((x) => (
            <option key={x}>{x}</option>
          ))}
        </Selector>
      </div>
      <Selector etiqueta="Plataforma" value={plataforma} onChange={(e) => setPlataforma(e.target.value)}>
        <option value="">Sin plataforma</option>
        {lista.map((x) => (
          <option key={x}>{x}</option>
        ))}
      </Selector>
      {tipo === "Serie" && (
        <>
          <div className="v-dos">
            <Campo etiqueta="Temporada" inputMode="numeric" value={temporada} onChange={(e) => setTemporada(e.target.value)} placeholder="1" />
            <Campo etiqueta="Capítulo" inputMode="numeric" value={capitulo} onChange={(e) => setCapitulo(e.target.value)} placeholder="0" />
          </div>
          <Campo etiqueta="Minutos por capítulo" inputMode="numeric" value={minutos} onChange={(e) => setMinutos(e.target.value)} placeholder={String(MINUTOS_CAPITULO)} ayuda={`Sin escribir nada, cada capítulo cuenta ${MINUTOS_CAPITULO} minutos.`} />
        </>
      )}
      <div className="v-busca">
        <Campo etiqueta="Portada (dirección https)" inputMode="url" value={portada} onChange={(e) => setPortada(e.target.value)} placeholder="https://…" maxLength={2000} />
        {titulo && tipo !== "Juego" && (
          <button type="button" className="boton" disabled={buscando || nombre.trim().length < 2} onClick={() => void buscar(nombre.trim())}>
            {buscando ? "Buscando…" : "Buscar portada"}
          </button>
        )}
      </div>
      <Campo etiqueta="Nota (opcional)" value={nota} onChange={(e) => setNota(e.target.value)} maxLength={2000} />
      <Pie ocupado={ocupado} error={error} onCerrar={onCerrar} guardar={titulo ? "Guardar" : "Añadir"} izquierda={titulo ? <Archivar areaId={areaId} titulo={titulo} onCerrar={onCerrar} /> : undefined} />
    </form>
  );
}

function Archivar({ areaId, titulo, onCerrar }: { areaId: string; titulo: Titulo; onCerrar: () => void }) {
  const avisar = useAviso();
  return (
    <button
      type="button"
      className="boton v-archivar"
      onClick={async () => {
        try {
          await escribir("ver.archivar_titulo", { area: areaId, titulo: titulo.id });
          avisar(`«${titulo.nombre}» se archivó con sus ratos`);
          onCerrar();
        } catch (e) {
          avisar(mensajeDe(e));
        }
      }}
    >
      Archivar
    </button>
  );
}

// ---------- un rato de juego (o de lo que pida minutos) ----------

const RAPIDOS = [30, 60, 90, 120];

export function HojaDeRato({ areaId, titulo, abierto, onCerrar }: { areaId: string; titulo: Titulo | null; abierto: boolean; onCerrar: () => void }) {
  return (
    <Hoja abierto={abierto} onCerrar={onCerrar} titulo={titulo ? `${titulo.nombre}: ¿cuánto jugaste?` : "Un rato"}>
      {titulo && <FormularioDeRato areaId={areaId} titulo={titulo} onCerrar={onCerrar} />}
    </Hoja>
  );
}

function FormularioDeRato({ areaId, titulo, onCerrar }: { areaId: string; titulo: Titulo; onCerrar: () => void }) {
  const [minutos, setMinutos] = useState("60");
  const [terminado, setTerminado] = useState(false);
  const { ocupado, error, enviar } = useEnvio(onCerrar);
  return (
    <form
      className="v-formulario"
      onSubmit={(e) =>
        enviar(e, async () => {
          const m = aEntero(minutos);
          if (m === undefined || m < 1 || m > 1440) throw new Error("Escribe los minutos (un número de 1 a 1440).");
          await escribir("ver.anotar_rato", { area: areaId, titulo: titulo.id, minutos: m, fecha: hoyLocal(), ...(terminado ? { terminado: true } : {}) });
          return terminado ? `¡Terminaste «${titulo.nombre}»!` : `${m} minutos de «${titulo.nombre}» anotados`;
        })
      }
    >
      <div className="v-rapidos" role="group" aria-label="Minutos comunes">
        {RAPIDOS.map((m) => (
          <button key={m} type="button" className={`boton${minutos === String(m) ? " pri" : ""}`} aria-pressed={minutos === String(m)} onClick={() => setMinutos(String(m))}>
            {m} min
          </button>
        ))}
      </div>
      <Campo etiqueta="Minutos" inputMode="numeric" value={minutos} onChange={(e) => setMinutos(e.target.value)} required />
      <label className="v-casilla">
        <input type="checkbox" checked={terminado} onChange={(e) => setTerminado(e.target.checked)} />
        <span>Ya lo terminé</span>
      </label>
      <Pie ocupado={ocupado} error={error} onCerrar={onCerrar} guardar="Anotar" />
    </form>
  );
}

// ---------- la lista de plataformas ----------

/** «Tus plataformas»: añadir, quitar y ordenar dónde ves o juegas. Quien define el área; una plataforma en uso no se quita. */
export function HojaDePlataformas({ abierto, onCerrar, ...resto }: { coleccion: string; version: number; lista: string[]; abierto: boolean; onCerrar: () => void }) {
  return (
    <Hoja abierto={abierto} onCerrar={onCerrar} titulo="Tus plataformas">
      <EditorDePlataformas {...resto} onCerrar={onCerrar} />
    </Hoja>
  );
}

function EditorDePlataformas({ coleccion, version, lista: actual, onCerrar }: { coleccion: string; version: number; lista: string[]; onCerrar: () => void }) {
  const avisar = useAviso();
  const [lista, setLista] = useState<string[]>([...actual]);
  const [nuevo, setNuevo] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mover = (i: number, d: number) =>
    setLista((l) => {
      const c = [...l];
      const [x] = c.splice(i, 1);
      c.splice(i + d, 0, x!);
      return c;
    });
  const poner = (e?: FormEvent) => {
    e?.preventDefault();
    const t = nuevo.replace(/\s+/g, " ").trim().slice(0, 40);
    if (!t || lista.some((l) => l.toLowerCase() === t.toLowerCase())) return;
    setLista([...lista, t]);
    setNuevo("");
  };
  async function guardar() {
    setOcupado(true);
    setError(null);
    try {
      await accion("nucleo.cambiar_opciones", { coleccion, campo: "plataforma", opciones: lista, version, motivo: "plataformas, desde Ver y jugar" });
      huboCambioDeVer();
      avisar("Plataformas guardadas");
      onCerrar();
    } catch (e) {
      setError(mensajeDe(e));
    } finally {
      setOcupado(false);
    }
  }
  return (
    <>
      <ul className="v-lugares">
        {lista.map((l, i) => (
          <li key={l} className="v-lugar">
            <span className="v-lugar-nombre">{l}</span>
            <div className="v-lugar-botones">
              <button type="button" className="boton" disabled={i === 0} aria-label={`Subir ${l}`} onClick={() => mover(i, -1)}>
                ↑
              </button>
              <button type="button" className="boton" disabled={i === lista.length - 1} aria-label={`Bajar ${l}`} onClick={() => mover(i, 1)}>
                ↓
              </button>
              <button type="button" className="boton" disabled={lista.length === 1} aria-label={`Quitar ${l}`} onClick={() => setLista(lista.filter((x) => x !== l))}>
                ×
              </button>
            </div>
          </li>
        ))}
      </ul>
      <form className="v-nueva" onSubmit={poner}>
        <Campo etiqueta="Otra plataforma" value={nuevo} onChange={(e) => setNuevo(e.target.value)} maxLength={40} autoComplete="off" />
        <button type="submit" className="boton" disabled={!nuevo.trim()}>
          Añadir plataforma
        </button>
      </form>
      {error && (
        <p role="alert" className="v-error">
          {error}
        </p>
      )}
      <div className="acciones">
        <button type="button" className="boton" onClick={onCerrar}>
          Cancelar
        </button>
        <button type="button" className="boton pri" disabled={lista.join("|") === actual.join("|") || ocupado} onClick={() => void guardar()}>
          Guardar plataformas
        </button>
      </div>
    </>
  );
}
