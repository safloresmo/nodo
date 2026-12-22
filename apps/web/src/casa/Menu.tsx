import { ingredienteTexto, normalizeConcept } from "@nodo/core";
import { type FormEvent, useEffect, useState } from "react";
import { Link } from "wouter";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { fechaCorta, hoyLocal, masDias } from "../lib/formato.ts";
import { useAreas } from "../marco/areas.tsx";
import { escalar, rutas } from "../recetario/datos.ts";
import { type DespensaLeida, nombresEnCasa } from "../recetario/despensa.ts";
import type { Receta, Resumen } from "../recetario/tipos.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import "./casa.css";

const MOMENTOS = [
  ["desayuno", "Desayuno"],
  ["comida", "Comida"],
  ["cena", "Cena"],
] as const;
const MOTIVO = "desde el menú";
const FALLO = "No se pudo. Inténtalo otra vez.";

interface Plato {
  registro: string;
  version: number;
  fecha: string;
  momento: string;
  nombre: string;
  receta: string | null;
  porciones: number | null;
}
interface LecturaMenu {
  menu: Plato[];
  menu_disponible: boolean;
}

const sieteDias = (hoy: string) => Array.from({ length: 7 }, (_, n) => masDias(hoy, n));
const diaTexto = (fecha: string, hoy: string) => (fecha === hoy ? "Hoy" : fecha === masDias(hoy, 1) ? "Mañana" : fechaCorta(fecha, hoy));
const momentoDe = (m: string) => MOMENTOS.find(([k]) => k === m)?.[1] ?? m;
const mensaje = (e: unknown) => (e instanceof ErrorDeAccion ? e.message : FALLO);
const poner = (area: string, entrada: object) => accion("casa.poner_en_menu", { area, motivo: MOTIVO, ...entrada });
/** Las porciones que se escribieron: vacío es «sin decir»; fuera de 1 a 100, null. */
const porcionesDe = (texto: string): number | null | undefined => {
  if (!texto.trim()) return undefined;
  const n = Number(texto);
  return Number.isInteger(n) && n >= 1 && n <= 100 ? n : null;
};

/** El menú de la semana en Casa: siete días desde hoy, cada uno con lo planeado, y lo que falta de las recetas al súper. */
export function MenuSemana({ areaId, escribe, define, alCambiar }: { areaId: string; escribe: boolean; define: boolean; alCambiar: () => void }) {
  const hoy = hoyLocal();
  const lectura = useAccion<LecturaMenu>("casa.resumen_casa", { area: areaId, campos: ["menu"], hoy });
  const { areas } = useAreas();
  const recetario = areas.find((a) => a.modulo === "recetario")?.area ?? null;
  const avisar = useAviso();
  const [dia, setDia] = useState<string | null>(null);
  const [alSuper, setAlSuper] = useState(false);
  const [verTodos, setVerTodos] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const datos = lectura.datos;
  if (!datos) return null;

  async function hacer(f: () => Promise<string>) {
    setOcupado(true);
    try {
      avisar(await f());
    } catch (e) {
      avisar(mensaje(e));
    }
    setOcupado(false);
    lectura.recargar();
  }

  if (!datos.menu_disponible)
    return (
      <div className="hoja casa-bloque casa-menu" role="region" aria-label="Menú de la semana">
        <h2>Menú de la semana</h2>
        <p className="gris">Planea qué se cocina cada día y manda al súper lo que falta. Esta Casa se hizo antes y todavía no lo tiene.</p>
        {define ? (
          <button type="button" className="boton pri" disabled={ocupado} onClick={() => void hacer(async () => (await accion("casa.actualizar_casa", { area: areaId, motivo: MOTIVO }), "Menú activado"))}>
            Activar menú
          </button>
        ) : (
          <p className="gris">Pídele a quien administra esta Casa que lo active: es el botón «Activar menú» que saldrá aquí.</p>
        )}
      </div>
    );

  const conReceta = datos.menu.filter((p) => p.receta);
  // en teléfono, los días vacíos después de mañana se esconden tras «Ver los 7 días»
  const sobran = sieteDias(hoy).some((f, n) => n >= 2 && !datos.menu.some((p) => p.fecha === f));
  return (
    <div className="hoja casa-bloque casa-menu" role="region" aria-label="Menú de la semana">
      <h2>Menú de la semana</h2>
      <ul className="casa-filas" id="menu-dias">
        {sieteDias(hoy).map((f, n) => {
          const platos = datos.menu.filter((p) => p.fecha === f);
          return (
            <li key={f} className={`menu-dia${n >= 2 && platos.length === 0 && !verTodos ? " menu-plegado" : ""}`}>
              <span className="menu-fecha">{diaTexto(f, hoy)}</span>
              {platos.length === 0 && <span className="gris menu-nada">Nada planeado</span>}
              {escribe && (
                <button type="button" className="boton" aria-label={`Agregar al menú: ${diaTexto(f, hoy)}`} onClick={() => setDia(f)}>
                  Agregar
                </button>
              )}
              {platos.length > 0 && (
                <ul className="menu-platos">
                  {platos.map((p) => (
                    <li key={p.registro}>
                      <span className="casa-texto">
                        {p.receta && recetario ? <Link href={rutas(recetario).ficha(p.receta)}>{p.nombre}</Link> : p.nombre}
                        <small>{`${momentoDe(p.momento)}${p.porciones ? ` · ${p.porciones} ${p.porciones === 1 ? "porción" : "porciones"}` : ""}`}</small>
                      </span>
                      {escribe && (
                        <button
                          type="button"
                          className="boton"
                          disabled={ocupado}
                          aria-label={`Quitar del menú: ${p.nombre}`}
                          onClick={() => void hacer(async () => (await accion("casa.quitar_del_menu", { area: areaId, registro: p.registro, version: p.version, motivo: MOTIVO }), `«${p.nombre}» salió del menú`))}
                        >
                          Quitar
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
      {sobran && (
        <button type="button" className="boton menu-ver" aria-expanded={verTodos} aria-controls="menu-dias" onClick={() => setVerTodos(!verTodos)}>
          {verTodos ? "Ver menos días" : "Ver los 7 días"}
        </button>
      )}
      {escribe && recetario && conReceta.length > 0 && (
        <button type="button" className="boton pri menu-super" onClick={() => setAlSuper(true)}>
          Agregar al súper lo que falta
        </button>
      )}
      <Dialogo abierto={dia !== null} onCerrar={() => setDia(null)} titulo={dia ? `Agregar al menú: ${diaTexto(dia, hoy)}` : ""}>
        {dia && <AgregarAlDia areaId={areaId} fecha={dia} hayRecetario={recetario !== null} cerrar={() => setDia(null)} alTerminar={lectura.recargar} />}
      </Dialogo>
      <Dialogo abierto={alSuper} onCerrar={() => setAlSuper(false)} titulo="Lo que falta de la semana">
        <FaltaDeLaSemana areaId={areaId} platos={conReceta} cerrar={() => setAlSuper(false)} alTerminar={alCambiar} />
      </Dialogo>
    </div>
  );
}

/** Un platillo de un día: busca una receta del Recetario o se escribe algo libre. */
function AgregarAlDia({ areaId, fecha, hayRecetario, cerrar, alTerminar }: { areaId: string; fecha: string; hayRecetario: boolean; cerrar: () => void; alTerminar: () => void }) {
  const avisar = useAviso();
  const [nombre, setNombre] = useState("");
  const [elegida, setElegida] = useState<Resumen | null>(null);
  const [sugeridas, setSugeridas] = useState<Resumen[]>([]);
  const [momento, setMomento] = useState("comida");
  const [porciones, setPorciones] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => {
    const t = nombre.trim();
    if (!hayRecetario || elegida || t.length < 2) return setSugeridas([]);
    let vigente = true;
    const espera = setTimeout(() => {
      accion<{ recetas: Resumen[] }>("recetario.buscar_recetas", { texto: t })
        .then((r) => vigente && setSugeridas(r.recetas.slice(0, 5)))
        .catch(() => vigente && setSugeridas([]));
    }, 250);
    return () => {
      vigente = false;
      clearTimeout(espera);
    };
  }, [nombre, elegida, hayRecetario]);

  const n = porcionesDe(porciones);
  async function enviar(ev: FormEvent) {
    ev.preventDefault();
    if (n === null) return setError("Las porciones van de 1 a 100.");
    setOcupado(true);
    setError(null);
    try {
      await poner(areaId, { fecha, momento, nombre: nombre.trim(), ...(elegida ? { receta: elegida.id } : {}), ...(n ? { porciones: n } : {}) });
      avisar(`«${nombre.trim()}» está en el menú`);
      alTerminar();
      cerrar();
    } catch (e) {
      setError(mensaje(e));
      setOcupado(false);
    }
  }
  return (
    <form onSubmit={(ev) => void enviar(ev)} noValidate>
      <Campo
        etiqueta="Qué se cocina"
        value={nombre}
        maxLength={200}
        ayuda={hayRecetario ? "Escribe el nombre de una receta o algo libre, como «Sobras»." : "Escribe lo que se cocina, como «Sobras»."}
        onChange={(e) => (setNombre(e.target.value), setElegida(null))}
      />
      {sugeridas.length > 0 && (
        <ul className="menu-sugeridas" aria-label="Recetas que coinciden">
          {sugeridas.map((r) => (
            <li key={r.id}>
              <button
                type="button"
                className="boton"
                onClick={() => {
                  setElegida(r);
                  setNombre(r.nombre);
                  setPorciones(String(r.porciones));
                  setMomento(MOMENTOS.find(([k]) => k === r.tipo_comida)?.[0] ?? momento);
                }}
              >
                {r.nombre}
              </button>
            </li>
          ))}
        </ul>
      )}
      {elegida && <p className="gris menu-elegida">Receta del Recetario: se abrirá desde el menú.</p>}
      <div className="menu-dos">
        <Selector etiqueta="Momento" value={momento} onChange={(e) => setMomento(e.target.value)}>
          {MOMENTOS.map(([k, t]) => (
            <option key={k} value={k}>
              {t}
            </option>
          ))}
        </Selector>
        <Campo etiqueta="Porciones (opcional)" value={porciones} inputMode="numeric" onChange={(e) => setPorciones(e.target.value)} />
      </div>
      {error && (
        <p className="error-formulario" role="alert">
          {error}
        </p>
      )}
      <div className="acciones">
        <button type="button" className="boton" onClick={cerrar}>
          Cancelar
        </button>
        <button type="submit" className="boton pri" disabled={ocupado || !nombre.trim()}>
          Agregar al menú
        </button>
      </div>
    </form>
  );
}

interface CasaLeida {
  super: { pendientes: { cosa: string }[] };
  despensa: DespensaLeida;
}

/** Los ingredientes de todas las recetas de la semana juntos: se desmarca lo que ya está en la lista o en la despensa y se manda lo demás. */
function FaltaDeLaSemana({ areaId, platos, cerrar, alTerminar }: { areaId: string; platos: Plato[]; cerrar: () => void; alTerminar: () => void }) {
  const lectura = useAccion<CasaLeida>("casa.resumen_casa", { area: areaId, campos: ["super", "despensa"] });
  const [recetas, setRecetas] = useState<Map<string, Receta | null> | null>(null);
  const [marcados, setMarcados] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [hecho, setHecho] = useState<number | null>(null);
  const ids = [...new Set(platos.map((p) => p.receta!))];

  useEffect(() => {
    let vigente = true;
    void Promise.all(ids.map((id) => accion<Receta>("recetario.ver_receta", { receta: id }).catch(() => null))).then((rs) => vigente && setRecetas(new Map(ids.map((id, n) => [id, rs[n]!]))));
    return () => {
      vigente = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids.join()]);

  // las porciones de una receta que se cocina dos veces se suman; sin decirlas, las de la receta
  const grupos = ids.flatMap((id) => {
    const r = recetas?.get(id);
    if (!r) return [];
    const porciones = Math.min(100, platos.filter((p) => p.receta === id).reduce((s, p) => s + (p.porciones ?? r.porciones_originales), 0));
    return [{ id, r, porciones, lineas: r.ingredientes.map((i) => ingredienteTexto({ ...i, cantidad: i.cantidad == null ? null : escalar(i.cantidad, i.unidad, r.porciones_originales, porciones, i.nombre) })) }];
  });
  const sinLeer = recetas ? ids.filter((id) => !recetas.get(id)).length : 0;

  const enLista = new Set((lectura.datos?.super.pendientes ?? []).map((p) => normalizeConcept(p.cosa)));
  const hayEnDespensa = lectura.datos ? nombresEnCasa(lectura.datos.despensa) : new Set<string>();
  const estado = (nombre: string) => (enLista.has(normalizeConcept(nombre)) ? "Ya está en tu lista" : hayEnDespensa.has(normalizeConcept(nombre)) ? "Tienes en la despensa" : null);
  const llaves = grupos.flatMap((g) => g.r.ingredientes.map((_, n) => `${g.id}:${n}`));

  // cuando llegan las recetas y la lectura de Casa, vienen marcados los que de verdad faltan
  const listo = recetas !== null && (lectura.datos !== undefined || lectura.error !== undefined);
  useEffect(() => {
    if (!listo) return;
    setMarcados(new Set(grupos.flatMap((g) => g.r.ingredientes.flatMap((i, n) => (estado(i.nombre) ? [] : [`${g.id}:${n}`])))));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listo]);

  async function agregar() {
    setOcupado(true);
    setError(null);
    let nuevos = 0;
    try {
      // en serie: cada receta escribe en la misma lista
      for (const g of grupos) {
        const nombres = g.r.ingredientes.filter((_, n) => marcados.has(`${g.id}:${n}`)).map((i) => i.nombre);
        if (!nombres.length) continue;
        const x = await accion<{ agregados: { repetido: boolean }[] }>("recetario.receta_al_super", { receta: g.id, porciones: g.porciones, ingredientes: nombres, casa: areaId });
        nuevos += x.agregados.filter((a) => !a.repetido).length;
      }
      setHecho(nuevos);
      alTerminar();
    } catch (e) {
      setError(`${nuevos ? `Se agregaron ${nuevos} antes de fallar. ` : ""}${mensaje(e)}`);
      if (nuevos) alTerminar();
    }
    setOcupado(false);
  }

  if (hecho !== null)
    return (
      <>
        <p role="status">{hecho ? `Se agregaron ${hecho} a tu lista del súper.` : "Ya estaba todo en tu lista del súper."}</p>
        <div className="acciones">
          <button type="button" className="boton pri" onClick={cerrar}>
            Listo
          </button>
        </div>
      </>
    );
  return (
    <>
      {!listo ? (
        <p className="gris" role="status">
          Revisando las recetas, tu lista y tu despensa…
        </p>
      ) : (
        <>
          {lectura.error && <p className="gris">No pude revisar tu lista ni tu despensa; revisa tú lo que ya tienes.</p>}
          {sinLeer > 0 && <p className="gris">{sinLeer === 1 ? "No pude leer una receta del menú; no sale aquí." : `No pude leer ${sinLeer} recetas del menú; no salen aquí.`}</p>}
          <p className="gris">Revisa las cantidades si un ingrediente se repite.</p>
          <button type="button" className="boton menu-todo" onClick={() => setMarcados(marcados.size === llaves.length ? new Set() : new Set(llaves))}>
            {marcados.size === llaves.length ? "Quitar todo" : "Marcar todo"}
          </button>
          {grupos.map((g) => (
            <section key={g.id} aria-label={g.r.nombre} className="menu-receta">
              <h3>{g.r.nombre}</h3>
              <ul className="menu-falta">
                {g.r.ingredientes.map((i, n) => (
                  <li key={n}>
                    <label>
                      <input
                        type="checkbox"
                        checked={marcados.has(`${g.id}:${n}`)}
                        onChange={(e) =>
                          setMarcados((m) => {
                            const s = new Set(m);
                            e.target.checked ? s.add(`${g.id}:${n}`) : s.delete(`${g.id}:${n}`);
                            return s;
                          })
                        }
                      />
                      <span>
                        {g.lineas[n]}
                        {estado(i.nombre) && <small className="gris"> {estado(i.nombre)}</small>}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </>
      )}
      {error && (
        <p className="error-formulario" role="alert">
          {error}
        </p>
      )}
      <div className="acciones">
        <button type="button" className="boton" onClick={cerrar}>
          Cancelar
        </button>
        <button type="button" className="boton pri" disabled={ocupado || !listo || marcados.size === 0} onClick={() => void agregar()}>
          {marcados.size ? `Agregar ${marcados.size} al súper` : "Agregar al súper"}
        </button>
      </div>
    </>
  );
}

/** «Poner en el menú», desde la ficha de una receta: elige la Casa (si hay varias), el día y el momento. */
export function PonerEnMenu({ receta, nombre, porciones, tipoComida }: { receta: string; nombre: string; porciones: number; tipoComida: string }) {
  const { areas } = useAreas();
  const casas = areas.filter((a) => a.modulo === "casa" && a.nivel !== "leer");
  const [abierto, setAbierto] = useState(false);
  if (casas.length === 0) return null;
  return (
    <>
      <button type="button" className="boton" onClick={() => setAbierto(true)}>
        Poner en el menú
      </button>
      <Dialogo abierto={abierto} onCerrar={() => setAbierto(false)} titulo="Poner en el menú">
        <EnElMenu receta={receta} nombre={nombre} porciones={porciones} tipoComida={tipoComida} casas={casas.map((c) => ({ area: c.area, nombre: c.nombre }))} cerrar={() => setAbierto(false)} />
      </Dialogo>
    </>
  );
}

function EnElMenu({ receta, nombre, porciones, tipoComida, casas, cerrar }: { receta: string; nombre: string; porciones: number; tipoComida: string; casas: { area: string; nombre: string }[]; cerrar: () => void }) {
  const avisar = useAviso();
  const hoy = hoyLocal();
  const [casa, setCasa] = useState(casas[0]!.area);
  const [fecha, setFecha] = useState(hoy);
  const [momento, setMomento] = useState<string>(MOMENTOS.find(([k]) => k === tipoComida)?.[0] ?? "comida");
  const [cuantas, setCuantas] = useState(String(porciones));
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const lectura = useAccion<LecturaMenu>("casa.resumen_casa", { area: casa, campos: ["menu"], hoy });
  const n = porcionesDe(cuantas);
  async function enviar(ev: FormEvent) {
    ev.preventDefault();
    if (n === null) return setError("Las porciones van de 1 a 100.");
    setOcupado(true);
    setError(null);
    try {
      await poner(casa, { fecha, momento, nombre, receta, ...(n ? { porciones: n } : {}) });
      avisar(`«${nombre}» está en el menú: ${diaTexto(fecha, hoy).toLowerCase()}, ${momentoDe(momento).toLowerCase()}`);
      cerrar();
    } catch (e) {
      setError(mensaje(e));
      setOcupado(false);
    }
  }
  const sinMenu = lectura.datos?.menu_disponible === false;
  return (
    <form onSubmit={(ev) => void enviar(ev)} noValidate>
      {casas.length > 1 && (
        <Selector etiqueta="¿En qué Casa?" value={casa} onChange={(e) => setCasa(e.target.value)}>
          {casas.map((c) => (
            <option key={c.area} value={c.area}>
              {c.nombre}
            </option>
          ))}
        </Selector>
      )}
      {sinMenu ? (
        <p>
          Esa Casa todavía no tiene el menú: quien la administra lo activa desde <Link href={`/a/${casa}`}>su página</Link>.
        </p>
      ) : (
        <>
          <div className="menu-dos">
            <Selector etiqueta="Día" value={fecha} onChange={(e) => setFecha(e.target.value)}>
              {sieteDias(hoy).map((f) => (
                <option key={f} value={f}>
                  {f === hoy || f === masDias(hoy, 1) ? `${diaTexto(f, hoy)}, ${fechaCorta(f, hoy)}` : diaTexto(f, hoy)}
                </option>
              ))}
            </Selector>
            <Selector etiqueta="Momento" value={momento} onChange={(e) => setMomento(e.target.value)}>
              {MOMENTOS.map(([k, t]) => (
                <option key={k} value={k}>
                  {t}
                </option>
              ))}
            </Selector>
          </div>
          <Campo etiqueta="Porciones (opcional)" value={cuantas} inputMode="numeric" onChange={(e) => setCuantas(e.target.value)} />
        </>
      )}
      {error && (
        <p className="error-formulario" role="alert">
          {error}
        </p>
      )}
      <div className="acciones">
        <button type="button" className="boton" onClick={cerrar}>
          Cancelar
        </button>
        <button type="submit" className="boton pri" disabled={ocupado || sinMenu || !lectura.datos}>
          Poner en el menú
        </button>
      </div>
    </form>
  );
}
