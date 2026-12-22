import { pesosToCents } from "@nodo/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { ErrorDeAccion } from "../lib/api.ts";
import { pesos, pesosEnteros } from "../lib/formato.ts";
import { useOculto } from "../lib/useOculto.ts";
import { PALABRA } from "../lib/oculto.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Cancelada, useDinero } from "./dinero.tsx";
import { DibujoDeCuenta } from "./AmigosDibujos.tsx";
import { colorDePersona, useNombre } from "./TandasDibujos.tsx";

// Cuentas entre amigos: lo que comparten la lista y el detalle. El dinero llega del servidor como texto en pesos («1000.00»).

export interface PersonaDeCuenta { persona: string; nombre: string; numero: number; tuyo: boolean; puso: string; le_tocaba: string; pagado: string; recibido: string; saldo: string }
export interface ParteDeGasto { persona: string; nombre: string | null; monto: string; unidades: number | null; pedido: string | null }
export interface GastoDeCuenta {
  gasto: string;
  concepto: string;
  monto: string;
  fecha: string;
  division: "igual" | "partes" | "consumo";
  pago: string;
  pago_nombre: string | null;
  tu_parte: string;
  compartido: string | null;
  anotado: boolean;
  cuenta_pago: string | null;
  categoria: string | null;
  partes: ParteDeGasto[];
}
export interface PagoDeCuenta { pago: string; de: string; de_nombre: string | null; a: string; a_nombre: string | null; monto: string; fecha: string; anotado: boolean; movido: string }
export interface Transferencia { de: string; de_nombre: string | null; a: string; a_nombre: string | null; monto: string }
export interface AvisoDePago { aviso: string; de: string | null; a: string | null; monto: string; creado: string; de_nombre: string | null; a_nombre: string | null }
export type EnlaceDeCuenta = { activo: false } | { activo: true; prefijo: string; avisos: boolean; aperturas: number; ultima_apertura: string | null; a_mano_desde: string | null; deja_de_abrir: string | null };
export interface CuentaDeAmigos {
  grupo: string;
  nombre: string;
  desde: string | null;
  hasta: string | null;
  nota: string | null;
  cuenta_del_grupo: string;
  hoy: string;
  total: string;
  mi_parte: string;
  puse: string;
  saldo: string;
  saldo_cuenta: string;
  /** Lo que la cuenta del grupo lleva y nadie debe (con signo); «0.00» si cuadra. */
  sin_cuadrar: string;
  a_mano: boolean;
  personas: PersonaDeCuenta[];
  liquidacion: Transferencia[];
  pagos_gasto_por_gasto: number;
  gastos: GastoDeCuenta[];
  pagos: PagoDeCuenta[];
  avisos: AvisoDePago[];
  enlace: EnlaceDeCuenta;
}
export interface LecturaDeAmigos { hoy: string; area_al_dia: boolean; cuentas: CuentaDeAmigos[] }
export interface CuentaPropia { cuenta: string; nombre: string; clase: string; moneda: string; tanda?: boolean }
export interface CategoriaDelArea { categoria: string; nombre: string; tipo: string | null }

/**
 * Dónde viven la lista y el detalle. Hoy van por la página de Finanzas (`/a/:area/finanzas/amigos`, el detalle con `?cuenta=`);
 * el aviso de «ya te pagó» enlaza a `/a/:area/amigos/:grupo`, que sirve en cuanto App.tsx tenga esas dos rutas apuntando a PaginaDeAmigos.
 */
export const rutaDeAmigos = (area: string, grupo?: string) => (grupo ? `/a/${area}/finanzas/amigos?cuenta=${grupo}` : `/a/${area}/finanzas/amigos`);

export const c = (monto: string | null | undefined): number => (monto ? (pesosToCents(monto) ?? 0) : 0);
/** «$1,000» si son pesos justos; con centavos si no. Con los datos ocultos, la palabra que los tapa. */
export const m = (monto: string | number | null | undefined): string => {
  const centavos = typeof monto === "number" ? monto : c(monto);
  return centavos % 100 === 0 ? pesosEnteros(centavos) : pesos(centavos);
};
/** Lo que se escribe en un campo de dinero, sin signos ni comas. */
export const limpio = (texto: string) => texto.replace(/[$,\s]/g, "");
export const aPesos = (centavos: number) => `${Math.trunc(centavos / 100)}.${String(centavos % 100).padStart(2, "0")}`;

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
export const larga = (f: string) => `${Number(f.slice(8))} de ${MESES[Number(f.slice(5, 7)) - 1]}`;
export const corta = (f: string) => `${Number(f.slice(8))} ${MESES[Number(f.slice(5, 7)) - 1]!.slice(0, 3)}`;
/** «18 al 20 de diciembre», «30 nov al 2 dic» o un solo día. */
export function rango(desde: string | null, hasta: string | null): string {
  if (desde && hasta && desde !== hasta) return desde.slice(0, 7) === hasta.slice(0, 7) ? `${Number(desde.slice(8))} al ${larga(hasta)}` : `${corta(desde)} al ${corta(hasta)}`;
  const uno = desde ?? hasta;
  return uno ? larga(uno) : "";
}
export const mensajeDe = (e: unknown) => (e instanceof ErrorDeAccion ? e.message : "No se pudo. Intenta de nuevo.");
export const lista = (xs: string[]) => (xs.length <= 1 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} y ${xs.at(-1)}`);

/** Cómo va la cuenta para ti, en pocas palabras. */
export function estadoDe(x: CuentaDeAmigos): { clase: "recibe" | "paga" | "mano" | "vacia"; texto: string; monto: number } {
  const s = c(x.saldo);
  if (x.gastos.length === 0) return { clase: "vacia", texto: "Sin gastos todavía", monto: 0 };
  if (s > 0) return { clase: "recibe", texto: "Te deben", monto: s };
  if (s < 0) return { clase: "paga", texto: "Debes", monto: -s };
  return { clase: "mano", texto: "A mano", monto: 0 };
}

/** Cómo se llama cada quien en pantalla: «Tú» para ti; los demás, tapados si se ocultan los datos. */
export function useQuien(x: Pick<CuentaDeAmigos, "personas">) {
  const nombre = useNombre();
  const nombres = x.personas.map((p) => p.nombre);
  const de = (id: string | null) => x.personas.find((p) => p.persona === id);
  return {
    nombres,
    /** El id de quien eres tú en esta cuenta. */
    yo: x.personas.find((p) => p.tuyo)?.persona ?? null,
    persona: de,
    nombre: (id: string | null) => {
      const p = de(id);
      return !p ? "" : p.tuyo ? "Tú" : nombre(p.nombre);
    },
    color: (id: string | null) => colorDePersona(nombres, de(id)?.nombre ?? ""),
  };
}

// ---------------------------------------------------------------- acciones

interface Hecho { lote: string; repetido: boolean }
export function useAcciones(area: string, recargar: () => void) {
  const avisar = useAviso();
  const [correr, dialogoDeConfirmacion] = useDinero();
  const enCurso = useRef(false);
  async function deshacer(lote: string) {
    try {
      await correr("finanzas.deshacer_operacion", { lote, motivo: "deshecho desde Cuentas entre amigos" });
      recargar();
      avisar("Deshecho");
    } catch (e) {
      if (!(e instanceof Cancelada)) avisar(mensajeDe(e));
    }
  }
  /** Una acción a la vez. Con `texto`, avisa y ofrece deshacer; `texto` puede ser una función de la respuesta. */
  async function hacer<T extends object = Hecho>(id: string, entrada: Record<string, unknown>, texto: string | ((r: T) => string) | null): Promise<T | null> {
    if (enCurso.current) return null;
    enCurso.current = true;
    try {
      const r = await correr<T & Partial<Hecho>>(id, { area, motivo: "desde Cuentas entre amigos", ...entrada });
      recargar();
      const aviso = r as { ya_no_hacia_falta?: boolean; mensaje?: string };
      if (aviso.ya_no_hacia_falta) avisar(aviso.mensaje ?? "Ya no hacía falta.");
      if (texto && !r.repetido) avisar(typeof texto === "function" ? texto(r) : texto, r.lote ? () => void deshacer(r.lote!) : undefined);
      return r;
    } catch (e) {
      if (!(e instanceof Cancelada)) avisar(mensajeDe(e));
      return null;
    } finally {
      enCurso.current = false;
    }
  }
  return { hacer, deshacer, dialogoDeConfirmacion };
}
export type Acciones = ReturnType<typeof useAcciones>;

// ---------------------------------------------------------------- foto

/** La foto de la cuenta va por el mismo camino que la del ticket: /api/ticket/<id de la cuenta>. */
export function useFoto(grupo: string, v = 0) {
  const [estado, setEstado] = useState<{ hay: boolean; huella?: string } | null>(null);
  const recargar = useCallback(async () => {
    try {
      const r = await fetch(`/api/ticket/${grupo}/estado`, { credentials: "same-origin" });
      setEstado(r.ok ? ((await r.json()) as { hay: boolean; huella?: string }) : { hay: false });
    } catch {
      setEstado({ hay: false });
    }
  }, [grupo]);
  useEffect(() => void recargar(), [recargar, v]);
  return { estado, recargar, src: `/api/ticket/${grupo}?v=${estado?.huella ?? ""}` };
}

/** La foto de la cuenta o, si no tiene, un dibujo del sistema. */
export function Portada({ grupo, semilla, v = 0 }: { grupo: string; semilla: string; v?: number }) {
  const { estado, src } = useFoto(grupo, v);
  return estado?.hay ? <img className="am-foto" src={src} alt="" loading="lazy" /> : <DibujoDeCuenta semilla={semilla} />;
}

/** Con los datos ocultos, la dirección no se enseña. */
export function useTapar() {
  const oculto = useOculto();
  return (texto: string) => (oculto ? PALABRA : texto);
}
