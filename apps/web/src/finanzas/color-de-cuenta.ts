import { MARCAS, pesosToCents } from "@nodo/core";

const marcaDe = (logo: string | null | undefined) => (logo ? MARCAS.find((m) => m.id === logo || m.dominio === logo) : undefined);

// los bancos sin color en el catálogo de marcas; de los demás no se inventa uno: llevan el del área
const COLOR: Record<string, string> = { bbva: "1464A5", santander: "EC0000", banorte: "EB0029" };
const VERDE_EFECTIVO = "2F6B4F";

/** El color de la tarjeta: las que se conocen por su metal, por su nombre; las demás, el de su marca. */
export function colorDeCuenta(c: { nombre: string; clase: string; logo?: string | null }): string | null {
  const marca = marcaDe(c.logo);
  if (marca?.id === "americanexpress") {
    if (/\b(gold|oro)\b/i.test(c.nombre)) return "B08D3E";
    if (/platin/i.test(c.nombre)) return "7C8791";
  }
  return (marca && (COLOR[marca.id] ?? marca.color)) ?? (c.clase === "efectivo" ? VERDE_EFECTIVO : null);
}

/** El mismo tono, oscurecido lo justo para que el texto blanco se lea (contraste de 4.5 o más). */
export function legibleConBlanco(hex: string): string {
  let rgb = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const luz = () => {
    const [r, g, b] = rgb.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  while (1.05 / (luz() + 0.05) < 4.5) rgb = rgb.map((v) => Math.floor(v * 0.95));
  return `#${rgb.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

export interface CuentaDeTarjeta {
  cuenta: string;
  version: number;
  nombre: string;
  clase: string;
  moneda: string;
  saldo: string;
  valor: string;
  terminaciones?: string[] | null;
  logo?: string | null;
  tanda?: boolean;
}
export interface GrupoDeCuentas {
  clave: string;
  /** El nombre del banco, o el de la cuenta si está sola. */
  nombre: string;
  moneda: string;
  cuentas: CuentaDeTarjeta[];
  /** En centavos: lo que hay en las cuentas y, aparte, lo que se debe; nunca se restan entre sí. */
  tiene: number;
  debe: number;
}

export const esDeuda = (c: Pick<CuentaDeTarjeta, "clase">) => c.clase === "credito" || c.clase === "prestamo";
const centavos = (monto: string) => pesosToCents(monto) ?? 0;
const deCuenta = (c: CuentaDeTarjeta) => (esDeuda(c) ? centavos(c.saldo) : centavos(c.valor));

/** Una tarjeta por banco y moneda; la que no tiene banco conocido va sola. Primero donde hay más dinero en juego. */
export function porBanco(cuentas: CuentaDeTarjeta[]): GrupoDeCuentas[] {
  const grupos = new Map<string, CuentaDeTarjeta[]>();
  for (const c of cuentas) {
    const marca = marcaDe(c.logo)?.id ?? c.logo;
    const clave = marca ? `${marca}:${c.moneda}` : c.cuenta;
    grupos.set(clave, [...(grupos.get(clave) ?? []), c]);
  }
  return [...grupos]
    .map(([clave, lista]) => {
      const suyas = [...lista].sort((a, b) => Math.abs(deCuenta(b)) - Math.abs(deCuenta(a)));
      const montos = suyas.map(deCuenta);
      return {
        clave,
        nombre: suyas.length > 1 ? (marcaDe(suyas[0]!.logo)?.nombre ?? suyas[0]!.nombre) : suyas[0]!.nombre,
        moneda: suyas[0]!.moneda,
        cuentas: suyas,
        // un saldo a favor en una tarjeta es dinero suyo; una cuenta en negativo, una deuda
        tiene: montos.filter((m) => m > 0).reduce((a, m) => a + m, 0),
        debe: montos.filter((m) => m < 0).reduce((a, m) => a - m, 0),
      };
    })
    .sort((a, b) => b.tiene + b.debe - a.tiene - a.debe);
}
