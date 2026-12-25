import { CampoDeMarca } from "../ui/CampoDeMarca.tsx";
import type { FieldDef } from "@nodo/core";
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { leerEnlace, textoDeError } from "../lib/enlace.ts";
import { debeApagarNueva } from "../lib/nueva.ts";
import { aCampo } from "../lib/formato.ts";
import { Valor } from "../bloques/Valor.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { VistaDeEnlace } from "../ui/VistaDeEnlace.tsx";
import { FotoDeRegistro } from "../ui/FotoDeRegistro.tsx";
import type { Pedida } from "./contexto.ts";
import { useAreas } from "../marco/areas.tsx";
import { AccionesDeRegistro } from "../finanzas/AccionesDeRegistro.tsx";
import { ConexionDeRegistro } from "../dinero/Conexion.tsx";
import { FotoDeTicket } from "../finanzas/FotoDeTicket.tsx";
import { Historial } from "./Historial.tsx";
import { CampoRelacion } from "./Relacion.tsx";

export interface Resultado {
  texto: string;
  renglon: string | null;
}

interface Descripcion {
  area: string;
  nombre: string;
  campos: Record<string, FieldDef>;
}
interface Hallado {
  version: number;
  datos: Record<string, unknown>;
}
type Valores = Record<string, string | boolean>;

const ETIQUETA = (clave: string, def: FieldDef) => def.etiqueta ?? clave;

/** Busca un registro por su id: la API lee por páginas de 100, del más nuevo al más viejo. */
export async function buscar(coleccion: string, registro: string): Promise<Hallado | null> {
  // los ids van por orden de alta: pedir una página que empiece justo antes del buscado lo trae primero, esté donde esté
  const justoDespues = (id: string) => {
    const n = BigInt(`0x${id.replace(/-/g, "")}`) + 1n;
    const h = n.toString(16).padStart(32, "0");
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  };
  try {
    const r = await accion<{ registros: { registro: string; version: number; datos: Record<string, unknown> }[] }>("nucleo.leer_registros", { coleccion, limite: 1, siguiente: justoDespues(registro) });
    if (r.registros[0]?.registro === registro) return { version: r.registros[0].version, datos: r.registros[0].datos };
  } catch {
    // un id que no se pudo calcular: se busca página por página, como antes
  }
  let siguiente: string | undefined;
  for (let pagina = 0; pagina < 10; pagina++) {
    const r = await accion<{ registros: { registro: string; version: number; datos: Record<string, unknown> }[]; siguiente: string | null }>("nucleo.leer_registros", { coleccion, siguiente });
    const hallado = r.registros.find((x) => x.registro === registro);
    if (hallado) return { version: hallado.version, datos: hallado.datos };
    if (!r.siguiente) return null;
    siguiente = r.siguiente;
  }
  return null;
}

/** El valor que se manda de un campo ya escrito; null si está en blanco. */
function valorDe(def: FieldDef, v: string | boolean): unknown {
  if (def.tipo === "booleano") return v === true;
  const texto = String(v).trim();
  if (texto === "") return null;
  if (def.tipo === "numero" || def.tipo === "entero") return Number(texto);
  if (def.tipo === "lista") return texto.split(",").map((t) => t.trim()).filter(Boolean);
  return texto;
}

const pide = (d: FieldDef) => !!(d.requerido || d.alta);
const ARRIBA = 5;

/**
 * Qué campos van a la vista y cuáles bajo «Más detalles». Arriba: lo requerido y, hasta ARRIBA, los primeros del esquema
 * (primero los que se escriben; las listas cortas y casillas, al final). Un selector requerido que ya trae valor se pliega al editar.
 */
function repartir(visibles: [string, FieldDef][], inicial: Valores, editando: boolean): { arriba: [string, FieldDef][]; mas: [string, FieldDef][]; abrir: boolean } {
  if (visibles.length <= ARRIBA + 1) return { arriba: visibles, mas: [], abrir: false };
  const sube = new Set(visibles.filter(([k, d]) => pide(d) && (!editando || !d.opciones?.length || inicial[k] === "")).map(([k]) => k));
  const libre = ([, d]: [string, FieldDef]) => d.tipo !== "booleano" && !d.opciones?.length;
  const resto = visibles.filter(([k]) => !sube.has(k));
  for (const [k] of [...resto.filter(libre), ...resto.filter((c) => !libre(c))]) if (sube.size < ARRIBA) sube.add(k);
  const mas = visibles.filter(([k]) => !sube.has(k));
  // un selector ya viene con valor casi siempre (origen, moneda): no cuenta para abrir el plegado
  const abrir = mas.some(([k, d]) => !d.opciones?.length && inicial[k] !== "" && inicial[k] !== false);
  return { arriba: visibles.filter(([k]) => sube.has(k)), mas, abrir };
}

/** Con `soloPropios` la ficha muestra y cambia únicamente los campos que la persona añadió a la colección de un módulo. */
export function Ficha({ pedida, escribe, alHecho, alCerrar, alConflicto, soloPropios }: { pedida: Pedida; escribe: boolean; alHecho: (r: Resultado) => void; alCerrar: () => void; alConflicto: () => void; soloPropios?: boolean }) {
  const descripcion = useAccion<Descripcion>("nucleo.describir_coleccion", { coleccion: pedida.coleccion });
  const [hallado, setHallado] = useState<Hallado | null | undefined>(pedida.modo === "crear" ? null : undefined);

  useEffect(() => {
    if (pedida.modo !== "editar") return;
    let vigente = true;
    buscar(pedida.coleccion, pedida.registro).then((h) => vigente && setHallado(h), () => vigente && setHallado(null));
    return () => {
      vigente = false;
    };
  }, [pedida]);

  const desc = useMemo(() => (descripcion.datos && soloPropios ? { ...descripcion.datos, campos: Object.fromEntries(Object.entries(descripcion.datos.campos).filter(([, d]) => d.propio)) } : descripcion.datos), [descripcion.datos, soloPropios]);
  const apagada = useRef(false);
  useEffect(() => {
    if (apagada.current || pedida.modo !== "editar" || !desc || !hallado || !debeApagarNueva(desc.campos, hallado.datos, escribe)) return;
    apagada.current = true;
    accion("nucleo.cambiar_registro", { coleccion: pedida.coleccion, registro: pedida.registro, campos: { nueva: false }, version: hallado.version, motivo: "Visto" })
      // relee para no guardar después con la versión vieja
      .then(() => buscar(pedida.coleccion, pedida.registro).then((h) => h && setHallado(h)))
      .catch(() => {});
  }, [desc, hallado, escribe, pedida]);
  const { areas } = useAreas();
  // el aviso por confirmar tiene una acción principal, «Acomodar»: va arriba para verse sin bajar
  const porConfirmar = areas.some((a) => a.colecciones.some((c) => c.coleccion === pedida.coleccion && c.clave === "por_confirmar"));
  const acciones = !soloPropios && pedida.modo === "editar" && escribe && hallado && <AccionesDeRegistro coleccion={pedida.coleccion} registro={pedida.registro} version={hallado.version} datos={hallado.datos} alHecho={() => (alConflicto(), alCerrar())} />;
  const titulo = (
    <>
      {soloPropios ? "Lo tuyo" : pedida.modo === "crear" ? "Añadir registro" : escribe ? "Cambiar registro" : "Registro"}
      {desc && <span>{desc.nombre}</span>}
    </>
  );
  return (
    <Dialogo abierto onCerrar={alCerrar} titulo={titulo} clase="ficha-registro">
      {porConfirmar && acciones}
      {descripcion.error ? (
        <div className="estado" role="alert">
          <p>{descripcion.error.message}</p>
          <button type="button" className="boton" onClick={alCerrar}>
            Cerrar
          </button>
        </div>
      ) : !desc || hallado === undefined ? (
        <p className="gris">{pedida.modo === "crear" ? "Cargando los campos…" : "Cargando el registro…"}</p>
      ) : !escribe && pedida.modo === "editar" ? (
        <Lectura campos={desc.campos} datos={hallado?.datos ?? pedida.valores} registro={pedida.registro} version={hallado?.version ?? pedida.version} cerrar={alCerrar} />
      ) : (
        <Formulario key={hallado?.version ?? 0} sinArchivar={soloPropios} pedida={pedida} area={desc.area} campos={desc.campos} hallado={hallado} alHecho={alHecho} alConflicto={alConflicto} cerrar={alCerrar} />
      )}
      {!soloPropios && pedida.modo === "editar" && escribe && hallado && <ConexionDeRegistro coleccion={pedida.coleccion} registro={pedida.registro} datos={hallado.datos} alHecho={() => (alConflicto(), alCerrar())} />}
      {!soloPropios && pedida.modo === "editar" && desc && hallado && <FotoDeTicket coleccion={pedida.coleccion} registro={pedida.registro} />}
      {!porConfirmar && acciones}
      {!soloPropios && pedida.modo === "editar" && desc && hallado !== undefined && <Historial registro={pedida.registro} />}
    </Dialogo>
  );
}

/** Quien solo lee ve todos los campos del registro, también los que el tablero no muestra, sin controles que escriban. */
function Lectura({ campos, datos, registro, version, cerrar }: { campos: Record<string, FieldDef>; datos: Record<string, unknown>; registro: string; version: number; cerrar: () => void }) {
  return (
    <>
      <dl className="campos-lectura">
        {Object.entries(campos).filter(([, d]) => !d.oculto).map(([k, d]) => (
          <div key={k}>
            <dt>{ETIQUETA(k, d)}</dt>
            <dd>
              {d.tipo === "imagen" && typeof datos[k] === "string" && datos[k] ? (
                <div className="foto-ficha">
                  <FotoDeRegistro registro={registro} campo={k} alt={ETIQUETA(k, d)} version={version} puedeReintentar={false} ajuste="contain" />
                </div>
              ) : d.tipo === "enlace" && typeof datos[k] === "string" ? (
                <VistaDeEnlace registro={registro} campo={k} url={datos[k] as string} />
              ) : (
                <Valor tipo={d.tipo} valor={datos[k]} />
              )}
            </dd>
          </div>
        ))}
      </dl>
      <div className="acciones">
        <button type="button" className="boton" onClick={cerrar}>
          Cerrar
        </button>
      </div>
    </>
  );
}

function Formulario({ pedida, area, campos, hallado, alHecho, alConflicto, cerrar, sinArchivar }: { sinArchivar?: boolean | undefined; pedida: Pedida; area: string; campos: Record<string, FieldDef>; hallado: Hallado | null; alHecho: (r: Resultado) => void; alConflicto: () => void; cerrar: () => void }) {
  const editando = pedida.modo === "editar";
  const visibles = useMemo(() => Object.entries(campos).filter(([, d]) => !d.oculto), [campos]);
  // lo que el bloque mostró cubre lo que el registro completo no trajo (si ya no está entre los últimos 1000)
  const [inicial] = useState<Valores>(() => {
    const datos = hallado?.datos ?? (pedida.modo === "editar" ? pedida.valores : (pedida.valores ?? {}));
    return Object.fromEntries(visibles.map(([k, d]) => [k, aCampo(d.tipo, datos[k])]));
  });
  const [valores, setValores] = useState<Valores>(inicial);
  const [{ arriba, mas, abrir }] = useState(() => repartir(visibles, inicial, editando));
  const [version, setVersion] = useState(hallado?.version ?? (pedida.modo === "editar" ? pedida.version : 0));
  const porDefecto = editando ? "cambiado desde la web" : "añadido desde la web";
  const [errores, setErrores] = useState<Record<string, string>>({});
  const [general, setGeneral] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const forma = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (!Object.keys(errores).length && !general) return;
    const malo = forma.current?.querySelector<HTMLElement>("[aria-invalid=true]");
    const plegado = malo?.closest("details");
    if (plegado) plegado.open = true;
    malo?.focus();
  }, [errores, general]);

  const poner = (k: string, v: string | boolean) => setValores((p) => ({ ...p, [k]: v }));

  async function ejecutar(accionId: string, entrada: Record<string, unknown>, texto: string) {
    setEnviando(true);
    setErrores({});
    setGeneral(null);
    try {
      const r = await accion<{ renglon: string | null }>(accionId, { coleccion: pedida.coleccion, ...entrada, motivo: porDefecto });
      alHecho({ texto, renglon: r.renglon });
    } catch (e) {
      setEnviando(false);
      if (!(e instanceof ErrorDeAccion)) return setGeneral("No se pudo guardar.");
      if (e.codigo === "conflicto" && pedida.modo === "editar") {
        // se recarga el tablero y el registro; lo escrito se conserva y solo cambia la versión con la que se reintenta
        alConflicto();
        const nuevo = await buscar(pedida.coleccion, pedida.registro).catch(() => null);
        if (nuevo) setVersion(nuevo.version);
        return setGeneral("Alguien cambió este registro mientras lo tenías abierto. Ya se actualizó la versión: revisa lo que escribiste y vuelve a guardar.");
      }
      const detalle = Array.isArray(e.detalle) ? (e.detalle as { key?: string; message?: string }[]) : [];
      const porCampo: Record<string, string> = {};
      const sueltos: string[] = [];
      for (const d of detalle) {
        if (d.key && Object.hasOwn(campos, d.key) && d.message) porCampo[d.key] ??= d.message;
        else if (d.message) sueltos.push(d.message);
      }
      setErrores(porCampo);
      setGeneral(Object.keys(porCampo).length && !sueltos.length ? "Revisa los campos marcados." : sueltos[0] ?? e.message);
    }
  }

  function guardar(ev: FormEvent) {
    ev.preventDefault();
    // un cargo fijo no puede terminar antes de su siguiente cobro; si solo cambia otro campo de uno ya terminado, se deja pasar
    const fin = String(valores.termina ?? "");
    const sig = String(valores.siguiente_fecha ?? "");
    if ("termina" in campos && fin && sig && fin < sig && (!editando || fin !== inicial.termina)) {
      setGeneral("Revisa los campos marcados.");
      return setErrores({ termina: `No puede ser antes de la siguiente fecha (${sig}): ese cobro ya no existiría. Pon una fecha igual o posterior, o déjalo vacío.` });
    }
    if (!editando) {
      const datos: Record<string, unknown> = {};
      for (const [k, d] of visibles) {
        const v = valorDe(d, valores[k] ?? "");
        if (v !== null) datos[k] = v;
      }
      return void ejecutar("nucleo.crear_registro", { datos, unidad: "pesos" }, "Registro añadido");
    }
    const cambios: Record<string, unknown> = {};
    for (const [k, d] of visibles) if (valores[k] !== inicial[k]) cambios[k] = valorDe(d, valores[k] ?? "");
    if (!Object.keys(cambios).length) return cerrar();
    void (sinArchivar ? ejecutar("nucleo.anotar_propios", { registro: (pedida as { registro: string }).registro, datos: cambios, version }, "Registro cambiado") : ejecutar("nucleo.cambiar_registro", { registro: (pedida as { registro: string }).registro, campos: cambios, version, unidad: "pesos" }, "Registro cambiado"));
  }

  const archivar = () => ejecutar("nucleo.archivar_registro", { registro: (pedida as { registro: string }).registro, version }, "Registro archivado");

  // el campo de enlace del producto, si la colección lo tiene: de ahí sale la foto
  const claveDeEnlace = (visibles.find(([k, d]) => k === "enlace" && d.tipo === "enlace") ?? visibles.find(([, d]) => d.tipo === "enlace"))?.[0];
  const campo = ([k, d]: [string, FieldDef]) => <CampoDeFicha key={k} area={area} enlace={claveDeEnlace ? String(valores[claveDeEnlace] ?? "") : null} coleccion={pedida.coleccion} clave={k} def={d} registro={editando ? (pedida as { registro: string }).registro : undefined} version={version} original={String(inicial[k] ?? "")} valor={valores[k] ?? ""} nombre={String(valores.nombre ?? valores.concepto ?? "")} error={errores[k]} alCambiar={(v) => poner(k, v)} />;
  return (
    <form ref={forma} onSubmit={guardar} noValidate>
      {general && (
        <p className="aviso-forma" role="alert">
          {general}
        </p>
      )}
      <div className="campos-ficha">{arriba.map(campo)}</div>
      {mas.length > 0 ? (
        <details className="mas-detalles" open={abrir}>
          <summary>Más detalles</summary>
          <div className="campos-ficha">
            {mas.map(campo)}
          </div>
        </details>
      ) : null}
      <div className="acciones">
        {editando && !sinArchivar && (
          <button type="button" className="boton archivar" disabled={enviando} onClick={archivar}>
            Archivar
          </button>
        )}
        <button type="button" className="boton" onClick={cerrar}>
          Cancelar
        </button>
        <button type="submit" className="boton pri" disabled={enviando}>
          {enviando ? "Guardando…" : editando ? "Guardar" : "Añadir"}
        </button>
      </div>
    </form>
  );
}

function CampoDeFicha({ area, enlace, coleccion, clave, def, registro, version, original, valor, nombre, error, alCambiar }: { area: string; enlace: string | null; coleccion: string; clave: string; def: FieldDef; registro: string | undefined; version: number; original: string; valor: string | boolean; nombre: string; error: string | undefined; alCambiar: (v: string | boolean) => void }) {
  const id = `campo-${clave}`;
  const etiqueta = ETIQUETA(clave, def);
  const obliga = pide(def);
  const comunes = { id, "aria-invalid": error ? true : undefined, "aria-describedby": `${id}-nota`, "aria-required": obliga || undefined };

  if (def.tipo === "booleano") {
    return (
      <div className={`campo casilla${error ? " con-error" : ""}`}>
        <label htmlFor={id}>
          <input {...comunes} type="checkbox" checked={valor === true} onChange={(e) => alCambiar(e.target.checked)} />
          <span>{etiqueta}</span>
        </label>
        <small id={`${id}-nota`}>{error}</small>
      </div>
    );
  }
  // el logotipo de una cuenta o de un cargo fijo: se elige de una lista, no se escribe
  if (clave === "marca" && def.tipo === "texto" && !def.opciones?.length) return <CampoDeMarca etiqueta={etiqueta} valor={String(valor)} nombre={nombre} alCambiar={alCambiar} />;
  if (def.tipo === "relacion") return <CampoRelacion etiqueta={etiqueta} coleccionActual={coleccion} apunta={def.coleccion ?? ""} valor={String(valor)} error={error} pide={obliga} alCambiar={alCambiar} />;
  const texto = String(valor);
  // la foto: la que ya tiene el registro, tal como la guardó Nodo, y la dirección para cambiarla
  if (def.tipo === "imagen") {
    return (
      <div className={`campo campo-foto${error ? " con-error" : ""}`}>
        <label htmlFor={id}>
          <span>
            {etiqueta}
            {!obliga && <em className="opcional">opcional</em>}
          </span>
        </label>
        {registro && original && (
          <div className="foto-ficha">
            <FotoDeRegistro registro={registro} campo={clave} alt={etiqueta} version={version} puedeReintentar ajuste="contain" />
          </div>
        )}
        <input {...comunes} type="url" inputMode="url" autoCapitalize="none" enterKeyHint="done" value={texto} onChange={(e) => alCambiar(e.target.value)} placeholder="https://…" autoComplete="off" />
        {enlace !== null && <FotoDelEnlace area={area} enlace={enlace} vacia={texto.trim() === ""} alTraer={alCambiar} />}
        <small id={`${id}-nota`}>{error ?? (original ? "Para cambiar la foto, pega la dirección de otra y guarda." : "Pega la dirección de la imagen misma, no la de la página. Nodo la baja una vez y la guarda.")}</small>
      </div>
    );
  }
  let control;
  if (def.opciones?.length) {
    control = (
      <select {...comunes} value={texto} onChange={(e) => alCambiar(e.target.value)}>
        <option value="">{obliga ? "Elige una opción" : "Sin registrar"}</option>
        {def.opciones.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    );
  } else {
    const tipo = { numero: "number", entero: "number", fecha: "date", enlace: "url" }[def.tipo as string] ?? "text";
    // el teclado numérico del teléfono no tiene signo menos: con un valor negativo (un gasto) se deja el teclado completo
    const sinNegativos = !texto.startsWith("-");
    const modo = (def.tipo === "dinero" || def.tipo === "numero") && sinNegativos ? "decimal" : def.tipo === "entero" && sinNegativos ? "numeric" : undefined;
    const mayus = tipo === "text" && def.tipo === "texto" ? "sentences" : "none";
    control = <input {...comunes} type={tipo} inputMode={modo} autoCapitalize={mayus} enterKeyHint="done" step={tipo === "number" ? (def.tipo === "entero" ? 1 : "any") : undefined} value={texto} onChange={(e) => alCambiar(e.target.value)} placeholder={def.tipo === "dinero" ? "0.00" : def.tipo === "lista" ? "uno, otro, otro más" : undefined} autoComplete="off" />;
  }
  const ayuda = error ?? (def.tipo === "dinero" ? "En pesos, por ejemplo 120.00." : def.tipo === "lista" ? "Separa con comas." : undefined);
  return (
    <label className={`campo${error ? " con-error" : ""}`}>
      <span>
        {etiqueta}
        {!obliga && <em className="opcional">opcional</em>}
      </span>
      {control}
      <small id={`${id}-nota`}>{ayuda}</small>
    </label>
  );
}

/** Trae la foto de la página del producto al campo vacío; la persona la revisa y guarda, nada se guarda solo. */
function FotoDelEnlace({ area, enlace, vacia, alTraer }: { area: string; enlace: string; vacia: boolean; alTraer: (direccion: string) => void }) {
  const [leyendo, setLeyendo] = useState(false);
  const [nota, setNota] = useState<{ texto: string; error: boolean } | null>(null);
  async function traer() {
    setLeyendo(true);
    setNota(null);
    try {
      const lectura = await leerEnlace(area, enlace);
      if (lectura.bloqueado) {
        setNota({ texto: lectura.motivo ?? "La tienda no dejó leer la página.", error: true });
        return;
      }
      const p = lectura.propuesta;
      if (p.imagen) {
        alTraer(p.imagen);
        setNota({ texto: "Foto traída. Revisa la dirección y guarda: Nodo la descarga al guardar.", error: false });
      } else setNota({ texto: "La página no trae una foto que Nodo pueda usar. Pega la dirección de la imagen a mano.", error: false });
    } catch (e) {
      setNota({ texto: textoDeError(e), error: true });
    } finally {
      setLeyendo(false);
    }
  }
  // la ayuda es para el campo vacío; el aviso de lo que pasó se queda aunque la foto ya esté puesta
  if (!vacia && !nota) return null;
  return (
    <div className="foto-del-enlace">
      {vacia && (
        <button type="button" className="boton" disabled={!enlace.trim() || leyendo} aria-busy={leyendo} onClick={() => void traer()}>
          {leyendo ? "Leyendo…" : "Traer la foto del enlace"}
        </button>
      )}
      <p role="status" className={nota?.error ? "error" : undefined}>
        {nota?.texto}
      </p>
    </div>
  );
}
