import { FORMAS } from "@nodo/blocks/cliente";
import type { FieldDef, FieldType } from "@nodo/core";
import type { ReactNode } from "react";
import { useAccion } from "../lib/api.ts";
import { hoyLocal } from "../lib/formato.ts";
import { Campo, Selector } from "../ui/Campo.tsx";
import { type Coleccion, NUMERICOS, etiquetaDe, visibles } from "./campos.ts";

// El formulario de las opciones de un bloque. Las opciones son las que valida @nodo/blocks;
// aquí solo se ofrecen los campos que cada opción acepta, para que el servidor casi nunca rechace.

export type Opts = Record<string, any>;
export interface ColeccionDelArea {
  coleccion: string;
  nombre: string;
}

export const NOMBRES: Record<string, string> = { cifra: "Cifra", tira: "Tira de cifras", lista: "Lista", fichas: "Fichas", galeria: "Galería de fotos", linea: "Línea", barras: "Barras", progreso: "Progreso", calendario: "Calendario", composicion: "Composición", comparacion: "Comparación", mapa: "Mapa de calor" };
export const ANCHO_INICIAL: Record<string, number> = { cifra: 4, tira: 12, lista: 6, fichas: 6, galeria: 12, linea: 6, barras: 6, progreso: 4, calendario: 8, composicion: 6, comparacion: 6, mapa: 6 };

export function inicial(tipo: string, coleccion?: string): Opts {
  const c = coleccion ? { coleccion } : {};
  switch (tipo) {
    case "tira":
      return { cifras: [{ ...c, operacion: "cuenta" }, { ...c, operacion: "cuenta" }] };
    case "cifra":
    case "progreso":
      return { ...c, operacion: "cuenta" };
    case "lista":
    case "fichas":
      return { ...c, campos: [], limite: 10 };
    case "galeria":
      return { ...c, campos: [], limite: 12 };
    case "linea":
      return { ...c, operacion: "suma", agrupar: "mes" };
    case "barras":
    case "composicion":
      return { ...c, operacion: "cuenta", agrupar_por: { campo: "" } };
    case "comparacion":
      return { ...c, periodo: "mes" };
    case "mapa":
      return { ...c, semanas: 12 };
    default:
      return { ...c, vista: "mes" };
  }
}

const vacio = (v: unknown) => v === undefined || v === null || v === "" || (typeof v === "number" && Number.isNaN(v));

/** Lo que se manda al servidor: sin opciones en blanco ni condiciones a medias. */
export function limpiar(tipo: string, o: Opts): Opts {
  const salida: Opts = {};
  for (const [k, v] of Object.entries(o)) {
    if (vacio(v)) continue;
    if (k === "titulo") {
      if (String(v).trim()) salida[k] = String(v).trim();
    } else if (k === "filtro") {
      const f = (v as Opts[]).filter((x) => x.campo && !vacio(x.valor));
      if (f.length) salida[k] = f;
    } else if (k === "orden") {
      if (v.campo) salida[k] = v;
    } else if (k === "cifras") salida[k] = (v as Opts[]).map((c) => limpiar("cifra", c));
    else salida[k] = v;
  }
  if (tipo === "cifra" || tipo === "progreso") if (salida.operacion === "cuenta") delete salida.campo;
  return salida;
}

/** Lo primero que falta para poder guardar, o null. */
export function faltas(tipo: string, o: Opts): string | null {
  if (tipo === "tira") {
    for (const [i, c] of (o.cifras as Opts[]).entries()) {
      const f = faltas("cifra", c);
      if (f) return `Cifra ${i + 1}: ${f}`;
    }
    return null;
  }
  // un bloque que lee un resumen del módulo solo cambia de título y de forma
  if (o.resumen) return null;
  if (!o.coleccion) return "Elige la colección de donde lee el bloque.";
  switch (tipo) {
    case "cifra":
    case "progreso":
      if (o.operacion !== "cuenta" && !o.campo) return "Elige el campo que se calcula.";
      if (tipo === "progreso" && !(o.meta > 0)) return "Pon la meta: el valor que cuenta como 100 %.";
      return null;
    case "lista":
      return o.campos?.length ? null : "Elige al menos una columna.";
    case "fichas":
      return o.campo_titulo ? null : "Elige el campo que da el título de cada ficha.";
    case "galeria":
      return o.campo_imagen && o.campo_titulo ? null : !o.campo_imagen ? "Elige el campo de imagen: el que guarda la dirección de la foto." : "Elige el campo que da el título de cada tarjeta.";
    case "linea":
      return o.campo_fecha && o.campo_valor ? null : "Elige el campo de fecha y el campo que se grafica.";
    case "barras":
    case "composicion":
      if (!(o.agrupar_por?.campo || o.agrupar_por?.campo_fecha)) return tipo === "barras" ? "Elige por qué se agrupan las barras." : "Elige por qué campo se reparte el total.";
      return o.operacion === "suma" && !o.campo_valor ? "Elige el campo que se suma." : null;
    case "comparacion":
    case "mapa":
      return o.campo_fecha ? null : "Elige el campo de fecha de cada registro.";
    default:
      return o.campo_fecha && o.campo_titulo ? null : "Elige el campo de fecha y el que se escribe en cada día.";
  }
}

type Campos = [string, FieldDef][];

function SelCampo({ etiqueta, valor, onChange, campos, tipos, opcional, ayuda }: { etiqueta: string; valor: string | undefined; onChange: (v: string | undefined) => void; campos: Campos; tipos?: FieldType[]; opcional?: boolean; ayuda?: string }) {
  const lista = tipos ? campos.filter(([, d]) => tipos.includes(d.tipo)) : campos;
  return (
    <Selector etiqueta={etiqueta} ayuda={ayuda ?? (lista.length === 0 ? "La colección no tiene un campo de este tipo." : undefined)} value={valor ?? ""} onChange={(e) => onChange(e.target.value || undefined)}>
      <option value="">{opcional ? "Ninguno" : "Elige un campo"}</option>
      {lista.map(([k, d]) => (
        <option key={k} value={k}>
          {etiquetaDe(k, d)}
        </option>
      ))}
    </Selector>
  );
}

function Seleccion({ etiqueta, valor, onChange, campos, max, ayuda }: { etiqueta: string; valor: string[]; onChange: (v: string[]) => void; campos: Campos; max: number; ayuda: string }) {
  return (
    <fieldset className="grupo">
      <legend>{etiqueta}</legend>
      <p className="pie">{ayuda}</p>
      {campos.map(([k, d]) => {
        const puesto = valor.indexOf(k);
        return (
          <label key={k} className="casilla">
            <input type="checkbox" checked={puesto >= 0} disabled={puesto < 0 && valor.length >= max} onChange={(e) => onChange(e.target.checked ? [...valor, k] : valor.filter((x) => x !== k))} />
            {etiquetaDe(k, d)}
            {puesto >= 0 && <span className="gris orden-columna">columna {puesto + 1}</span>}
          </label>
        );
      })}
    </fieldset>
  );
}

function Numero({ etiqueta, valor, onChange, factor = 1, ayuda, min, max }: { etiqueta: string; valor: number | undefined; onChange: (v: number | undefined) => void; factor?: number; ayuda?: string; min?: number; max?: number }) {
  return (
    <Campo
      etiqueta={etiqueta}
      ayuda={ayuda ?? (factor === 100 ? "En pesos." : undefined)}
      type="number"
      inputMode="decimal"
      step="any"
      min={min}
      max={max}
      value={valor === undefined ? "" : valor / factor}
      onChange={(e) => onChange(e.target.value === "" ? undefined : Math.round(Number(e.target.value) * factor * 100) / 100)}
    />
  );
}

const OPERACIONES: [string, string][] = [
  ["suma", "Suma"],
  ["cuenta", "Cuenta de registros"],
  ["promedio", "Promedio"],
  ["ultimo", "Último valor"],
];
const ROTULO_FORMA: Record<string, string> = { area: "Área", linea: "Línea", barras: "Barras", columnas: "Columnas", filas: "Filas", dona: "Dona", apilada: "Barra apilada", barra: "Barra", anillo: "Anillo", medidor: "Medidor", acumulada: "Acumulado día a día", bloques: "Bloques", vasos: "Vasos" };
const PERIODOS: [string, string][] = [
  ["dia", "Día"],
  ["semana", "Semana"],
  ["mes", "Mes"],
];

interface Props {
  tipo: string;
  valor: Opts;
  onChange: (v: Opts) => void;
  colecciones: ColeccionDelArea[];
}

export function FormularioBloque({ tipo, valor, onChange, colecciones }: Props) {
  if (tipo !== "tira") return <Cuerpo {...{ tipo, valor, onChange, colecciones }} />;
  const cifras: Opts[] = valor.cifras;
  const poner = (i: number, c: Opts) => onChange({ ...valor, cifras: cifras.map((x, j) => (j === i ? c : x)) });
  return (
    <>
      <Campo etiqueta="Título de la tira (opcional)" value={valor.titulo ?? ""} onChange={(e) => onChange({ ...valor, titulo: e.target.value })} maxLength={80} autoComplete="off" />
      {cifras.map((c, i) => (
        <fieldset key={i} className="grupo cifra-de-tira">
          <legend>Cifra {i + 1}</legend>
          <Cuerpo tipo="cifra" valor={c} onChange={(v) => poner(i, v)} colecciones={colecciones} />
          {cifras.length > 2 && (
            <button type="button" className="boton" onClick={() => onChange({ ...valor, cifras: cifras.filter((_, j) => j !== i) })}>
              Quitar esta cifra
            </button>
          )}
        </fieldset>
      ))}
      {cifras.length < 4 && (
        <div>
          <button type="button" className="boton" onClick={() => onChange({ ...valor, cifras: [...cifras, inicial("cifra", cifras.at(-1)?.coleccion)] })}>
            Añadir una cifra
          </button>
        </div>
      )}
    </>
  );
}

function Cuerpo({ tipo, valor, onChange, colecciones }: Props) {
  const esq = useAccion<Coleccion>(valor.coleccion ? "nucleo.describir_coleccion" : null, { coleccion: valor.coleccion });
  const campos: Campos = esq.datos ? visibles(esq.datos.campos) : [];
  const pon = (p: Opts) => onChange({ ...valor, ...p });
  const factor = (k?: string) => (campos.find(([x]) => x === k)?.[1].tipo === "dinero" ? 100 : 1);
  const conocida = !valor.coleccion || colecciones.some((c) => c.coleccion === valor.coleccion);

  const titulo = <Campo etiqueta="Título (opcional)" value={valor.titulo ?? ""} onChange={(e) => pon({ titulo: e.target.value })} maxLength={80} autoComplete="off" />;
  const coleccion = (
    <Selector
      etiqueta="Colección"
      ayuda={colecciones.length === 0 ? "Esta área no tiene colecciones. Crea una desde «Colecciones»." : "De dónde toma los datos este bloque."}
      value={valor.coleccion ?? ""}
      onChange={(e) => onChange({ titulo: valor.titulo, ...inicial(tipo, e.target.value) })}
    >
      <option value="">Elige una colección</option>
      {!conocida && <option value={valor.coleccion}>Otra colección</option>}
      {colecciones.map((c) => (
        <option key={c.coleccion} value={c.coleccion}>
          {c.nombre}
        </option>
      ))}
    </Selector>
  );

  const formas: readonly string[] | undefined = (FORMAS as Record<string, readonly string[]>)[tipo];
  const forma = formas && (
    <Selector etiqueta="Forma de la gráfica" ayuda="Con qué forma se dibuja al abrir el tablero; quien lo mira puede cambiarla." value={valor.forma ?? ""} onChange={(e) => pon({ forma: e.target.value || undefined })}>
      <option value="">La de siempre ({ROTULO_FORMA[formas[0]!] ?? formas[0]})</option>
      {formas.map((f) => (
        <option key={f} value={f}>
          {ROTULO_FORMA[f] ?? f}
        </option>
      ))}
    </Selector>
  );

  let cuerpo: ReactNode = null;
  if (valor.coleccion && esq.error) cuerpo = <p className="error-formulario" role="alert">{esq.error.message}</p>;
  else if (valor.coleccion && !esq.datos) cuerpo = <p className="gris">Cargando los campos de la colección…</p>;
  else if (valor.coleccion) {
    switch (tipo) {
      case "cifra":
      case "progreso":
        cuerpo = (
          <>
            <Selector etiqueta="Qué se calcula" value={valor.operacion ?? "cuenta"} onChange={(e) => pon({ operacion: e.target.value, ...(e.target.value === "cuenta" ? { campo: undefined } : {}) })}>
              {OPERACIONES.map(([v, t]) => (
                <option key={v} value={v}>
                  {t}
                </option>
              ))}
            </Selector>
            {valor.operacion !== "cuenta" && <SelCampo etiqueta="Campo" valor={valor.campo} onChange={(v) => pon({ campo: v })} campos={campos} tipos={NUMERICOS} ayuda={campos.some(([, d]) => NUMERICOS.includes(d.tipo)) ? "Solo campos de número o de dinero." : undefined} />}
            <Numero etiqueta={tipo === "progreso" ? "Meta (el 100 %)" : "Meta (opcional)"} valor={valor.meta} onChange={(v) => pon({ meta: v })} factor={valor.operacion === "cuenta" ? 1 : factor(valor.campo)} />
          </>
        );
        break;
      case "lista":
        cuerpo = (
          <>
            <Seleccion etiqueta="Columnas" ayuda="De 1 a 4, en el orden en que las marques." valor={valor.campos ?? []} onChange={(v) => pon({ campos: v })} campos={campos} max={4} />
            <div className="dos">
              <SelCampo etiqueta="Ordenar por" valor={valor.orden?.campo} onChange={(v) => pon({ orden: v ? { campo: v, sentido: valor.orden?.sentido ?? "desc" } : undefined })} campos={campos} opcional ayuda="Sin orden, los más nuevos primero." />
              {valor.orden?.campo && (
                <Selector etiqueta="Sentido" value={valor.orden.sentido} onChange={(e) => pon({ orden: { ...valor.orden, sentido: e.target.value } })}>
                  <option value="asc">De menor a mayor</option>
                  <option value="desc">De mayor a menor</option>
                </Selector>
              )}
            </div>
            <Numero etiqueta="Cuántos registros" valor={valor.limite} onChange={(v) => pon({ limite: v })} min={1} max={50} ayuda="De 1 a 50." />
          </>
        );
        break;
      case "fichas":
        cuerpo = (
          <>
            <SelCampo etiqueta="Campo del título de cada ficha" valor={valor.campo_titulo} onChange={(v) => pon({ campo_titulo: v })} campos={campos} />
            <Seleccion etiqueta="Datos bajo el título" ayuda="De 0 a 4." valor={valor.campos ?? []} onChange={(v) => pon({ campos: v })} campos={campos} max={4} />
            <Numero etiqueta="Cuántas fichas" valor={valor.limite} onChange={(v) => pon({ limite: v })} min={1} max={50} ayuda="De 1 a 50." />
          </>
        );
        break;
      case "galeria":
        cuerpo = (
          <>
            <SelCampo etiqueta="Campo de la foto" valor={valor.campo_imagen} onChange={(v) => pon({ campo_imagen: v })} campos={campos} tipos={["imagen"]} ayuda={campos.some(([, d]) => d.tipo === "imagen") ? "Un campo de tipo foto: guarda la dirección de la imagen." : "La colección no tiene un campo de foto. Añádelo desde «Colecciones»."} />
            <SelCampo etiqueta="Campo del título de cada tarjeta" valor={valor.campo_titulo} onChange={(v) => pon({ campo_titulo: v })} campos={campos} />
            <Seleccion etiqueta="Datos bajo el título" ayuda="De 0 a 2, por ejemplo el precio y el estado." valor={valor.campos ?? []} onChange={(v) => pon({ campos: v })} campos={campos} max={2} />
            <SelCampo etiqueta="Enlace de la tarjeta (opcional)" valor={valor.campo_enlace} onChange={(v) => pon({ campo_enlace: v })} campos={campos} tipos={["enlace"]} opcional ayuda="Un campo de enlace: la tarjeta muestra el sitio al que lleva." />
            <SelCampo etiqueta="Descripción de la foto (opcional)" valor={valor.campo_alt} onChange={(v) => pon({ campo_alt: v })} campos={campos} tipos={["texto"]} opcional ayuda="Lo que lee un lector de pantalla; sin ella, se lee el título." />
            <Numero etiqueta="Cuántas tarjetas" valor={valor.limite} onChange={(v) => pon({ limite: v })} min={1} max={48} ayuda="De 1 a 48." />
          </>
        );
        break;
      case "linea":
        cuerpo = (
          <>
            <SelCampo etiqueta="Campo de fecha (eje horizontal)" valor={valor.campo_fecha} onChange={(v) => pon({ campo_fecha: v })} campos={campos} tipos={["fecha"]} />
            <SelCampo etiqueta="Campo que se grafica" valor={valor.campo_valor} onChange={(v) => pon({ campo_valor: v })} campos={campos} tipos={NUMERICOS} />
            <div className="dos">
              <Selector etiqueta="Cómo se junta cada periodo" value={valor.operacion ?? "suma"} onChange={(e) => pon({ operacion: e.target.value })}>
                <option value="suma">Suma</option>
                <option value="promedio">Promedio</option>
                <option value="ultimo">Último valor</option>
              </Selector>
              <Selector etiqueta="Un punto por" value={valor.agrupar ?? "mes"} onChange={(e) => pon({ agrupar: e.target.value })}>
                {PERIODOS.map(([v, t]) => (
                  <option key={v} value={v}>
                    {t}
                  </option>
                ))}
              </Selector>
            </div>
            <Numero etiqueta="Línea de referencia (opcional)" valor={valor.meta} onChange={(v) => pon({ meta: v })} factor={factor(valor.campo_valor)} />
          </>
        );
        break;
      case "composicion":
        cuerpo = (
          <>
            <SelCampo etiqueta="Campo de texto por el que se reparte" valor={valor.agrupar_por?.campo} onChange={(v) => pon({ agrupar_por: { campo: v ?? "" } })} campos={campos} tipos={["texto"]} />
            <Selector etiqueta="Qué se reparte" value={valor.operacion ?? "cuenta"} onChange={(e) => pon({ operacion: e.target.value, ...(e.target.value === "cuenta" ? { campo_valor: undefined } : {}) })}>
              <option value="cuenta">Cuántos registros hay</option>
              <option value="suma">La suma de un campo</option>
            </Selector>
            {valor.operacion === "suma" && <SelCampo etiqueta="Campo que se suma" valor={valor.campo_valor} onChange={(v) => pon({ campo_valor: v })} campos={campos} tipos={NUMERICOS} />}
          </>
        );
        break;
      case "comparacion":
      case "mapa":
        cuerpo = (
          <>
            <SelCampo etiqueta="Campo de fecha de cada registro" valor={valor.campo_fecha} onChange={(v) => pon({ campo_fecha: v })} campos={campos} tipos={["fecha"]} />
            <SelCampo etiqueta="Campo que se suma (sin él, se cuentan registros)" valor={valor.campo_valor} onChange={(v) => pon({ campo_valor: v })} campos={campos} tipos={NUMERICOS} opcional />
            {tipo === "comparacion" ? (
              <Selector etiqueta="Periodo" value={valor.periodo ?? "mes"} onChange={(e) => pon({ periodo: e.target.value })}>
                <option value="mes">Este mes contra el anterior</option>
                <option value="semana">Esta semana contra la anterior</option>
              </Selector>
            ) : (
              <Numero etiqueta="Semanas hacia atrás" valor={valor.semanas} onChange={(v) => pon({ semanas: v })} min={4} max={26} ayuda="De 4 a 26." />
            )}
          </>
        );
        break;
      case "barras": {
        const porFecha = valor.agrupar_por && "campo_fecha" in valor.agrupar_por;
        cuerpo = (
          <>
            <Selector etiqueta="Una barra por" value={porFecha ? "fecha" : "campo"} onChange={(e) => pon({ agrupar_por: e.target.value === "fecha" ? { campo_fecha: "", periodo: "mes" } : { campo: "" } })}>
              <option value="campo">Cada valor de un campo de texto</option>
              <option value="fecha">Cada día, semana o mes</option>
            </Selector>
            {porFecha ? (
              <div className="dos">
                <SelCampo etiqueta="Campo de fecha" valor={valor.agrupar_por.campo_fecha} onChange={(v) => pon({ agrupar_por: { ...valor.agrupar_por, campo_fecha: v ?? "" } })} campos={campos} tipos={["fecha"]} />
                <Selector etiqueta="Periodo" value={valor.agrupar_por.periodo} onChange={(e) => pon({ agrupar_por: { ...valor.agrupar_por, periodo: e.target.value } })}>
                  {PERIODOS.map(([v, t]) => (
                    <option key={v} value={v}>
                      {t}
                    </option>
                  ))}
                </Selector>
              </div>
            ) : (
              <SelCampo etiqueta="Campo de texto" valor={valor.agrupar_por?.campo} onChange={(v) => pon({ agrupar_por: { campo: v ?? "" } })} campos={campos} tipos={["texto"]} />
            )}
            <Selector etiqueta="Qué mide cada barra" value={valor.operacion ?? "cuenta"} onChange={(e) => pon({ operacion: e.target.value, ...(e.target.value === "cuenta" ? { campo_valor: undefined } : {}) })}>
              <option value="cuenta">Cuántos registros hay</option>
              <option value="suma">La suma de un campo</option>
            </Selector>
            {valor.operacion === "suma" && <SelCampo etiqueta="Campo que se suma" valor={valor.campo_valor} onChange={(v) => pon({ campo_valor: v })} campos={campos} tipos={NUMERICOS} />}
          </>
        );
        break;
      }
      case "calendario":
        cuerpo = (
          <>
            <SelCampo etiqueta="Campo de fecha" valor={valor.campo_fecha} onChange={(v) => pon({ campo_fecha: v })} campos={campos} tipos={["fecha"]} />
            <SelCampo etiqueta="Qué se escribe en cada día" valor={valor.campo_titulo} onChange={(v) => pon({ campo_titulo: v })} campos={campos} />
            <Selector etiqueta="Vista" value={valor.vista ?? "mes"} onChange={(e) => pon({ vista: e.target.value })}>
              <option value="mes">Mes</option>
              <option value="semana">Semana</option>
            </Selector>
          </>
        );
        break;
    }
    cuerpo = (
      <>
        {cuerpo}
        <Filtros valor={valor.filtro ?? []} onChange={(f) => pon({ filtro: f })} campos={campos} />
      </>
    );
  }

  return (
    <>
      {titulo}
      {forma}
      {coleccion}
      {cuerpo}
    </>
  );
}

const OPS: Record<string, string> = { igual: "es igual a", desde: "desde (incluido)", hasta: "hasta (incluido)" };

function Filtros({ valor, onChange, campos }: { valor: Opts[]; onChange: (v: Opts[]) => void; campos: Campos }) {
  const poner = (i: number, f: Opts) => onChange(valor.map((x, j) => (j === i ? f : x)));
  return (
    <fieldset className="grupo">
      <legend>Filtros</legend>
      <p className="pie">Solo cuentan los registros que cumplan todas las condiciones. Hasta 5.</p>
      {valor.map((f, i) => {
        const def = campos.find(([k]) => k === f.campo)?.[1];
        const rango = def && [...NUMERICOS, "fecha"].includes(def.tipo);
        const factor = def?.tipo === "dinero" ? 100 : 1;
        return (
          <div key={i} className="condicion">
            <Selector etiqueta="Campo" value={f.campo} onChange={(e) => poner(i, { campo: e.target.value, op: "igual", valor: campos.find(([k]) => k === e.target.value)?.[1].tipo === "booleano" ? true : "" })}>
              <option value="">Elige un campo</option>
              {campos.map(([k, d]) => (
                <option key={k} value={k}>
                  {etiquetaDe(k, d)}
                </option>
              ))}
            </Selector>
            <Selector etiqueta="Condición" value={f.op} disabled={!rango} onChange={(e) => poner(i, { ...f, op: e.target.value })}>
              {(rango ? ["igual", "desde", "hasta"] : ["igual"]).map((o) => (
                <option key={o} value={o}>
                  {OPS[o]}
                </option>
              ))}
            </Selector>
            <div className="condicion-valor">
              {def?.tipo === "fecha" ? (
                <>
                  <Campo etiqueta="Fecha" type="date" disabled={f.valor === "hoy"} value={f.valor === "hoy" ? hoyLocal() : (f.valor ?? "")} onChange={(e) => poner(i, { ...f, valor: e.target.value })} />
                  <label className="casilla">
                    <input type="checkbox" checked={f.valor === "hoy"} onChange={(e) => poner(i, { ...f, valor: e.target.checked ? "hoy" : "" })} />
                    Hoy
                  </label>
                </>
              ) : def?.tipo === "booleano" ? (
                <Selector etiqueta="Valor" value={String(f.valor)} onChange={(e) => poner(i, { ...f, valor: e.target.value === "true" })}>
                  <option value="true">Sí</option>
                  <option value="false">No</option>
                </Selector>
              ) : def && NUMERICOS.includes(def.tipo) ? (
                <Numero etiqueta="Valor" valor={typeof f.valor === "number" ? f.valor : undefined} onChange={(v) => poner(i, { ...f, valor: v ?? "" })} factor={factor} />
              ) : def?.opciones ? (
                <Selector etiqueta="Valor" value={f.valor ?? ""} onChange={(e) => poner(i, { ...f, valor: e.target.value })}>
                  <option value="">Elige un valor</option>
                  {def.opciones.map((o) => (
                    <option key={o}>{o}</option>
                  ))}
                </Selector>
              ) : (
                <Campo etiqueta="Valor" value={f.valor ?? ""} onChange={(e) => poner(i, { ...f, valor: e.target.value })} autoComplete="off" />
              )}
            </div>
            <button type="button" className="boton" onClick={() => onChange(valor.filter((_, j) => j !== i))}>
              Quitar condición
            </button>
          </div>
        );
      })}
      {valor.length < 5 && (
        <div>
          <button type="button" className="boton" onClick={() => onChange([...valor, { campo: "", op: "igual", valor: "" }])}>
            Añadir una condición
          </button>
        </div>
      )}
    </fieldset>
  );
}
