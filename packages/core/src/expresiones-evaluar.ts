// Evaluación total y acotada: ningún dato hace lanzar; lo que no se puede calcular es vacío con su motivo.
import { isCalendarDate, todayIn } from "./dates.ts";
import { type Currency, formatMoney, isCents, isCurrency, redondeoMitad } from "./money.ts";
import { type Compilacion, claveCampo } from "./expresiones-definir.ts";
import { type Limites, type Nodo, limitesConfigurados } from "./expresiones-sintaxis.ts";
import { campoDe, tiene } from "./expresiones-tipos.ts";

export interface Dinero {
  centavos: number;
  moneda: Currency;
}
/** Una fecha va como texto AAAA-MM-DD. */
export type Valor = null | number | string | boolean | Dinero;
export interface Resultado {
  valor: Valor;
  /** Solo si el valor es vacío: por qué. */
  motivo?: string;
}
export interface RegistroExpr {
  id: string;
  datos: Record<string, unknown>;
}
/** Lo único que la fórmula puede leer además del registro: relaciones, y solo a través de esto. */
export interface Fuente {
  obtener(coleccion: string, id: string): RegistroExpr | undefined;
  hijos(coleccion: string, relacion: string, idPadre: string): readonly RegistroExpr[];
}
/** El «hoy» entra desde fuera: o ya calculado, o el instante y la zona de quien mira. */
export interface Entorno {
  hoy?: string;
  ahora?: Date;
  zona?: string;
}

const esDinero = (v: unknown): v is Dinero => typeof v === "object" && v !== null;

// Fechas de calendario sin Date: el año 0-99 y los husos de Date dan sorpresas.
const diasDelMes = (y: number, m: number) => (m === 2 ? (y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0) ? 29 : 28) : [4, 6, 9, 11].includes(m) ? 30 : 31);
function diasDesdeCivil(y: number, m: number, d: number): number {
  const yy = m <= 2 ? y - 1 : y;
  const era = Math.floor(yy / 400);
  const yoe = yy - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  return era * 146097 + yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy - 719468;
}
function civilDesdeDias(z0: number): [number, number, number] {
  const z = z0 + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp < 10 ? mp + 3 : mp - 9;
  return [yoe + era * 400 + (m <= 2 ? 1 : 0), m, d];
}
function partes(f: unknown): [number, number, number] | null {
  if (!isCalendarDate(f)) return null;
  const y = Number(f.slice(0, 4));
  return y < 1 ? null : [y, Number(f.slice(5, 7)), Number(f.slice(8, 10))];
}
const dosCifras = (n: number) => String(n).padStart(2, "0");
const fechaTexto = (y: number, m: number, d: number) => (y < 1 || y > 9999 ? null : `${String(y).padStart(4, "0")}-${dosCifras(m)}-${dosCifras(d)}`);

export interface Evaluador {
  /** Un campo calculado de un registro. */
  evaluar(coleccion: string, registro: RegistroExpr, campo: string): Resultado;
  /** Todos los calculados de la colección, en el orden en que se pueden calcular. */
  evaluarTodos(coleccion: string, registro: RegistroExpr): Map<string, Resultado>;
  pasosUsados(): number;
}

interface Marco {
  coleccion: string;
  reg: RegistroExpr;
  hijo?: { coleccion: string; reg: RegistroExpr };
}

const MAX_ENCADENADOS = 16;

/** Un evaluador por petición: comparte el presupuesto de pasos y las lecturas de relaciones entre todos sus cálculos. */
export function crearEvaluador(comp: Compilacion, fuente: Fuente, entorno: Entorno, limitesParciales?: Partial<Limites>): Evaluador {
  const limites = limitesConfigurados({ ...comp.limites, ...limitesParciales });
  const st = { pasos: 0, agotado: false, nivel: 0, motivo: undefined as string | undefined };
  const memo = new WeakMap<object, Map<string, Resultado>>();
  const hijosCache = new Map<string, readonly RegistroExpr[] | null>();
  let hoyCache: string | null | undefined;

  const nulo = (motivo: string): null => {
    st.motivo = motivo;
    return null;
  };
  const paso = (): boolean => {
    if (st.agotado) return false;
    if (++st.pasos > limites.pasos) {
      st.agotado = true;
      st.motivo = "la fórmula es demasiado costosa (superó el presupuesto de cálculo)";
      return false;
    }
    return true;
  };
  const hoy = (): string | null => {
    if (hoyCache !== undefined) return hoyCache;
    let h: string | null = null;
    if (entorno.hoy !== undefined) h = isCalendarDate(entorno.hoy) ? entorno.hoy : null;
    else if (entorno.ahora instanceof Date && !Number.isNaN(entorno.ahora.getTime()) && typeof entorno.zona === "string") {
      try {
        h = todayIn(entorno.ahora, entorno.zona);
      } catch {
        h = null;
      }
    }
    return (hoyCache = h);
  };
  const num = (x: number): number | null => (Number.isFinite(x) ? (x === 0 ? 0 : x) : nulo("el resultado no es un número finito"));
  const cents = (x: number, moneda: Currency): Dinero | null => {
    const c = redondeoMitad(x);
    return Number.isSafeInteger(c) ? { centavos: c === 0 ? 0 : c, moneda } : nulo("el monto es demasiado grande");
  };

  function valorCampo(col: string, reg: RegistroExpr, clave: string): Valor {
    const def = campoDe(comp.esquemas, col, clave);
    if (!def) return nulo(`el campo «${clave}» no existe en «${col}»`);
    if (def.tipo === "calculado") return calculado(col, reg, clave);
    const datos = reg?.datos;
    if (typeof datos !== "object" || datos === null) return nulo("el registro no tiene datos");
    const raw: unknown = Object.hasOwn(datos, clave) ? datos[clave] : null;
    if (raw === null || raw === undefined || raw === "") return nulo(`el campo «${clave}» está vacío`);
    const malo = () => nulo(`el campo «${clave}» no tiene un valor válido`);
    switch (def.tipo) {
      case "numero":
        return typeof raw === "number" && Number.isFinite(raw) ? raw : malo();
      case "entero":
        return Number.isSafeInteger(raw) ? (raw as number) : malo();
      case "texto":
      case "enlace":
      case "imagen":
      case "relacion":
        return typeof raw === "string" ? raw : malo();
      case "fecha":
        return isCalendarDate(raw) && partes(raw) ? raw : malo();
      case "booleano":
        return typeof raw === "boolean" ? raw : malo();
      case "dinero": {
        if (!isCents(raw)) return malo();
        const m = isCurrency(def.moneda) ? def.moneda : def.moneda_en !== undefined && Object.hasOwn(datos, def.moneda_en) ? datos[def.moneda_en] : undefined;
        return isCurrency(m) ? { centavos: raw, moneda: m } : nulo(`no se sabe la moneda de «${clave}»`);
      }
      default:
        return malo();
    }
  }

  function calculado(col: string, reg: RegistroExpr, clave: string): Valor {
    const c = comp.compilados.get(claveCampo(col, clave));
    if (!c) return nulo(`el campo calculado «${clave}» tiene errores en su fórmula`);
    const llave = reg?.datos;
    if (typeof llave !== "object" || llave === null) return nulo("el registro no tiene datos");
    let mio = memo.get(llave);
    const hecho = mio?.get(clave);
    if (hecho) {
      if (hecho.valor === null) st.motivo = hecho.motivo;
      return hecho.valor;
    }
    if (st.nivel >= MAX_ENCADENADOS) return nulo("hay demasiados campos calculados encadenados");
    st.nivel++;
    const valor = ev(c.ast, { coleccion: col, reg });
    st.nivel--;
    if (!st.agotado) {
      if (!mio) memo.set(llave, (mio = new Map()));
      mio.set(clave, { valor, ...(valor === null ? { motivo: st.motivo } : {}) });
    }
    return valor;
  }

  function listaHijos(col: string, rel: string, id: unknown): readonly RegistroExpr[] | null {
    if (typeof id !== "string") {
      nulo("el registro no tiene id para buscar sus relacionados");
      return null;
    }
    const k = `${col}\u0000${rel}\u0000${id}`;
    if (hijosCache.has(k)) return hijosCache.get(k)!;
    let lista: readonly RegistroExpr[] | null = null;
    try {
      const r = fuente.hijos(col, rel, id);
      if (Array.isArray(r)) lista = r;
    } catch {
      lista = null;
    }
    if (lista === null) nulo(`no se pudieron leer los registros de «${col}»`);
    else if (lista.length > limites.registrosRelacionados) {
      nulo(`«${col}» tiene ${lista.length} registros relacionados y el límite para una fórmula es ${limites.registrosRelacionados}`);
      lista = null;
    }
    hijosCache.set(k, lista);
    return lista;
  }

  function ev(n: Nodo, m: Marco): Valor {
    if (!paso()) return null;
    switch (n.k) {
      case "num":
      case "txt":
      case "bool":
        return n.v;
      case "vacio":
        return nulo("el valor es vacío");
      case "ref":
        return evRef(n, m);
      case "neg": {
        const v = ev(n.x, m);
        if (v === null) return null;
        if (typeof v === "number") return num(-v);
        return esDinero(v) ? cents(-v.centavos, v.moneda) : nulo("no se puede cambiar el signo de ese valor");
      }
      case "no": {
        const v = ev(n.x, m);
        return v === null ? null : typeof v === "boolean" ? !v : nulo("«no» pide verdadero/falso");
      }
      case "bin":
        return evBin(n, m);
      case "fn":
        return n.agg ? evAgregado(n, m) : evFn(n, m);
    }
  }

  function evRef(n: Extract<Nodo, { k: "ref" }>, m: Marco): Valor {
    const r = n.r;
    if (!r?.clave) return nulo("la fórmula no está comprobada");
    if (r.via === "campo") return valorCampo(r.coleccion, m.reg, r.clave);
    if (r.via === "hijo") return m.hijo ? valorCampo(m.hijo.coleccion, m.hijo.reg, r.clave) : nulo("no hay registro relacionado que leer");
    if (r.via === "salto") {
      const id = valorCampo(m.coleccion, m.reg, r.relacion!);
      if (id === null) return nulo(`la relación «${r.relacion}» está vacía`);
      let destino: RegistroExpr | undefined;
      try {
        destino = typeof id === "string" ? fuente.obtener(r.coleccion, id) : undefined;
      } catch {
        destino = undefined;
      }
      return destino ? valorCampo(r.coleccion, destino, r.clave) : nulo(`la relación «${r.relacion}» apunta a un registro que no existe o que no se puede leer`);
    }
    return nulo("un resumen no puede usarse así");
  }

  const mismaMoneda = (a: Dinero, b: Dinero): boolean => a.moneda === b.moneda || nulo(`no se pueden mezclar ${a.moneda} y ${b.moneda}`) === true;

  function evBin(n: Extract<Nodo, { k: "bin" }>, m: Marco): Valor {
    const { op } = n;
    if (op === "y" || op === "o") {
      const corto = op === "o";
      const a = ev(n.a, m);
      if (a === corto) return corto;
      const ma = st.motivo;
      const b = ev(n.b, m);
      if (b === corto) return corto;
      if ((a !== null && typeof a !== "boolean") || (b !== null && typeof b !== "boolean")) return nulo(`«${op}» pide verdadero/falso`);
      if (a === null || b === null) {
        if (a === null) st.motivo = ma;
        return null;
      }
      return !corto;
    }
    const a = ev(n.a, m);
    if (a === null) return null;
    const b = ev(n.b, m);
    if (b === null) return null;
    if (op === "=" || op === "<>" || op === "<" || op === "<=" || op === ">" || op === ">=") {
      let x: number | string | boolean;
      let y: number | string | boolean;
      if (esDinero(a) && esDinero(b)) {
        if (!mismaMoneda(a, b)) return null;
        [x, y] = [a.centavos, b.centavos];
      } else if (typeof a === typeof b && !esDinero(a) && !esDinero(b)) [x, y] = [a, b];
      else return nulo("no se pueden comparar valores de distinto tipo");
      if (typeof x === "boolean" && op !== "=" && op !== "<>") return nulo("con verdadero/falso solo vale = y <>");
      return op === "=" ? x === y : op === "<>" ? x !== y : op === "<" ? x < y : op === "<=" ? x <= y : op === ">" ? x > y : x >= y;
    }
    if (typeof a === "number" && typeof b === "number") {
      if (op === "/" && b === 0) return nulo("división entre cero");
      return num(op === "+" ? a + b : op === "-" ? a - b : op === "*" ? a * b : a / b);
    }
    if (esDinero(a) && esDinero(b)) {
      if (!mismaMoneda(a, b)) return null;
      if (op === "+" || op === "-") {
        const c = op === "+" ? a.centavos + b.centavos : a.centavos - b.centavos;
        return Number.isSafeInteger(c) ? { centavos: c, moneda: a.moneda } : nulo("el monto es demasiado grande");
      }
      if (op === "/") return b.centavos === 0 ? nulo("división entre cero") : num(a.centavos / b.centavos);
    } else if (esDinero(a) && typeof b === "number" && (op === "*" || op === "/")) {
      if (op === "/" && b === 0) return nulo("división entre cero");
      return cents(op === "*" ? a.centavos * b : a.centavos / b, a.moneda);
    } else if (typeof a === "number" && esDinero(b) && op === "*") return cents(a * b.centavos, b.moneda);
    return nulo("esos valores no se pueden operar entre sí");
  }

  const comparable = (a: Valor, b: Valor): number | null => {
    if (typeof a === "number" && typeof b === "number") return a - b;
    if (typeof a === "string" && typeof b === "string") return a < b ? -1 : a > b ? 1 : 0;
    if (esDinero(a) && esDinero(b)) return mismaMoneda(a, b) ? a.centavos - b.centavos : null;
    nulo("no se pueden comparar valores de distinto tipo");
    return null;
  };

  function evFn(n: Extract<Nodo, { k: "fn" }>, m: Marco): Valor {
    const args = n.args;
    const unico = (): Valor => ev(args[0]!, m);
    switch (n.nombre) {
      case "si": {
        const c = unico();
        if (c === null) return null;
        return typeof c === "boolean" ? ev(args[c ? 1 : 2]!, m) : nulo("la condición de si() no es verdadero/falso");
      }
      case "vacio": {
        const antes = st.motivo;
        const v = unico();
        st.motivo = antes;
        return v === null || v === "";
      }
      case "o_si_vacio": {
        const a = unico();
        return a !== null && a !== "" ? a : ev(args[1]!, m);
      }
      case "y":
      case "o": {
        let visto: string | undefined;
        const corto = n.nombre === "o";
        for (const a of args) {
          const v = ev(a, m);
          if (v === corto) return corto;
          if (v === null) visto ??= st.motivo ?? "";
          else if (typeof v !== "boolean") return nulo(`«${n.nombre}» pide verdadero/falso`);
        }
        if (visto !== undefined) {
          st.motivo = visto;
          return null;
        }
        return !corto;
      }
      case "no": {
        const v = unico();
        return v === null ? null : typeof v === "boolean" ? !v : nulo("no() pide verdadero/falso");
      }
      case "redondear": {
        const x = unico();
        if (x === null) return null;
        let d = 0;
        if (args[1]) {
          const dv = ev(args[1], m);
          if (dv === null) return null;
          if (typeof dv !== "number" || !Number.isInteger(dv)) return nulo("los decimales de redondear() deben ser un entero");
          d = dv;
        }
        if (typeof x === "number") {
          if (d < 0 || d > 9) return nulo("los decimales de redondear() van de 0 a 9");
          return num(redondeoMitad(x * 10 ** d) / 10 ** d);
        }
        if (!esDinero(x)) return nulo("redondear() pide un número o dinero");
        if (d < 0 || d > 2) return nulo("los decimales de redondear() un monto van de 0 a 2");
        const paso = 10 ** (2 - d);
        const a = Math.abs(x.centavos);
        let q = Math.trunc(a / paso);
        if (2 * (a - q * paso) >= paso) q++;
        return { centavos: x.centavos < 0 && q !== 0 ? -q * paso : q * paso, moneda: x.moneda };
      }
      case "abs": {
        const x = unico();
        if (x === null) return null;
        return typeof x === "number" ? Math.abs(x) : esDinero(x) ? { centavos: Math.abs(x.centavos), moneda: x.moneda } : nulo("abs() pide un número o dinero");
      }
      case "min":
      case "max": {
        let mejor: Valor = null;
        for (const [i, a] of args.entries()) {
          const v = ev(a, m);
          if (v === null) return null;
          if (i === 0) mejor = v;
          else {
            const c = comparable(v, mejor);
            if (c === null) return null;
            if (n.nombre === "min" ? c < 0 : c > 0) mejor = v;
          }
        }
        return mejor;
      }
      case "hoy": {
        const h = hoy();
        return h ?? nulo("no se pudo saber la fecha de hoy");
      }
      case "dias_entre": {
        const a = unico();
        if (a === null) return null;
        const b = ev(args[1]!, m);
        if (b === null) return null;
        const pa = partes(a);
        const pb = partes(b);
        return pa && pb ? diasDesdeCivil(...pb) - diasDesdeCivil(...pa) : nulo("dias_entre() pide dos fechas");
      }
      case "sumar_dias":
      case "sumar_meses": {
        const f = unico();
        if (f === null) return null;
        const k = ev(args[1]!, m);
        if (k === null) return null;
        const p = partes(f);
        if (!p || typeof k !== "number" || !Number.isInteger(k) || Math.abs(k) > 4_000_000) return nulo(`${n.nombre}() pide una fecha y una cantidad entera razonable`);
        if (n.nombre === "sumar_dias") {
          const [y, mm, d] = civilDesdeDias(diasDesdeCivil(...p) + k);
          return fechaTexto(y, mm, d) ?? nulo("la fecha resultante se sale de los años 1 a 9999");
        }
        const total = p[0] * 12 + (p[1] - 1) + k;
        const y = Math.floor(total / 12);
        const mm = total - y * 12 + 1;
        return fechaTexto(y, mm, Math.min(p[2], diasDelMes(y, mm))) ?? nulo("la fecha resultante se sale de los años 1 a 9999");
      }
      case "mes":
      case "anio": {
        const f = unico();
        if (f === null) return null;
        const p = partes(f);
        return p ? (n.nombre === "mes" ? p[1] : p[0]) : nulo(`${n.nombre}() pide una fecha`);
      }
      case "concatenar": {
        let s = "";
        for (const a of args) {
          const v = ev(a, m);
          s += v === null ? "" : typeof v === "string" ? v : typeof v === "number" ? String(v) : typeof v === "boolean" ? (v ? "verdadero" : "falso") : formatMoney(v.centavos, v.moneda);
          if (s.length > limites.textoResultado) return nulo(`el texto supera ${limites.textoResultado} caracteres`);
        }
        return s;
      }
      case "longitud": {
        const t = unico();
        if (t === null) return null;
        if (typeof t !== "string") return nulo("longitud() pide un texto");
        let c = 0;
        for (const _ of t) c++;
        return c;
      }
      case "minusculas":
      case "mayusculas": {
        const t = unico();
        if (t === null) return null;
        if (typeof t !== "string") return nulo(`${n.nombre}() pide un texto`);
        const r = n.nombre === "minusculas" ? t.toLowerCase() : t.toUpperCase();
        return r.length > limites.textoResultado ? nulo(`el texto supera ${limites.textoResultado} caracteres`) : r;
      }
    }
    return nulo(`la función «${n.nombre}» no está comprobada`);
  }

  function evAgregado(n: Extract<Nodo, { k: "fn" }>, m: Marco): Valor {
    const ref = n.args[0];
    const r = ref?.k === "ref" ? ref.r : undefined;
    if (!r || r.via !== "hijos") return nulo("la fórmula no está comprobada");
    const hijos = listaHijos(r.coleccion, r.relacion!, m.reg?.id);
    if (hijos === null) return null;
    let cuenta = 0;
    let suma = 0;
    let centavos = 0;
    let moneda: Currency | undefined = isCurrency(r.dinero) ? r.dinero : undefined;
    let mejor: Valor = null;
    for (const h of hijos) {
      if (!paso()) return null;
      if (n.args[1]) {
        const antes = st.motivo;
        const c = ev(n.args[1], { ...m, hijo: { coleccion: r.coleccion, reg: h } });
        st.motivo = antes;
        if (st.agotado) return null;
        if (c !== true) continue;
      }
      if (n.nombre === "cuenta") {
        cuenta++;
        continue;
      }
      const antes = st.motivo;
      const v = valorCampo(r.coleccion, h, r.clave!);
      st.motivo = antes;
      if (st.agotado) return null;
      if (v === null) continue;
      if (n.nombre === "minimo" || n.nombre === "maximo") {
        if (mejor === null) mejor = v;
        else {
          const c = comparable(v, mejor);
          if (c === null) return null;
          if (n.nombre === "minimo" ? c < 0 : c > 0) mejor = v;
        }
        cuenta++;
        continue;
      }
      if (typeof v === "number") suma += v;
      else if (esDinero(v)) {
        moneda ??= v.moneda;
        if (v.moneda !== moneda) return nulo(`los montos de «${r.coleccion}.${r.clave}» están en monedas distintas (${moneda} y ${v.moneda})`);
        centavos += v.centavos;
        if (!Number.isSafeInteger(centavos)) return nulo("el monto es demasiado grande");
      } else return nulo(`no se puede sumar «${r.coleccion}.${r.clave}»`);
      cuenta++;
    }
    switch (n.nombre) {
      case "cuenta":
        return cuenta;
      case "minimo":
      case "maximo":
        return mejor ?? nulo(`no hay valores en «${r.coleccion}.${r.clave}»`);
      case "suma":
        return r.dinero === undefined ? num(suma) : moneda ? { centavos, moneda } : nulo("no hay registros para saber la moneda");
      default:
        if (cuenta === 0) return nulo(`no hay valores que promediar en «${r.coleccion}.${r.clave}»`);
        return r.dinero === undefined ? num(suma / cuenta) : moneda ? cents(centavos / cuenta, moneda) : null;
    }
  }

  function seguro(coleccion: string, registro: RegistroExpr, campo: string): Resultado {
    st.motivo = undefined;
    try {
      const c = comp.compilados.get(claveCampo(coleccion, campo));
      if (!c) return { valor: null, motivo: `el campo calculado «${campo}» no existe o su fórmula tiene errores` };
      const v = calculado(coleccion, registro, campo);
      return v === null ? { valor: null, motivo: st.motivo ?? "el resultado es vacío" } : { valor: v };
    } catch {
      return { valor: null, motivo: "no se pudo calcular la fórmula" };
    }
  }

  return {
    evaluar: seguro,
    evaluarTodos(coleccion, registro) {
      const salida = new Map<string, Resultado>();
      for (const o of comp.orden) if (o.coleccion === coleccion && tiene(comp.esquemas[coleccion]?.campos, o.campo)) salida.set(o.campo, seguro(coleccion, registro, o.campo));
      return salida;
    },
    pasosUsados: () => st.pasos,
  };
}
