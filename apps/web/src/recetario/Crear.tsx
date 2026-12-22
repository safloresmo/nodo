import { LIMITES_RECETA as L, dividirIngredientes, dividirPasos, entenderReceta, esEnlaceHttps, ingredienteEscrito, ingredienteTexto, revisarReceta } from "@nodo/core";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { type RecetaDeEnlace, leerEnlace, textoDeError } from "../lib/enlace.ts";
import { useYo } from "../sesion/SesionProvider.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { Cargando, ErrorCarga } from "../ui/Estados.tsx";
import { BORRADOR_VACIO, type Borrador, borrarBorrador, conContenido, deReceta, guardarBorrador, leerBorrador } from "./borrador.ts";
import { DIFICULTADES, TIPOS, minutosTexto, rutas } from "./datos.ts";
import type { Receta } from "./tipos.ts";

const PASOS = ["Lo básico", "Ingredientes", "Pasos"] as const;
const TIEMPOS = [10, 20, 30, 45, 60];

/** Crear una receta (con borrador en este dispositivo) o, con `id`, editarla con todo cargado. */
export function Crear({ area, id }: { area: string; id?: string }) {
  const yo = useYo();
  const lectura = useAccion<Receta>(id ? "recetario.ver_receta" : null, { receta: id });
  const [borrador] = useState(() => (id ? null : leerBorrador(yo.usuario)));
  const [oferta, setOferta] = useState(!!borrador && conContenido(borrador));
  const [inicial, setInicial] = useState<Borrador | null>(null);
  if (id && lectura.error) return <ErrorCarga que="la receta" error={lectura.error} reintentar={lectura.recargar} />;
  if (id && !lectura.datos) return <Cargando que="la receta" />;
  if (oferta)
    return (
      <section className="rec-oferta" aria-labelledby="rec-oferta">
        <h2 id="rec-oferta">Tienes una receta a medias</h2>
        <p className="gris">«{borrador!.nombre.trim() || "Sin nombre"}» se guardó en este dispositivo. La foto no se guarda en el borrador: tendrás que elegirla otra vez.</p>
        <div className="acciones">
          <button type="button" className="boton" onClick={() => (borrarBorrador(yo.usuario), setInicial(BORRADOR_VACIO), setOferta(false))}>
            Empezar de nuevo
          </button>
          <button type="button" className="boton pri" onClick={() => (setInicial(borrador), setOferta(false))}>
            Seguir con tu borrador
          </button>
        </div>
      </section>
    );
  return <Armador area={area} id={id} receta={lectura.datos} inicial={inicial ?? (lectura.datos ? deReceta(lectura.datos) : BORRADOR_VACIO)} />;
}

type Errores = Partial<Record<"nombre" | "tiempo" | "etiquetas" | "cocina" | "fuente" | "url" | "licencia" | "foto" | "ings" | "pasos", string>>;
const PASO_DE: Record<keyof Errores, 0 | 1 | 2> = { nombre: 0, tiempo: 0, etiquetas: 0, cocina: 0, fuente: 0, url: 0, licencia: 0, foto: 0, ings: 1, pasos: 2 };

function revisar(b: Borrador, archivo: File | null): Errores {
  const e: Errores = {};
  const etiquetas = b.etiquetas.split(",").map((x) => x.trim()).filter(Boolean);
  if (!b.nombre.trim()) e.nombre = "Escribe el nombre de la receta.";
  else if (b.nombre.trim().length > L.nombre) e.nombre = `El nombre pasa de ${L.nombre} letras.`;
  if (b.prep < 0 || b.prep > 1440 || b.coc < 0 || b.coc > 1440) e.tiempo = "El tiempo va de 0 a 1440 minutos.";
  if (etiquetas.length > 12 || etiquetas.some((x) => x.length > 40)) e.etiquetas = "Hasta 12 etiquetas de 40 letras.";
  if (b.cocina.trim().length > 60) e.cocina = "El tipo de cocina pasa de 60 letras.";
  if (!b.fuente.trim() && (b.fuenteUrl.trim() || b.licencia.trim())) e.fuente = "Escribe el nombre de la fuente, o quita el enlace y la licencia.";
  if (b.fuente.trim().length > 120) e.fuente = "La fuente pasa de 120 letras.";
  if (b.fuenteUrl.trim() && !esEnlaceHttps(b.fuenteUrl.trim())) e.url = "El enlace debe ser una dirección https://";
  else if (b.fuenteUrl.trim().length > 500) e.url = "El enlace pasa de 500 letras.";
  if (b.licencia.trim().length > 60) e.licencia = "La licencia pasa de 60 letras.";
  if (b.fotoUrl.trim() && !archivo && !esEnlaceHttps(b.fotoUrl.trim())) e.foto = "La dirección de la foto debe empezar con https://";
  if (!b.ings.length) e.ings = "Añade al menos un ingrediente.";
  else if (b.ings.length > L.ingredientes) e.ings = `Hay ${b.ings.length} ingredientes y caben ${L.ingredientes}.`;
  else if (b.ings.some((i) => i.nombre.length > L.nombre || (i.unidad?.length ?? 0) > L.unidad)) e.ings = `Un ingrediente pasa de ${L.nombre} letras: acórtalo.`;
  if (!b.pasos.length) e.pasos = "Añade al menos un paso.";
  else if (b.pasos.length > L.pasos) e.pasos = `Hay ${b.pasos.length} pasos y caben ${L.pasos}.`;
  else if (b.pasos.some((p) => p.length > L.paso)) e.pasos = `Un paso pasa de ${L.paso} letras: pártelo en dos.`;
  return e;
}

/** «Pega el enlace de una receta»: llena el formulario con lo que la página trae; nada se guarda hasta que la persona lo hace. */
function DesdeEnlace({ area, alLeer }: { area: string; alLeer: (r: RecetaDeEnlace) => void }) {
  const [enlace, setEnlace] = useState("");
  const [leyendo, setLeyendo] = useState(false);
  const [aviso, setAviso] = useState<{ texto: string; error: boolean } | null>(null);

  async function leer() {
    const e = enlace.trim();
    if (!esEnlaceHttps(e)) return setAviso({ texto: "Pega la dirección completa de la página, con https://", error: true });
    setLeyendo(true);
    setAviso(null);
    try {
      const l = await leerEnlace(area, e);
      if (l.receta) {
        alLeer(l.receta);
        setAviso({ texto: "Listo. Revisa los datos y guarda cuando estén bien.", error: false });
      } else setAviso({ texto: l.bloqueado ? "El sitio no dejó leer la página. Escribe la receta a mano." : "Esa página no trae una receta que se pueda leer. Escríbela a mano.", error: true });
    } catch (err) {
      setAviso({ texto: textoDeError(err), error: true });
    }
    setLeyendo(false);
  }

  return (
    <div className="rec-enlace">
      <Campo
        etiqueta="Pega el enlace de una receta"
        type="url"
        inputMode="url"
        value={enlace}
        onChange={(e) => setEnlace(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), void leer())}
        placeholder="https://"
        maxLength={2000}
        error={aviso?.error ? aviso.texto : null}
        ayuda="Traemos el nombre, los ingredientes y los pasos; la foto no. Tú revisas y guardas."
      />
      <button type="button" className="boton" disabled={leyendo || !enlace.trim()} onClick={() => void leer()}>
        {leyendo ? "Leyendo…" : "Leer receta"}
      </button>
      {aviso && !aviso.error && (
        <p className="gris" role="status">
          {aviso.texto}
        </p>
      )}
    </div>
  );
}

function Armador({ area, id, receta, inicial }: { area: string; id?: string; receta?: Receta; inicial: Borrador }) {
  const yo = useYo();
  const avisar = useAviso();
  const [, irA] = useLocation();
  const [b, setB] = useState<Borrador>(inicial);
  const [archivo, setArchivo] = useState<File | null>(null);
  const [miniatura, setMiniatura] = useState<string | null>(null);
  const [errores, setErrores] = useState<Errores>({});
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [pegando, setPegando] = useState(false);
  const [masAbierto, setMasAbierto] = useState(() => !!(inicial.fuente || inicial.cocina || inicial.etiquetas || inicial.fuenteUrl));
  const enCurso = useRef(false);
  // añade lo escrito en el campo abierto que aún no se pulsó «Añadir»; false si no se pudo
  const pendiente = useRef<(() => Partial<Borrador> | false) | null>(null);
  const arriba = useRef<HTMLHeadingElement>(null);
  const poner = (p: Partial<Borrador>) => (setErrores({}), setB((x) => ({ ...x, ...p })));
  const r = rutas(area);

  // el borrador se guarda al escribir; al editar no hay borrador
  useEffect(() => {
    if (id) return;
    const t = setTimeout(() => (conContenido(b) ? guardarBorrador(yo.usuario, b) : borrarBorrador(yo.usuario)), 300);
    return () => clearTimeout(t);
  }, [b, id, yo.usuario]);

  useEffect(() => {
    if (!archivo) return setMiniatura(null);
    // la política de contenido solo deja imágenes del propio servidor o data:, no blob:
    let vivo = true;
    const lector = new FileReader();
    lector.onload = () => vivo && setMiniatura(String(lector.result));
    lector.readAsDataURL(archivo);
    return () => void (vivo = false);
  }, [archivo]);

  useEffect(() => arriba.current?.focus(), [b.paso]);

  const total = b.prep + b.coc;
  const ponerTotal = (t: number) => (b.prep <= t ? poner({ coc: t - b.prep }) : poner({ prep: 0, coc: t }));
  const ir = (p: 0 | 1 | 2) => (setError(null), setB((x) => ({ ...x, paso: p })));
  const hayFoto = !!(archivo || (receta?.con_foto && !b.fotoUrl));
  const num = (s: string) => Math.max(0, Math.round(Number(s.replace(",", "."))) || 0);

  /** El borrador con lo que quedó escrito sin añadir, o null si ese texto no cabe (su campo ya dice por qué). */
  function completo(): Borrador | null {
    const p = pendiente.current?.() ?? {};
    return p ? { ...b, ...p } : null;
  }
  const cambiarA = (p: 0 | 1 | 2) => completo() && ir(p);

  function siguiente() {
    const b = completo();
    if (!b) return;
    const e = revisar(b, archivo);
    const aqui = (Object.keys(e) as (keyof Errores)[]).filter((k) => PASO_DE[k] === b.paso);
    setErrores(e);
    if (aqui.length) {
      if (b.paso === 0 && (e.fuente || e.url || e.etiquetas || e.cocina || e.licencia || e.tiempo)) setMasAbierto(true);
      return;
    }
    ir((b.paso + 1) as 1 | 2);
  }

  async function publicar() {
    if (enCurso.current) return;
    const b = completo();
    if (!b) return;
    const e = revisar(b, archivo);
    setErrores(e);
    const primero = (Object.keys(e) as (keyof Errores)[]).map((k) => PASO_DE[k]).sort()[0];
    if (primero !== undefined) {
      if (e.fuente || e.url || e.etiquetas || e.cocina || e.licencia || e.tiempo) setMasAbierto(true);
      return ir(primero);
    }
    enCurso.current = true;
    setOcupado(true);
    setError(null);
    try {
      const campos = {
        nombre: b.nombre.trim(),
        tipo_comida: b.tipo,
        cocina: b.cocina.trim() || null,
        dificultad: b.dificultad,
        porciones: b.porciones,
        minutos_preparacion: b.prep,
        minutos_coccion: b.coc,
        etiquetas: b.etiquetas.split(",").map((x) => x.trim()).filter(Boolean),
        ingredientes: b.ings.map(({ cantidad, unidad, nombre }) => ({ cantidad, unidad, nombre })),
        pasos: b.pasos,
        fuente_nombre: b.fuente.trim() || null,
        fuente_url: b.fuenteUrl.trim() || null,
        fuente_licencia: b.licencia.trim() || null,
        ...(b.fotoUrl.trim() && !archivo ? { foto_url: b.fotoUrl.trim() } : {}),
      };
      const x = id ? await accion<{ id: string }>("recetario.cambiar_receta", { receta: id, version: receta!.version, ...campos }) : await accion<{ id: string }>("recetario.subir_receta", campos);
      borrarBorrador(yo.usuario);
      if (archivo) {
        const f = await fetch(`/api/receta/${x.id}/foto`, { method: "POST", credentials: "same-origin", headers: { "content-type": archivo.type || "application/octet-stream" }, body: archivo });
        if (!f.ok) avisar(((await f.json().catch(() => null)) as { error?: string } | null)?.error ?? "La receta se guardó, pero la foto no se pudo subir.");
      } else if (b.fotoUrl.trim()) avisar("La foto se está descargando: aparecerá en unos momentos.");
      irA(r.ficha(x.id), { replace: true });
    } catch (err) {
      setError(err instanceof ErrorDeAccion ? err.message : "No se pudo guardar la receta.");
      enCurso.current = false;
      setOcupado(false);
    }
  }

  function aplicarPegada(t: ReturnType<typeof entenderReceta>) {
    poner({
      ...(t.nombre ? { nombre: t.nombre } : {}),
      ...(t.porciones ? { porciones: t.porciones } : {}),
      ...(t.minutos_preparacion != null || t.minutos_coccion != null ? { prep: t.minutos_preparacion ?? 0, coc: t.minutos_coccion ?? 0 } : {}),
      ...(t.ingredientes.length ? { ings: t.ingredientes } : {}),
      ...(t.pasos.length ? { pasos: t.pasos } : {}),
      paso: 0,
    });
    setErrores({});
    setPegando(false);
  }

  function aplicarEnlace(t: RecetaDeEnlace) {
    poner({
      ...(t.nombre ? { nombre: t.nombre } : {}),
      ...(t.porciones ? { porciones: t.porciones } : {}),
      ...(t.minutos_preparacion != null || t.minutos_coccion != null ? { prep: t.minutos_preparacion ?? 0, coc: t.minutos_coccion ?? 0 } : {}),
      ...(t.ingredientes.length ? { ings: t.ingredientes } : {}),
      ...(t.pasos.length ? { pasos: t.pasos } : {}),
      // la página queda como fuente: la receta es de su sitio
      ...(t.fuente_url && t.sitio ? { fuente: t.sitio, fuenteUrl: t.fuente_url } : {}),
      paso: 0,
    });
    if (t.fuente_url) setMasAbierto(true);
  }

  return (
    <form className="rec-armador" noValidate onSubmit={(ev) => ev.preventDefault()}>
      <div className="rec-cab-armador">
        <h2 ref={arriba} tabIndex={-1}>
          {id ? "Editar receta" : "Crear una receta"}
        </h2>
        <button type="button" className="boton" onClick={() => setPegando(true)}>
          Pegar una receta completa
        </button>
      </div>
      {!id && <p className="gris rec-nota">Tu borrador se guarda solo en este dispositivo.</p>}
      <ol className="rec-avance" aria-label="Avance">
        {PASOS.map((t, n) => (
          <li key={t} aria-current={b.paso === n ? "step" : undefined} data-hecho={n < b.paso || undefined}>
            <button type="button" onClick={() => cambiarA(n as 0 | 1 | 2)}>
              <span className="rec-avance-n" aria-hidden="true">
                {n + 1}
              </span>{" "}
              {t}
            </button>
          </li>
        ))}
      </ol>
      <p className="solo-lectores" role="status">
        Paso {b.paso + 1} de 3: {PASOS[b.paso]}
      </p>

      {b.paso === 0 && (
        <div className="rec-paso-caja">
          {!id && <DesdeEnlace area={area} alLeer={aplicarEnlace} />}
          <div className="rec-foto-campo">
            <input id="rec-archivo" className="solo-lectores" type="file" accept="image/*" onChange={(e) => {
                const f = e.target.files?.[0] ?? null;
                setArchivo(f);
                e.target.value = "";
              }} />
            {miniatura || (receta?.con_foto && !archivo) ? <img src={miniatura ?? `/api/receta/${receta!.id}/foto?v=${receta!.version}`} alt="Foto de la receta" /> : null}
            <div className="rec-foto-botones">
              <button type="button" className={hayFoto ? "boton" : "boton rec-foto-grande"} onClick={() => document.getElementById("rec-archivo")?.click()}>
                {hayFoto ? "Cambiar foto" : "Añadir una foto"}
              </button>
              {archivo && (
                <button type="button" className="boton" onClick={() => setArchivo(null)}>
                  Quitar foto
                </button>
              )}
            </div>
            <details className="rec-plegado" open={!!b.fotoUrl || undefined}>
              <summary>O pegar una dirección de foto</summary>
              <Campo etiqueta="Dirección https" type="url" value={b.fotoUrl} onChange={(e) => poner({ fotoUrl: e.target.value })} disabled={!!archivo} maxLength={2000} error={errores.foto} ayuda="Se descarga en segundo plano." />
            </details>
          </div>
          <Campo etiqueta="Nombre" value={b.nombre} onChange={(e) => poner({ nombre: e.target.value })} error={errores.nombre} autoComplete="off" />
          <div className="rec-grupo" role="group" aria-label="Tipo de comida">
            <span className="rec-grupo-t">Tipo de comida</span>
            <div className="rec-chips rec-chips-wrap">
              {TIPOS.map(([k, t]) => (
                <button key={k} type="button" aria-pressed={b.tipo === k} onClick={() => poner({ tipo: k })}>
                  {t}
                </button>
              ))}
            </div>
          </div>
          <div className="rec-grupo" role="group" aria-label="Porciones">
            <span className="rec-grupo-t">Porciones</span>
            <div className="rec-contador">
              <button type="button" className="boton" aria-label="Una porción menos" disabled={b.porciones <= 1} onClick={() => poner({ porciones: b.porciones - 1 })}>
                −
              </button>
              <output aria-live="polite">{b.porciones}</output>
              <button type="button" className="boton" aria-label="Una porción más" disabled={b.porciones >= 100} onClick={() => poner({ porciones: b.porciones + 1 })}>
                +
              </button>
            </div>
          </div>
          <div className="rec-grupo" role="group" aria-label="Tiempo total">
            <span className="rec-grupo-t">Tiempo total{total > 0 && <span className="gris"> · {minutosTexto(total)}</span>}</span>
            <div className="rec-chips rec-chips-wrap">
              {TIEMPOS.map((t) => (
                <button key={t} type="button" aria-pressed={total === t} onClick={() => ponerTotal(t)}>
                  {t} min
                </button>
              ))}
              <button type="button" aria-pressed={total > 0 && !TIEMPOS.includes(total)} onClick={() => document.getElementById("rec-otro")?.focus()}>
                Otro
              </button>
            </div>
            <Campo id="rec-otro" etiqueta="Otro tiempo (minutos)" type="number" inputMode="numeric" min={0} max={1440} value={total || ""} onChange={(e) => poner({ prep: 0, coc: num(e.target.value) })} error={errores.tiempo} />
          </div>
          <details className="rec-plegado" open={masAbierto} onToggle={(e) => setMasAbierto(e.currentTarget.open)}>
            <summary>Más detalles</summary>
            <div className="rec-mas-campos">
              <Selector etiqueta="Dificultad" value={b.dificultad} onChange={(e) => poner({ dificultad: e.target.value })}>
                {DIFICULTADES.map(([k, t]) => (
                  <option key={k} value={k}>
                    {t}
                  </option>
                ))}
              </Selector>
              <Campo etiqueta="Tipo de cocina" value={b.cocina} onChange={(e) => poner({ cocina: e.target.value })} placeholder="mexicana, italiana…" error={errores.cocina} />
              <Campo etiqueta="Etiquetas" value={b.etiquetas} onChange={(e) => poner({ etiquetas: e.target.value })} ayuda="Separadas por comas; hasta 12." error={errores.etiquetas} />
              <div className="rec-form-dos">
                <Campo etiqueta="Preparación (min)" type="number" inputMode="numeric" min={0} max={1440} value={b.prep} onChange={(e) => poner({ prep: num(e.target.value) })} />
                <Campo etiqueta="Cocción (min)" type="number" inputMode="numeric" min={0} max={1440} value={b.coc} onChange={(e) => poner({ coc: num(e.target.value) })} />
              </div>
              <p className="rec-subtitulo">¿De dónde salió?</p>
              <Campo etiqueta="Fuente" value={b.fuente} onChange={(e) => poner({ fuente: e.target.value })} error={errores.fuente} ayuda="El sitio, libro o persona de quien tomaste la receta." />
              <Campo etiqueta="Enlace a la receta" type="url" value={b.fuenteUrl} onChange={(e) => poner({ fuenteUrl: e.target.value })} placeholder="https://" error={errores.url} />
              <Campo etiqueta="Licencia" value={b.licencia} onChange={(e) => poner({ licencia: e.target.value })} placeholder="CC BY 4.0" error={errores.licencia} />
            </div>
          </details>
        </div>
      )}

      {b.paso === 1 && (
        <div className="rec-paso-caja">
          <ListaEditable
            titulo="Ingredientes"
            items={b.ings}
            texto={(i) => ingredienteTexto(i)}
            escrito={ingredienteEscrito}
            etiqueta="Añadir un ingrediente"
            placeholder="2 tazas de arroz"
            ayuda="Escribe «2 tazas de arroz» y pulsa Enter. También puedes pegar la lista."
            max={L.ingredientes}
            maxTexto={L.nombre}
            error={errores.ings}
            separar={(t) => dividirIngredientes(t)}
            alCambiar={(ings) => poner({ ings })}
            alSalir={(f) => void (pendiente.current = f && (() => { const ings = f(); return ings && { ings }; }))}
          />
        </div>
      )}

      {b.paso === 2 && (
        <div className="rec-paso-caja">
          <ListaEditable
            titulo="Pasos"
            numerada
            items={b.pasos}
            texto={(p) => p}
            escrito={(p) => p}
            etiqueta="Añadir un paso"
            placeholder="Cuece el arroz 20 minutos."
            ayuda="Enter añade el paso; Mayús + Enter es un renglón nuevo. También puedes pegar varios."
            max={L.pasos}
            maxTexto={L.paso}
            multilinea
            error={errores.pasos}
            separar={(t) => dividirPasos(t)}
            alCambiar={(pasos) => poner({ pasos })}
            alSalir={(f) => void (pendiente.current = f && (() => { const pasos = f(); return pasos && { pasos }; }))}
          />
          <Vista b={b} hayFoto={hayFoto} />
          <p className="gris">La receta la verá quien tenga el Recetario.</p>
          {error && (
            <p className="error-formulario" role="alert">
              {error}
            </p>
          )}
        </div>
      )}

      <div className="rec-pie-armador">
        {b.paso > 0 ? (
          <button type="button" className="boton" onClick={() => cambiarA((b.paso - 1) as 0 | 1)}>
            Atrás
          </button>
        ) : (
          <Link href={id ? r.ficha(id) : r.recetas} className="boton enlace-boton">
            Cancelar
          </Link>
        )}
        {b.paso < 2 ? (
          <button type="button" className="boton pri" onClick={siguiente}>
            Siguiente
          </button>
        ) : (
          <button type="button" className="boton pri" disabled={ocupado} onClick={() => void publicar()}>
            {id ? "Guardar cambios" : "Publicar"}
          </button>
        )}
      </div>

      <Dialogo abierto={pegando} onCerrar={() => setPegando(false)} titulo="Pegar una receta completa">
        <Pegar alEntender={aplicarPegada} cerrar={() => setPegando(false)} hayAlgo={conContenido(b)} />
      </Dialogo>
    </form>
  );
}

const lista = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} y ${xs.at(-1)}` : xs[0]);

function Vista({ b, hayFoto }: { b: Borrador; hayFoto: boolean }) {
  const { faltan, vacios } = revisarReceta({ ingredientes: b.ings, pasos: b.pasos, cocina: b.cocina, minutos_preparacion: b.prep, minutos_coccion: b.coc, con_foto: hayFoto });
  const datos = [b.prep + b.coc > 0 ? minutosTexto(b.prep + b.coc) : null, `${b.porciones} ${b.porciones === 1 ? "porción" : "porciones"}`, TIPOS.find(([k]) => k === b.tipo)?.[1]].filter(Boolean).join(" · ");
  return (
    <section className="rec-vista" aria-labelledby="rec-vista">
      <h3 id="rec-vista">Así se verá</h3>
      <p className="rec-vista-nombre">{b.nombre.trim() || "Sin nombre"}</p>
      <p className="gris">{datos}</p>
      <ul>
        {b.ings.map((i, n) => (
          <li key={n}>{ingredienteTexto(i)}</li>
        ))}
      </ul>
      {b.fuente.trim() && <p className="gris">Fuente: {b.fuente.trim()}</p>}
      {(faltan.length > 0 || vacios.length > 0) && (
        <p className="gris rec-revision">
          {faltan.length > 0 && <>Los pasos mencionan {lista(faltan)} y no están en los ingredientes. Si ya los tienes en cuenta, déjalo así. </>}
          {vacios.length > 0 && <>Sin {lista(vacios)}: puedes guardar igual.</>}
        </p>
      )}
    </section>
  );
}

/** Una lista de renglones (ingredientes o pasos): se añade escribiendo o pegando, se toca uno para corregirlo o quitarlo y se sube o baja con botones. */
function ListaEditable<T extends { nombre: string } | string>({ titulo, items, texto, escrito, etiqueta, placeholder, ayuda, max, maxTexto, numerada, multilinea, error, separar, alCambiar, alSalir }: {
  titulo: string;
  items: T[];
  texto: (i: T) => string;
  escrito: (i: T) => string;
  etiqueta: string;
  placeholder: string;
  ayuda: string;
  max: number;
  maxTexto: number;
  numerada?: boolean;
  multilinea?: boolean;
  error?: string;
  separar: (t: string) => T[];
  alCambiar: (items: T[]) => void;
  /** Entrega cómo añadir lo que quede escrito antes de cambiar de paso; null al desmontar. */
  alSalir: (f: (() => T[] | false) | null) => void;
}) {
  const [entrada, setEntrada] = useState("");
  const [editando, setEditando] = useState<number | null>(null);
  const [edicion, setEdicion] = useState("");
  const [mensaje, setMensaje] = useState<string | null>(null);
  const campo = useRef<HTMLTextAreaElement>(null);
  const largo = (i: T) => (typeof i === "string" ? i.length : i.nombre.length);

  // lo escrito a mano es un solo renglón (Mayús + Enter lo parte en líneas dentro del mismo); lo pegado se parte por líneas
  const unir = (t: string) => t.replace(/\s*\r?\n\s*/g, " ").trim();
  function anadir(t: string, pegado = false): T[] | false {
    const nuevos = separar(pegado ? t : unir(t));
    if (!nuevos.length) return items;
    const falla = (m: string): false => (setMensaje(m), false);
    if (items.length + nuevos.length > max) return falla(`Caben ${max} y ya hay ${items.length}: este texto trae ${nuevos.length}. No se añadió nada.`);
    const largos = nuevos.filter((i) => largo(i) > maxTexto).length;
    if (largos) return falla(`${largos === 1 ? "Un renglón pasa" : `${largos} renglones pasan`} de ${maxTexto} letras. No se añadió nada.`);
    setMensaje(null);
    const todos = [...items, ...nuevos];
    alCambiar(todos);
    setEntrada("");
    campo.current?.focus();
    return todos;
  }
  useEffect(() => {
    alSalir(() => anadir(entrada));
    return () => alSalir(null);
  });
  function guardarEdicion(n: number) {
    if (edicion.trim() === escrito(items[n]!).trim()) return setEditando(null);
    const nuevo = separar(unir(edicion))[0];
    if (!nuevo) return setMensaje("Escribe algo, o quita el renglón.");
    if (largo(nuevo) > maxTexto) return setMensaje(`Pasa de ${maxTexto} letras.`);
    setMensaje(null);
    alCambiar(items.map((x, i) => (i === n ? nuevo : x)));
    setEditando(null);
  }
  const mover = (n: number, d: -1 | 1) => {
    const c = [...items];
    [c[n], c[n + d]] = [c[n + d]!, c[n]!];
    alCambiar(c);
  };

  const Lista = numerada ? "ol" : "ul";
  return (
    <section className="rec-lista-editable" aria-labelledby={`rec-${titulo}`}>
      <h3 id={`rec-${titulo}`}>
        {titulo} <span className="gris">({items.length})</span>
      </h3>
      {items.length > 0 && (
        <Lista className="rec-renglones-lista">
          {items.map((it, n) => (
            <li key={n}>
              {editando === n ? (
                <div className="rec-edicion">
                  <textarea
                    aria-label={`Corregir: ${texto(it)}`}
                    value={edicion}
                    rows={multilinea ? 3 : 1}
                    autoFocus
                    onChange={(e) => setEdicion(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) (e.preventDefault(), guardarEdicion(n));
                      if (e.key === "Escape") (e.stopPropagation(), setEditando(null));
                    }}
                  />
                  <div className="rec-edicion-botones">
                    <button type="button" className="boton" onClick={() => guardarEdicion(n)}>
                      Guardar
                    </button>
                    <button type="button" className="boton" onClick={() => (alCambiar(items.filter((_, i) => i !== n)), setEditando(null))}>
                      Quitar
                    </button>
                    <button type="button" className="boton" onClick={() => setEditando(null)}>
                      Cancelar
                    </button>
                  </div>
                </div>
              ) : (
                <div className="rec-renglon-fila">
                  <button type="button" className="rec-renglon-texto" aria-label={`Corregir o quitar: ${texto(it)}`} onClick={() => (setEdicion(escrito(it)), setEditando(n), setMensaje(null))}>
                    {texto(it)}
                  </button>
                  <button type="button" className="boton" aria-label={`Subir: ${texto(it).slice(0, 40)}`} disabled={n === 0} onClick={() => mover(n, -1)}>
                    ↑
                  </button>
                  <button type="button" className="boton" aria-label={`Bajar: ${texto(it).slice(0, 40)}`} disabled={n === items.length - 1} onClick={() => mover(n, 1)}>
                    ↓
                  </button>
                </div>
              )}
            </li>
          ))}
        </Lista>
      )}
      <label className="campo rec-entrada">
        <span>{etiqueta}</span>
        <textarea
          ref={campo}
          rows={multilinea ? 2 : 1}
          value={entrada}
          placeholder={placeholder}
          enterKeyHint="done"
          onChange={(e) => (setEntrada(e.target.value), setMensaje(null))}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) (e.preventDefault(), anadir(entrada));
          }}
          onPaste={(e) => {
            const t = e.clipboardData.getData("text");
            if (/\r?\n/.test(t.trim())) (e.preventDefault(), anadir(t, true));
          }}
        />
        <small>{ayuda}</small>
      </label>
      <button type="button" className="boton" disabled={!entrada.trim()} onClick={() => anadir(entrada)}>
        Añadir
      </button>
      {[mensaje, error].filter(Boolean).map((m) => (
        <p key={m} className="error-formulario" role="alert">
          {m}
        </p>
      ))}
    </section>
  );
}

function Pegar({ alEntender, cerrar, hayAlgo }: { alEntender: (r: ReturnType<typeof entenderReceta>) => void; cerrar: () => void; hayAlgo: boolean }) {
  const [texto, setTexto] = useState("");
  const [hecho, setHecho] = useState<ReturnType<typeof entenderReceta> | null>(null);
  const partes = hecho
    ? [`${hecho.ingredientes.length} ${hecho.ingredientes.length === 1 ? "ingrediente" : "ingredientes"}`, `${hecho.pasos.length} ${hecho.pasos.length === 1 ? "paso" : "pasos"}`]
    : [];
  return (
    <div className="rec-pegar">
      <p className="gris">Pega el texto de la receta. Se separa aquí, en tu dispositivo: no se manda a ningún lado. Tú revisas y publicas.</p>
      <label className="campo">
        <span>Texto de la receta</span>
        <textarea rows={8} value={texto} onChange={(e) => (setTexto(e.target.value), setHecho(null))} placeholder={"Arroz con pollo\nIngredientes\n2 tazas de arroz\nPreparación\n1. Cuece el arroz."} />
      </label>
      {hecho && (
        <div className="rec-pegar-resultado" role="status">
          <p>
            Encontré {hecho.nombre ? `«${hecho.nombre}»` : "ningún nombre"}, {partes.join(" y ")}
            {hecho.porciones ? `, ${hecho.porciones} porciones` : ""}.
          </p>
          {hecho.faltan.length > 0 && <p className="error-formulario">Falta {hecho.faltan.join(", ")}: lo completas después.</p>}
          {hecho.avisos.map((a) => (
            <p key={a} className="error-formulario">
              {a}
            </p>
          ))}
          {hecho.sobrantes.length > 0 && (
            <>
              <p>Estas líneas no cupieron en ningún lado:</p>
              <ul>
                {hecho.sobrantes.slice(0, 8).map((l, n) => (
                  <li key={n}>{l}</li>
                ))}
              </ul>
            </>
          )}
          {hayAlgo && <p className="gris">Reemplaza el nombre, los ingredientes y los pasos que ya escribiste.</p>}
        </div>
      )}
      <div className="acciones">
        <button type="button" className="boton" onClick={cerrar}>
          Cancelar
        </button>
        {hecho ? (
          <button type="button" className="boton pri" onClick={() => alEntender(hecho)}>
            Revisar en los pasos
          </button>
        ) : (
          <button type="button" className="boton pri" disabled={!texto.trim()} onClick={() => setHecho(entenderReceta(texto))}>
            Separar la receta
          </button>
        )}
      </div>
    </div>
  );
}
