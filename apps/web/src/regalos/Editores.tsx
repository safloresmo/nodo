import { FECHA_FIJA, NOMBRE_DE_OCASION, OCASIONES, type Ocasion, diaDeAnioValido } from "@nodo/core";
import { type FormEvent, useRef, useState } from "react";
import { ErrorDeAccion, accion } from "../lib/api.ts";
import { leerEnlace, textoDeError } from "../lib/enlace.ts";
import { reducirFoto, vistaPrevia } from "../lib/fotoDeTicket.ts";
import { montoTexto } from "../lib/formato.ts";
import { PUNTOS } from "../lib/oculto.ts";
import { useOculto } from "../lib/useOculto.ts";
import { CasillaDeFinanzas, useFinanzas } from "../dinero/Casilla.tsx";
import { Cancelada, useDinero } from "../finanzas/dinero.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { ORDINALES_DE_AVISO, type IdeaLeida, type PersonaLeida, diaMes, diaMesCorto } from "./datos.ts";
import { huboCambioDeFoto } from "./Dibujo.tsx";

const mensajeDe = (e: unknown) => (e instanceof ErrorDeAccion ? (e.codigo === "no_disponible" ? "Sin conexión: esto necesita señal." : e.message) : "No se pudo. Inténtalo otra vez.");
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/** Sube o quita la foto de una persona o idea ya guardada. */
async function guardarFoto(ref: string, foto: Blob | null | "quitar"): Promise<string | null> {
  if (foto === null) return null;
  try {
    const r = foto === "quitar" ? await fetch(`/api/regalo-foto/${ref}`, { method: "DELETE", credentials: "same-origin" }) : await fetch(`/api/regalo-foto/${ref}`, { method: "POST", credentials: "same-origin", headers: { "content-type": foto.type }, body: foto });
    if (!r.ok && !(foto === "quitar" && r.status === 404)) return ((await r.json().catch(() => ({}))) as { error?: string }).error ?? "No se guardó la foto.";
    huboCambioDeFoto();
    return null;
  } catch {
    return "No se guardó la foto: no hay conexión con Nodo.";
  }
}

/** Elegir, ver y quitar la foto; no sube nada: quien lo usa la sube al guardar. */
function CampoDeFoto({ tiene, nombre, cambio, alCambiar }: { tiene: boolean; nombre: string; cambio: Blob | "quitar" | null; alCambiar: (c: Blob | "quitar" | null) => void }) {
  const entrada = useRef<HTMLInputElement>(null);
  const [vista, setVista] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function elegir(archivo: File | undefined) {
    if (!archivo) return;
    setError(null);
    try {
      const blob = await reducirFoto(archivo);
      setVista(await vistaPrevia(blob));
      alCambiar(blob);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo abrir esa imagen.");
    } finally {
      if (entrada.current) entrada.current.value = "";
    }
  }
  const hay = cambio === "quitar" ? false : cambio !== null || tiene;
  return (
    <div className="campo-foto">
      <span className="etiqueta">Foto, si quieres</span>
      <div className="campo-foto-fila">
        {vista && cambio !== "quitar" && <img src={vista} alt={`Foto nueva de ${nombre}`} />}
        <button type="button" className="boton" onClick={() => entrada.current?.click()}>
          {hay ? "Cambiar foto" : "Elegir foto"}
        </button>
        {hay && (
          <button type="button" className="boton texto" onClick={() => (setVista(null), alCambiar(tiene ? "quitar" : null))}>
            Quitar foto
          </button>
        )}
        <input ref={entrada} type="file" accept="image/*" hidden onChange={(e) => void elegir(e.target.files?.[0])} aria-label="Elegir una foto" />
      </div>
      <small className="gris">Solo la ves tú.</small>
      {error && (
        <small role="alert" className="error-texto">
          {error}
        </small>
      )}
    </div>
  );
}

interface FechaEditable {
  clave: number;
  tipo: Ocasion;
  etiqueta: string;
  mes: string;
  dia: string;
  anio: string;
}
let clave = 0;
const nuevaFecha = (tipo: Ocasion = "cumple"): FechaEditable => ({ clave: ++clave, tipo, etiqueta: "", mes: "", dia: "", anio: "" });

/** Añadir a alguien o cambiar sus datos y sus fechas. */
export function EditorDePersona({ persona, hoy, alCerrar, alGuardar, alQuitar }: { persona: PersonaLeida | null; hoy: string; alCerrar: () => void; alGuardar: (id: string) => void; alQuitar?: () => void }) {
  const oculto = useOculto();
  const [nombre, setNombre] = useState(persona?.nombre ?? "");
  const [relacion, setRelacion] = useState(persona?.relacion ?? "");
  const [gusta, setGusta] = useState(persona?.gusta ?? "");
  const [evitar, setEvitar] = useState(persona?.evitar ?? "");
  const [talla, setTalla] = useState(persona?.talla ?? "");
  const [foto, setFoto] = useState<Blob | "quitar" | null>(null);
  const [fechas, setFechas] = useState<FechaEditable[]>(() => (persona ? persona.fechas.map((f) => ({ clave: ++clave, tipo: f.tipo, etiqueta: f.etiqueta ?? "", mes: String(f.mes), dia: String(f.dia), anio: f.anio ? String(f.anio) : "" })) : [nuevaFecha()]));
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cambia = (k: number, parte: Partial<FechaEditable>) => setFechas((l) => l.map((f) => (f.clave === k ? { ...f, ...parte } : f)));

  async function guardar(ev: FormEvent) {
    ev.preventDefault();
    setError(null);
    if (!nombre.trim() && !persona) return setError("Dile cómo se llama.");
    const salida: Record<string, unknown>[] = [];
    for (const f of fechas) {
      const fija = FECHA_FIJA[f.tipo];
      if (!fija && (!f.mes || !f.dia)) return setError("Pon el día y el mes de cada fecha, o quítala.");
      if (!fija && !diaDeAnioValido(Number(f.mes), Number(f.dia))) return setError("Ese día no existe en ese mes.");
      if (f.tipo === "otro" && !f.etiqueta.trim()) return setError("Dile cómo se llama esa fecha.");
      if (f.anio && (Number(f.anio) < 1900 || Number(f.anio) > Number(hoy.slice(0, 4)))) return setError("El año no es válido.");
      salida.push({ tipo: f.tipo, ...(f.tipo === "otro" ? { etiqueta: f.etiqueta.trim() } : {}), ...(fija ? {} : { mes: Number(f.mes), dia: Number(f.dia) }), ...(f.anio && (f.tipo === "cumple" || f.tipo === "aniversario") ? { anio: Number(f.anio) } : {}) });
    }
    setOcupado(true);
    try {
      const r = await accion<{ persona: PersonaLeida }>("nucleo.guardar_persona_de_regalos", {
        ...(persona ? { persona: persona.id, version: persona.version } : {}),
        ...(nombre.trim() ? { nombre: nombre.trim() } : {}),
        relacion: relacion.trim() || null,
        gusta: gusta.trim() || null,
        evitar: evitar.trim() || null,
        talla: talla.trim() || null,
        fechas: salida,
      });
      const falla = await guardarFoto(r.persona.id, foto);
      if (falla) {
        setError(`Se guardó, pero ${falla.charAt(0).toLowerCase()}${falla.slice(1)}`);
        setOcupado(false);
        alGuardar(r.persona.id);
        return;
      }
      alGuardar(r.persona.id);
    } catch (e) {
      setError(mensajeDe(e));
      setOcupado(false);
    }
  }

  return (
    <Dialogo abierto onCerrar={alCerrar} titulo={persona ? "Cambiar datos" : "Añadir persona"} clase="ancha ficha-regalo" area="deseados">
      <form onSubmit={(e) => void guardar(e)} noValidate>
        <div className="reg-editor">
          <Campo etiqueta="Cómo se llama" value={oculto ? "" : nombre} placeholder={oculto ? PUNTOS : "Elena"} maxLength={60} onChange={(e) => setNombre(e.target.value)} autoFocus={!persona} />
          <Campo etiqueta="Quién es, si quieres" value={oculto ? "" : relacion} placeholder={oculto ? PUNTOS : "Tu hermana"} maxLength={40} onChange={(e) => setRelacion(e.target.value)} />
          <fieldset>
            <legend>Sus fechas</legend>
            {fechas.length === 0 && <p className="chica">Sin fechas todavía. Puedes añadirlas cuando quieras.</p>}
            <ul className="fechas-editor">
              {fechas.map((f) => {
                const fija = FECHA_FIJA[f.tipo];
                return (
                  <li key={f.clave}>
                    <Selector etiqueta="Qué es" value={f.tipo} onChange={(e) => cambia(f.clave, { tipo: e.target.value as Ocasion })}>
                      {OCASIONES.map((o) => (
                        <option key={o} value={o}>
                          {NOMBRE_DE_OCASION[o]}
                        </option>
                      ))}
                    </Selector>
                    {f.tipo === "otro" && <Campo etiqueta="Cómo se llama" value={f.etiqueta} maxLength={60} onChange={(e) => cambia(f.clave, { etiqueta: e.target.value })} />}
                    {fija ? (
                      <p className="fecha-fija">El {fija.dia} de {MESES[fija.mes - 1]}, todos los años.</p>
                    ) : (
                      <div className="fecha-campos">
                        <Campo etiqueta="Día" type="number" inputMode="numeric" min={1} max={31} value={f.dia} onChange={(e) => cambia(f.clave, { dia: e.target.value })} />
                        <Selector etiqueta="Mes" value={f.mes} onChange={(e) => cambia(f.clave, { mes: e.target.value })}>
                          <option value="">Elige</option>
                          {MESES.map((m, i) => (
                            <option key={m} value={i + 1}>
                              {m}
                            </option>
                          ))}
                        </Selector>
                        {(f.tipo === "cumple" || f.tipo === "aniversario") && <Campo etiqueta="Año, si quieres" type="number" inputMode="numeric" value={f.anio} placeholder={f.tipo === "cumple" ? "1997" : "2015"} onChange={(e) => cambia(f.clave, { anio: e.target.value })} ayuda={f.tipo === "cumple" ? "Con el año dice cuántos cumple." : "Con el año dice cuántos años van."} />}
                      </div>
                    )}
                    <button type="button" className="boton texto" onClick={() => setFechas((l) => l.filter((x) => x.clave !== f.clave))} aria-label={`Quitar la fecha: ${NOMBRE_DE_OCASION[f.tipo]}`}>
                      Quitar fecha
                    </button>
                  </li>
                );
              })}
            </ul>
            <button type="button" className="boton" onClick={() => setFechas((l) => [...l, nuevaFecha(l.some((f) => f.tipo === "cumple") ? "navidad" : "cumple")])} disabled={fechas.length >= 12}>
              Añadir fecha
            </button>
          </fieldset>
          <Campo etiqueta="Le gusta" value={oculto ? "" : gusta} placeholder={oculto ? PUNTOS : "Las plantas, el té"} maxLength={200} onChange={(e) => setGusta(e.target.value)} />
          <Campo etiqueta="Mejor no" value={oculto ? "" : evitar} placeholder={oculto ? PUNTOS : "Perfumes"} maxLength={200} onChange={(e) => setEvitar(e.target.value)} />
          <Campo etiqueta="Talla" value={oculto ? "" : talla} placeholder={oculto ? PUNTOS : "M, calza 24"} maxLength={80} onChange={(e) => setTalla(e.target.value)} />
          <CampoDeFoto tiene={persona?.foto ?? false} nombre={nombre || "la persona"} cambio={foto} alCambiar={setFoto} />
        </div>
        {error && (
          <p className="error-formulario" role="alert">
            {error}
          </p>
        )}
        <div className="acciones">
          {alQuitar && (
            <button type="button" className="boton texto" disabled={ocupado} onClick={alQuitar}>
              Quitar a esta persona
            </button>
          )}
          <button type="button" className="boton" onClick={alCerrar}>
            Cancelar
          </button>
          <button type="submit" className="boton pri" disabled={ocupado}>
            {ocupado ? "Guardando…" : persona ? "Guardar cambios" : "Guardar persona"}
          </button>
        </div>
      </form>
    </Dialogo>
  );
}

/** Guardar una idea (o cambiarla), también desde el enlace de una tienda. */
export function EditorDeIdea({ areaId, personas, persona, idea, alCerrar, alGuardar }: { areaId: string | null; personas: PersonaLeida[]; persona: PersonaLeida | null; idea: IdeaLeida | null; alCerrar: () => void; alGuardar: (personaId: string) => void }) {
  const oculto = useOculto();
  const [para, setPara] = useState(persona?.id ?? personas[0]?.id ?? "");
  const [enlace, setEnlace] = useState(idea?.enlace ?? "");
  const [nombre, setNombre] = useState(idea?.nombre ?? "");
  const [precio, setPrecio] = useState(idea?.precio ?? "");
  const [tienda, setTienda] = useState(idea?.tienda ?? "");
  const [nota, setNota] = useState(idea?.nota ?? "");
  const [objetivo, setObjetivo] = useState(idea?.objetivo ?? "");
  const [foto, setFoto] = useState<Blob | "quitar" | null>(null);
  const [leyendo, setLeyendo] = useState(false);
  const [aviso, setAviso] = useState<{ texto: string; error: boolean } | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Lo que dice la página se propone: solo llena lo que aún está vacío. */
  async function llenar(url: string) {
    if (!areaId || !/^https:\/\//i.test(url.trim())) return;
    setLeyendo(true);
    setAviso(null);
    try {
      const l = await leerEnlace(areaId, url);
      const p = l.propuesta;
      if (!l.bloqueado) {
        if (!nombre && p.titulo) setNombre(p.titulo);
        if (!precio && p.precio?.moneda === "MXN") setPrecio(p.precio.monto);
      }
      if (!tienda && p.sitio) setTienda(p.sitio);
      setAviso({ texto: l.bloqueado ? "La tienda no dejó leer la página. Escribe el nombre y el precio." : "Listo. Revisa el nombre y el precio.", error: false });
    } catch (e) {
      setAviso({ texto: `${textoDeError(e)} Escribe el nombre y el precio.`, error: true });
    } finally {
      setLeyendo(false);
    }
  }

  async function guardar(ev: FormEvent) {
    ev.preventDefault();
    setError(null);
    if (!para) return setError("Elige para quién es.");
    if (!nombre.trim() && !idea) return setError("Dile qué es.");
    setOcupado(true);
    try {
      const r = await accion<{ persona: PersonaLeida; idea: string }>("nucleo.guardar_idea_de_regalo", {
        ...(idea ? { idea: idea.id, version: idea.version } : { persona: para }),
        ...(nombre.trim() ? { nombre: nombre.trim() } : {}),
        enlace: enlace.trim() || null,
        ...(idea && idea.estado !== "idea" ? {} : { precio: precio.trim() || null, objetivo: objetivo.trim() || null }),
        tienda: tienda.trim() || null,
        nota: nota.trim() || null,
      });
      const falla = await guardarFoto(r.idea, foto);
      alGuardar(r.persona.id);
      if (falla) setError(`Se guardó, pero ${falla.charAt(0).toLowerCase()}${falla.slice(1)}`);
    } catch (e) {
      setError(mensajeDe(e));
      setOcupado(false);
    }
  }

  const bloqueada = idea !== null && idea.estado !== "idea";
  return (
    <Dialogo abierto onCerrar={alCerrar} titulo={idea ? "Cambiar la idea" : "Guardar una idea"} clase="ancha ficha-regalo" area="deseados">
      <form onSubmit={(e) => void guardar(e)} noValidate>
        <div className="reg-editor">
          {!idea && !persona && (
            <Selector etiqueta="Para quién" value={para} onChange={(e) => setPara(e.target.value)}>
              {personas.map((p) => (
                <option key={p.id} value={p.id}>
                  {oculto ? PUNTOS : p.nombre}
                </option>
              ))}
            </Selector>
          )}
          <div className="con-boton">
            <Campo
              etiqueta="Enlace de la tienda, si lo tienes"
              type="url"
              inputMode="url"
              autoCapitalize="none"
              value={enlace}
              maxLength={2000}
              placeholder="https://…"
              onChange={(e) => setEnlace(e.target.value)}
              onPaste={(e) => {
                const pegado = e.clipboardData.getData("text").trim();
                if (/^https:\/\//i.test(pegado) && !nombre) void llenar(pegado);
              }}
              ayuda="Con un enlace se llenan solos el nombre, el precio y la tienda."
            />
            <button type="button" className="boton" disabled={leyendo || !/^https:\/\//i.test(enlace.trim()) || !areaId} aria-busy={leyendo} onClick={() => void llenar(enlace)}>
              {leyendo ? "Leyendo…" : "Llenar"}
            </button>
          </div>
          <p className={`reg-nota${aviso?.error ? " error-texto" : ""}`} role="status">
            {aviso?.texto ?? ""}
          </p>
          <Campo etiqueta="Qué es" value={nombre} maxLength={80} placeholder="Tetera de barro" onChange={(e) => setNombre(e.target.value)} />
          {!bloqueada && (
            <div className="reg-dos">
              <Campo etiqueta="Precio" inputMode="decimal" value={precio} placeholder="600.00" onChange={(e) => setPrecio(e.target.value)} />
              <Campo etiqueta="Avísame si baja a" inputMode="decimal" value={objetivo} placeholder="500.00" onChange={(e) => setObjetivo(e.target.value)} ayuda="Tú anotas los precios; Nodo no revisa las tiendas." />
            </div>
          )}
          <Campo etiqueta="Tienda" value={tienda} maxLength={80} placeholder="Vivero El Patio" onChange={(e) => setTienda(e.target.value)} />
          <Campo etiqueta="Una nota" value={nota} maxLength={200} placeholder="La vio en la feria" onChange={(e) => setNota(e.target.value)} />
          <CampoDeFoto tiene={idea?.foto ?? false} nombre={nombre || "la idea"} cambio={foto} alCambiar={setFoto} />
        </div>
        {error && (
          <p className="error-formulario" role="alert">
            {error}
          </p>
        )}
        <div className="acciones">
          <button type="button" className="boton" onClick={alCerrar}>
            Cancelar
          </button>
          <button type="submit" className="boton pri" disabled={ocupado}>
            {ocupado ? "Guardando…" : idea ? "Guardar cambios" : "Guardar idea"}
          </button>
        </div>
      </form>
    </Dialogo>
  );
}

/** «Ya lo compré»: cuánto, cuándo y para qué fecha y, si la persona lo pidió, el gasto también en Finanzas, solo como «Regalo». */
export function HojaDeCompra({ areaId, idea, persona, hoy, alCerrar, alComprado }: { areaId: string; idea: IdeaLeida; persona: PersonaLeida; hoy: string; alCerrar: () => void; alComprado: (nueva: IdeaLeida | null) => void }) {
  const avisar = useAviso();
  const [pagado, setPagado] = useState(idea.precio ?? "");
  const [dia, setDia] = useState(hoy);
  // un regalo es privado: su enlace vive en su tabla y no en las conexiones de las áreas; de Finanzas usa la misma casilla
  const f = useFinanzas({ area: areaId, clave: "deseados" }, { omision: true, categoria: /^regalos?$/i });
  const [dinero, dialogo] = useDinero();
  const enCurso = useRef(false);
  const tipos = [...new Set(persona.fechas.map((x) => x.tipo))];
  const [ocasion, setOcasion] = useState<string>(persona.proxima?.tipo ?? "");
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // ya quedó comprado y falta el gasto en Finanzas (un intento que falló): se reintenta con su huella, sin repetirlo
  const [falta, setFalta] = useState<{ gasto: Gasto; idea: IdeaLeida } | null>(null);

  async function anotar(gasto: Gasto, nueva: IdeaLeida) {
    const { finanzas } = f.campo();
    if (!finanzas) return alComprado(nueva);
    try {
      const { area, cuenta, categoria, monto } = finanzas as { area: string; cuenta: string; categoria: string | null; monto?: string };
      const r = await dinero<{ renglon: string | null; repetido: boolean; movimiento: string }>("finanzas.registrar_movimiento", { area, cuenta, monto: monto ?? gasto.monto, concepto: gasto.concepto, clase: "gasto", fecha: gasto.fecha, huella: gasto.huella, ...(categoria ? { categoria } : {}), motivo: "compré un regalo" });
      // si ya estaba anotado (un intento que se quedó a medias), el renglón es el del alta de ese movimiento
      const renglon = r.renglon ?? (await accion<{ renglones: { renglon: string }[] }>("nucleo.ver_libro", { area, objetivo: r.movimiento, limite: 10 })).renglones.at(-1)?.renglon;
      if (renglon) await accion("nucleo.ligar_gasto_de_regalo", { idea: nueva.id, version: nueva.version, area, renglon });
      avisar(r.repetido ? "Comprado. Ese gasto ya estaba anotado" : `Comprado. También en Finanzas, con ${f.elegida?.nombre}`);
      alComprado(nueva);
    } catch (e) {
      setFalta({ gasto, idea: nueva });
      setError(e instanceof Cancelada ? "Quedó comprado, sin anotar en Finanzas." : `Quedó comprado, pero no en Finanzas. ${mensajeDe(e)}`);
    }
  }

  async function comprar(ev: FormEvent) {
    ev.preventDefault();
    if (!pagado.trim()) return setError("Pon cuánto pagaste.");
    if (enCurso.current) return;
    enCurso.current = true;
    setOcupado(true);
    setError(null);
    try {
      if (falta) await anotar(falta.gasto, falta.idea);
      else {
        const r = await accion<{ persona: PersonaLeida; gasto_sugerido: Gasto }>("nucleo.comprar_regalo", { idea: idea.id, version: idea.version, pagado: pagado.trim(), fecha: dia, ...(ocasion ? { ocasion } : {}) });
        const nueva = r.persona.ideas.find((i) => i.id === idea.id) ?? null;
        if (persona.anotar_gasto && f.si && nueva) await anotar(r.gasto_sugerido, nueva);
        else {
          avisar("Anotado como comprado");
          alComprado(nueva);
        }
      }
    } catch (e) {
      setError(mensajeDe(e));
    }
    setOcupado(false);
    enCurso.current = false;
  }

  const cerrar = () => (falta ? alComprado(falta.idea) : alCerrar());
  return (
    <Dialogo abierto onCerrar={cerrar} titulo="Ya lo compré" clase="ficha-regalo" area="deseados">
      <form onSubmit={(e) => void comprar(e)} noValidate>
        <div className="reg-editor">
          <p className="gris">{idea.nombre}</p>
          {!falta && (
            <>
              <Campo etiqueta="Cuánto pagaste" inputMode="decimal" value={pagado} onChange={(e) => setPagado(e.target.value)} placeholder="600.00" autoFocus />
              <Campo etiqueta="Qué día" type="date" value={dia} max={hoy} onChange={(e) => setDia(e.target.value)} />
            </>
          )}
          {!falta && tipos.length > 0 && (
            <Selector etiqueta="Para qué fecha" value={ocasion} onChange={(e) => setOcasion(e.target.value)}>
              {tipos.map((t) => {
                const x = persona.fechas.find((y) => y.tipo === t)!;
                return (
                  <option key={t} value={t}>
                    {x.tipo === "otro" ? x.texto : NOMBRE_DE_OCASION[t]} · {diaMesCorto(x.proxima)}
                  </option>
                );
              })}
              <option value="">Sin fecha</option>
            </Selector>
          )}
          {persona.anotar_gasto && f.hay && (
            <>
              <CasillaDeFinanzas f={f} area={areaId} />
              {f.si && <p className="chica">En Finanzas solo dirá «Regalo»: ni su nombre ni lo que es.</p>}
            </>
          )}
        </div>
        {error && (
          <p className="error-formulario" role="alert">
            {error}
          </p>
        )}
        <div className="acciones">
          <button type="button" className="boton" onClick={cerrar}>
            {falta ? "Dejarlo así" : "Cancelar"}
          </button>
          <button type="submit" className="boton pri" disabled={ocupado}>
            {ocupado ? "Guardando…" : falta ? "Anotar en Finanzas" : "Ya lo compré"}
          </button>
        </div>
      </form>
      {dialogo}
    </Dialogo>
  );
}

interface Gasto {
  concepto: string;
  monto: string;
  moneda: string;
  fecha: string;
  huella: string;
}

/** El precio de hoy y el aviso «Avísame si baja a…». */
export function HojaDePrecio({ idea, alCerrar, alGuardar }: { idea: IdeaLeida; alCerrar: () => void; alGuardar: () => void }) {
  const avisar = useAviso();
  const [precio, setPrecio] = useState("");
  const [tienda, setTienda] = useState(idea.tienda ?? "");
  const [objetivo, setObjetivo] = useState(idea.objetivo ?? "");
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function guardar(ev: FormEvent) {
    ev.preventDefault();
    setError(null);
    if (!precio.trim() && (objetivo.trim() || null) === idea.objetivo) return setError("Pon el precio de hoy o cambia tu aviso.");
    setOcupado(true);
    try {
      let version = idea.version;
      if (precio.trim()) {
        await accion("nucleo.anotar_precio_de_regalo", { idea: idea.id, version, precio: precio.trim(), ...(tienda.trim() ? { tienda: tienda.trim() } : {}) });
        version += 1;
      }
      if ((objetivo.trim() || null) !== idea.objetivo) await accion("nucleo.guardar_idea_de_regalo", { idea: idea.id, version, objetivo: objetivo.trim() || null });
      avisar("Guardado");
      alGuardar();
    } catch (e) {
      setError(mensajeDe(e));
      setOcupado(false);
    }
  }
  return (
    <Dialogo abierto onCerrar={alCerrar} titulo="Precio" clase="ficha-regalo" area="deseados">
      <form onSubmit={(e) => void guardar(e)} noValidate>
        <div className="reg-editor">
          <p className="gris">
            {idea.nombre}
            {idea.precio ? `, ahora ${montoTexto(idea.precio)}` : ""}
          </p>
          {idea.precios.length > 1 && (
            <ul className="precios-vistos" aria-label="Precios que has visto">
              {[...idea.precios].reverse().slice(0, 5).map((p) => (
                <li key={`${p.fecha}${p.tienda}`}>
                  <span>
                    {diaMes(p.fecha)}
                    {p.tienda ? `, ${p.tienda}` : ""}
                  </span>
                  <b>{montoTexto(p.precio)}</b>
                </li>
              ))}
            </ul>
          )}
          <Campo etiqueta="Precio de hoy" inputMode="decimal" value={precio} onChange={(e) => setPrecio(e.target.value)} placeholder={idea.precio ?? "0.00"} autoFocus />
          <Campo etiqueta="Tienda" value={tienda} maxLength={80} onChange={(e) => setTienda(e.target.value)} />
          <Campo etiqueta="Avísame si baja a" inputMode="decimal" value={objetivo} onChange={(e) => setObjetivo(e.target.value)} placeholder="500.00" ayuda="Tú anotas los precios; Nodo no revisa las tiendas. El aviso sale cuando el precio que anotes llegue a este." />
        </div>
        {error && (
          <p className="error-formulario" role="alert">
            {error}
          </p>
        )}
        <div className="acciones">
          <button type="button" className="boton" onClick={alCerrar}>
            Cancelar
          </button>
          <button type="submit" className="boton pri" disabled={ocupado}>
            {ocupado ? "Guardando…" : "Guardar"}
          </button>
        </div>
      </form>
    </Dialogo>
  );
}

/** El presupuesto de un año para una persona. */
export function HojaDePresupuesto({ persona, alCerrar, alGuardar }: { persona: PersonaLeida; alCerrar: () => void; alGuardar: () => void }) {
  const [monto, setMonto] = useState(persona.presupuesto.presupuesto ?? "");
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function guardar(ev: FormEvent, quitar = false) {
    ev.preventDefault();
    setOcupado(true);
    setError(null);
    try {
      await accion("nucleo.fijar_presupuesto_de_regalos", { persona: persona.id, anio: persona.presupuesto.anio, monto: quitar ? null : monto.trim() });
      alGuardar();
    } catch (e) {
      setError(mensajeDe(e));
      setOcupado(false);
    }
  }
  return (
    <Dialogo abierto onCerrar={alCerrar} titulo={`Presupuesto de ${persona.presupuesto.anio}`} clase="ficha-regalo" area="deseados">
      <form onSubmit={(e) => void guardar(e)} noValidate>
        <div className="reg-editor">
          <Campo etiqueta="Cuánto quieres gastar este año" inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value)} placeholder="1500.00" autoFocus ayuda="Se compara con lo que compras, no con las ideas. El año que viene empieza de cero con el mismo tope, y lo de este año se queda en su historia." />
        </div>
        {error && (
          <p className="error-formulario" role="alert">
            {error}
          </p>
        )}
        <div className="acciones">
          {persona.presupuesto.presupuesto !== null && (
            <button type="button" className="boton texto" disabled={ocupado} onClick={(e) => void guardar(e, true)}>
              Quitar presupuesto
            </button>
          )}
          <button type="button" className="boton" onClick={alCerrar}>
            Cancelar
          </button>
          <button type="submit" className="boton pri" disabled={ocupado || !monto.trim()}>
            Guardar
          </button>
        </div>
      </form>
    </Dialogo>
  );
}

export { ORDINALES_DE_AVISO };
