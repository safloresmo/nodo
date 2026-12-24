import { type ContextoDeFrase, leerFrase } from "@nodo/finanzas/frase";

// Entiende lo que se dicta al teléfono («gasté ochenta en tacos», «agrega leche al súper», «recuérdame pagar el agua mañana»).
// Sin red y sin adivinar: lo dudoso vuelve como una pregunta lista para decirse en voz alta.

export type Entendido =
  | { tipo: "gasto"; monto: number; concepto: string; cuenta: string | null; fecha: string | null }
  | { tipo: "ingreso" }
  | { tipo: "super"; cosas: { cosa: string; cantidad: string | null }[] }
  | { tipo: "tarea"; texto: string; vence: string | null }
  | { tipo: "duda"; decir: string };

export interface ContextoDeVoz {
  hoy: string;
  cuentas: ContextoDeFrase["cuentas"];
}

/** Sin acentos pero del mismo largo: lo que se busca en n se corta igual en el texto con acentos. */
const sin = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "");
const NFC = (s: string) => s.normalize("NFC");

const UNIDADES: Record<string, number> = { cero: 0, un: 1, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, dieciseis: 16, diecisiete: 17, dieciocho: 18, diecinueve: 19, veinte: 20, veintiun: 21, veintiuno: 21, veintiuna: 21, veintidos: 22, veintitres: 23, veinticuatro: 24, veinticinco: 25, veintiseis: 26, veintisiete: 27, veintiocho: 28, veintinueve: 29 };
const DECENAS: Record<string, number> = { treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60, setenta: 70, ochenta: 80, noventa: 90 };
const CENTENAS: Record<string, number> = { cien: 100, ciento: 100, doscientos: 200, doscientas: 200, trescientos: 300, trescientas: 300, cuatrocientos: 400, cuatrocientas: 400, quinientos: 500, quinientas: 500, seiscientos: 600, seiscientas: 600, setecientos: 700, setecientas: 700, ochocientos: 800, ochocientas: 800, novecientos: 900, novecientas: 900 };
const esMedio = (t: string | undefined) => t === "medio" || t === "media";

interface Numero {
  valor: number;
  /** Cuántas palabras ocupa. */
  largo: number;
  ambiguo: boolean;
}

/** Un grupo de menos de mil: «ciento veinte», «treinta y cinco», «quince». */
function grupo(t: string[], i: number): { v: number; j: number } | null {
  let v = 0;
  let j = i;
  if (t[j]! in CENTENAS) v += CENTENAS[t[j++]!]!;
  const x = t[j];
  if (x !== undefined && x in UNIDADES && UNIDADES[x]! >= 10) v += UNIDADES[t[j++]!]!;
  else if (x !== undefined && x in DECENAS) {
    v += DECENAS[t[j++]!]!;
    const u = t[j + 1];
    if (t[j] === "y" && u !== undefined && u in UNIDADES && UNIDADES[u]! < 10 && UNIDADES[u]! > 0) (v += UNIDADES[u]!), (j += 2);
  } else if (x !== undefined && x in UNIDADES) v += UNIDADES[t[j++]!]!;
  return j > i ? { v, j } : null;
}

/** El número escrito con palabras que empieza en tokens[i] (normalizados): de uno a novecientos noventa y nueve mil, con «y medio». */
export function leerNumero(tokens: string[], i: number): Numero | null {
  const g1 = grupo(tokens, i);
  let j = g1?.j ?? i;
  let valor = g1?.v ?? 0;
  if (tokens[j] === "mil") {
    const g2 = grupo(tokens, j + 1);
    valor = (g1?.v ?? 1) * 1000 + (g2?.v ?? 0);
    j = g2?.j ?? j + 1;
  } else if (!g1) return null;
  if (tokens[j] === "y" && esMedio(tokens[j + 1])) return { valor: valor + 0.5, largo: j + 2 - i, ambiguo: valor % 1000 === 0 };
  return { valor, largo: j - i, ambiguo: false };
}

const limpiarPunta = (t: string) => t.replace(/^[¿¡"'“‘(]+/, "").replace(/[.;:!?)"'”’]+$/, "");

/** Quita lo que Siri deja alrededor de cada palabra («Gasté 80 en tacos.») sin tocar «1,200» ni «80.50». */
export function limpiar(frase: string): string {
  return NFC(frase)
    .split(/\s+/)
    .map(limpiarPunta)
    .filter(Boolean)
    .join(" ");
}

const pesos = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));

/** Cambia los montos dichos con palabras por cifras, para el buscador de frases. Solo vale ≥ 10, o con «pesos» detrás: «dos tacos» no son 2 pesos. */
export function cifrasDeMonto(frase: string): { texto: string; ambiguo: boolean } {
  const t = frase.split(" ");
  const n = t.map((x) => sin(x).toLowerCase());
  const salida: string[] = [];
  let ambiguo = false;
  for (let i = 0; i < t.length; ) {
    const num = leerNumero(n, i);
    const pesosDetras = n[i + (num?.largo ?? 0)] === "peso" || n[i + (num?.largo ?? 0)] === "pesos";
    if (num && (num.valor >= 10 || pesosDetras) && num.valor > 0) {
      if (num.ambiguo) ambiguo = true;
      salida.push(pesos(num.valor));
      i += num.largo;
    } else salida.push(t[i++]!);
  }
  return { texto: salida.join(" "), ambiguo };
}

const MONEDA = "No entendí el monto. Repítelo con el número, por ejemplo «gasté 80 en tacos».";
const NO_ENTENDI = "No entendí. Puedes decir «gasté 80 en tacos», «agrega leche al súper» o «recuérdame pagar el agua mañana».";

const DIAS_DE_SEMANA = ["domingo", "lunes", "martes", "miercoles", "jueves", "viernes", "sabado"];
const sumar = (iso: string, d: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + d * 86_400_000).toISOString().slice(0, 10);

/** Corta de `o` (con acentos) lo que `re` encuentra en su versión sin acentos. */
function cortar(o: string, re: RegExp): { resto: string; hallado: RegExpExecArray | null } {
  const m = re.exec(sin(o));
  if (!m) return { resto: o, hallado: null };
  return { resto: `${o.slice(0, m.index)} ${o.slice(m.index + m[0].length)}`.replace(/\s+/g, " ").trim(), hallado: m };
}

const mayuscula = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

function entenderTarea(o: string, hoy: string): Entendido {
  let resto = cortar(o, /^(?:(?:por favor )?recuerdame(?: que)?|recordarme(?: que)?|recuerda(?: que)?|tengo que|tengo pendiente|(?:anota|agrega|anade|pon|crea|nueva)(?: una| la)? tarea(?: de)?|tarea|pendiente)(?:\s|$)/i).resto;
  let vence: string | null = null;
  const fecha = cortar(resto, /(?:^|\s)(?:para |de |el dia de )?(pasado manana|manana|hoy|el (?:lunes|martes|miercoles|jueves|viernes|sabado|domingo))(?=\s|$)/);
  if (fecha.hallado) {
    resto = fecha.resto;
    const c = fecha.hallado[1]!;
    if (c === "hoy") vence = hoy;
    else if (c === "manana") vence = sumar(hoy, 1);
    else if (c === "pasado manana") vence = sumar(hoy, 2);
    else {
      const hoyDia = new Date(`${hoy}T00:00:00Z`).getUTCDay();
      const falta = (DIAS_DE_SEMANA.indexOf(c.slice(3)) - hoyDia + 7) % 7 || 7;
      vence = sumar(hoy, falta);
    }
  }
  resto = resto.replace(/^(?:que |de |a )/i, "").trim();
  if (!resto) return { tipo: "duda", decir: "¿Qué quieres que te recuerde? Repítelo con la tarea, por ejemplo «recuérdame pagar el agua mañana»." };
  return { tipo: "tarea", texto: mayuscula(resto).slice(0, 200), vence };
}

const UNIDAD = "(kilos?|kgs?|litros?|lts?|gramos?|ml|piezas?|paquetes?|cajas?|bolsas?|botellas?|latas?|docenas?|barras?|frascos?|bultos?)";

function entenderSuper(o: string): Entendido {
  let r = o;
  r = cortar(r, /^(?:por favor )?(?:agrega(?:r|me|le)?|anade|anadir|anota(?:me)?|apunta(?:me)?|pon(?:me|le)?|mete|compra(?:r)?|necesito|necesitamos|hace(?:n)? falta|(?:me|nos) falta(?:n)?|falta(?:n)?|se acabo|se acabaron|ya no hay|ya no tengo)(?:\s|$)/).resto;
  r = cortar(r, /\s(?:a|al|en|para|de|a la lista del?|en la lista del?|de la lista del?)\s+(?:el\s+)?super(?:mercado)?$/).resto;
  r = cortar(r, /\s(?:a|en|de)\s+la\s+lista(?:\s+de\s+(?:compras|la compra))?$/).resto;
  r = cortar(r, /(?:^|\s)(?:al|en el|para el)\s+super(?:mercado)?(?=\s|$)/).resto;
  r = cortar(r, /^(?:que )/).resto;
  // «kilo y medio» es una sola cantidad, no dos cosas
  const piezas = r
    .replace(/\b(\w+) y medio\b/gi, "$1_y_medio")
    .split(/\s*,\s*|\s+y\s+|\s+e\s+(?=[ií])/i)
    .map((x) => x.replace(/_y_medio/g, " y medio").trim())
    .filter(Boolean);
  const cosas: { cosa: string; cantidad: string | null }[] = [];
  for (const p0 of piezas) {
    let p = cortar(p0, /^(?:unos|unas|el|la|los|las)\s+/).resto;
    let cantidad: string | null = null;
    const compuesta = cortar(p, /^(?:kilo|litro|docena)s? y medi[oa](?: de)?\s+/);
    if (compuesta.hallado) {
      cosas.push({ cosa: mayuscula(compuesta.resto).slice(0, 200), cantidad: compuesta.hallado[0].replace(/ de\s*$/, "").trim() });
      continue;
    }
    const toks = sin(p).toLowerCase().split(" ");
    const orig = p.split(" ");
    let k = 0;
    let cant = "";
    if (esMedio(toks[0])) (cant = "medio"), (k = 1);
    else if (/^\d+(?:[.,]\d+)?$/.test(toks[0]!)) (cant = toks[0]!.replace(",", ".")), (k = 1);
    else {
      const num = leerNumero(toks, 0);
      // un solo «un» o «una» es el artículo: «una caja de jabón» sí lleva cantidad, «un jabón» no
      if (num && !(num.valor === 1 && !new RegExp(`^${UNIDAD}$`).test(toks[1] ?? ""))) (cant = pesos(num.valor)), (k = num.largo);
      else if (num) k = num.largo;
    }
    const unidad = new RegExp(`^${UNIDAD}$`).exec(toks[k] ?? "");
    if (cant && unidad) cantidad = `${cant === "medio" ? "medio" : cant} ${orig[k]}`.trim(), (k += 1);
    else if (cant) cantidad = cant === "medio" ? null : cant;
    if (cant === "medio" && !unidad) k = 0;
    if (toks[k] === "de") k += 1;
    const cosa = orig.slice(k).join(" ").trim();
    if (!cosa) continue;
    cosas.push({ cosa: mayuscula(cosa).slice(0, 200), cantidad: cantidad ? cantidad.slice(0, 60) : null });
  }
  if (!cosas.length) return { tipo: "duda", decir: "¿Qué hace falta? Repítelo, por ejemplo «agrega leche y tortillas al súper»." };
  return { tipo: "super", cosas: cosas.slice(0, 15) };
}

export function entender(dictado: string, ctx: ContextoDeVoz): Entendido {
  const o = limpiar(dictado).toLowerCase();
  const n = sin(o);
  if (!o) return { tipo: "duda", decir: NO_ENTENDI };
  const hayMonto = /\d/.test(n) || /\b(?:cien|ciento|mil|diez|veinte|treinta|cuarenta|cincuenta|sesenta|setenta|ochenta|noventa|\w+cientos|\w+cientas)\b/.test(n);
  const dineroVerbo = /\b(?:gaste|gasto|pague|compre|cobre|me pagaron|me depositaron|ingreso|me costo|costo|salio en|registra)\b/.test(n);
  // «agrega leche al súper» es una lista; «gasté 350 en el súper» es un gasto
  const esSuper = /^(?:por favor )?(?:(?:me|nos) falta(?:n)?|hace(?:n)? falta|se acabo|se acabaron|ya no hay)\b/.test(n) || (/^(?:por favor )?(?:agrega|anade|anota|apunta|pon|mete|compra|necesito|necesitamos)/.test(n) && /\b(?:super|supermercado|lista)\b/.test(n));
  const esTarea = /^(?:por favor )?(?:recuerdame|recordarme|recuerda|tengo que|tengo pendiente|(?:anota|agrega|anade|pon|crea|nueva)(?: una| la)? tarea|tarea|pendiente)(?:\s|$)/.test(n);

  if (esTarea) return entenderTarea(o, ctx.hoy);
  if (esSuper) {
    if (hayMonto && dineroVerbo) return { tipo: "duda", decir: "No sé si es un gasto o algo para el súper. Dímelo por separado: «gasté 80 en tacos» o «agrega leche al súper»." };
    return entenderSuper(o);
  }
  if (!hayMonto && !dineroVerbo) return { tipo: "duda", decir: NO_ENTENDI };
  if (/\b(?:ingreso|cobre|me pagaron|me depositaron|nomina|me cayo)\b/.test(n)) return { tipo: "ingreso" };

  const { texto, ambiguo } = cifrasDeMonto(o.replace(/,(?=\s|$)/g, ""));
  if (ambiguo) return { tipo: "duda", decir: MONEDA };
  const f = leerFrase(texto, { hoy: ctx.hoy, cuentas: ctx.cuentas, categorias: [], movimientos: [] });
  if (f.cuentaDudosa) return { tipo: "duda", decir: "Dos cuentas coinciden con lo que dijiste. Repítelo con el nombre completo de la cuenta." };
  if (f.monto === null || f.dudas.length) return { tipo: "duda", decir: f.dudas.some((d) => d.startsWith("Veo más de un monto")) ? "Dime un solo monto por vez." : f.dudas.some((d) => d.includes("fecha")) ? "No entendí la fecha. Repítela, por ejemplo «ayer»." : MONEDA };
  // 100 000 pesos o más por voz es casi siempre un error de dictado
  if (f.monto >= 10_000_000) return { tipo: "duda", decir: "Ese monto es muy alto para anotarlo por voz. Anótalo desde Nodo." };
  if (!f.concepto) return { tipo: "duda", decir: "¿En qué fue? Repítelo con el comercio, por ejemplo «gasté 80 en tacos»." };
  return { tipo: "gasto", monto: f.monto, concepto: f.concepto, cuenta: f.cuenta, fecha: f.fecha };
}
