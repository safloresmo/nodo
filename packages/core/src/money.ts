export const CURRENCIES = ["MXN", "USD"] as const;
export type Currency = (typeof CURRENCIES)[number];

export const isCurrency = (value: unknown): value is Currency => CURRENCIES.includes(value as Currency);

/** Los centavos son siempre un entero seguro: nunca un decimal. */
export const isCents = (value: unknown): value is number => Number.isSafeInteger(value);

// [forma, separador de millares que se quita]. Con tres cifras tras un solo separador ("1.234") son millares.
const FORMS: readonly (readonly [RegExp, RegExp])[] = [
  [/^[1-9]\d{0,2}(?:,\d{3})+(?:\.\d{1,2})?$/, /,/g],
  [/^[1-9]\d{0,2}(?:\.\d{3})+(?:,\d{1,2})?$/, /\./g],
  [/^[1-9]\d{0,2}(?:[  ]\d{3})+(?:[.,]\d{1,2})?$/, /[  ]/g],
  [/^\d+(?:[.,]\d{1,2})?$/, /$^/g],
];
const PLAIN_ONLY = FORMS.slice(-1);

/**
 * "$1,234.56", "1.234,56", "1 234,50" o 1234.5 a centavos, sin aritmética de punto flotante sobre pesos.
 * Devuelve null si el texto no se entiende, trae más de 2 decimales o no cabe en un entero seguro.
 */
export function pesosToCents(input: unknown): number | null {
  if (typeof input === "number" && !Number.isFinite(input)) return null;
  if (typeof input !== "number" && typeof input !== "string") return null;
  let text = String(input).trim();
  let negative = false;
  const takeSign = () => {
    if (!negative && text.startsWith("-")) {
      negative = true;
      text = text.slice(1).trim();
    }
  };
  takeSign();
  if (typeof input === "string") {
    text = (/^(?:MX\$|US\$|MXN|USD|\$)\s*(.+)$/i.exec(text) ?? /^(.+?)\s*(?:MX\$|US\$|MXN|USD|\$)$/i.exec(text))?.[1] ?? text;
    takeSign();
  }
  const form = (typeof input === "number" ? PLAIN_ONLY : FORMS).find(([re]) => re.test(text));
  if (!form) return null;
  const [whole = "", fraction = ""] = text.replace(form[1], "").replace(",", ".").split(".");
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(cents)) return null;
  return negative && cents !== 0 ? -cents : cents;
}

/** Centavos a un texto de pesos exacto, "1234.56". */
export function centsToPesos(cents: number): string {
  if (!isCents(cents)) throw new RangeError("los centavos deben ser un entero");
  const abs = Math.abs(cents);
  return `${cents < 0 ? "-" : ""}${Math.trunc(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

/** Para mostrar: "$1,234.56 MXN". */
export function formatMoney(cents: number, currency: Currency): string {
  const [whole = "", fraction = ""] = centsToPesos(Math.abs(cents)).split(".");
  const sign = cents < 0 ? "-" : "";
  return `${sign}$${whole.replace(/\B(?=(\d{3})+$)/g, ",")}.${fraction} ${currency}`;
}

/**
 * El único redondeo del dinero: mitades hacia afuera del cero, también en negativos (-2.5 da -3). Corrige el ruido
 * binario (1.005 * 100) cuando el valor es pequeño. Lo usan el motor de fórmulas y los cálculos de Finanzas.
 */
export function redondeoMitad(x: number): number {
  const a = Math.abs(x);
  if (a >= 2 ** 52) return x;
  const limpio = a < 1e9 ? Number(a.toPrecision(12)) : a;
  const r = Math.floor(limpio + 0.5);
  return x < 0 && r !== 0 ? -r : r;
}
