import { type ReactNode, useState } from "react";
import { useAviso } from "../ui/Aviso.tsx";
import { HojaDeLinea } from "./Hojas.tsx";
import { escribir, mensajeDe } from "./cambios.ts";
import type { Persona } from "./datos.ts";

/**
 * «Hablamos»: un toque anota que hablaron (con «Deshacer» a mano) y abre una hoja chica para dejar, si se quiere, una línea de qué.
 * Quien lo usa pinta `hoja` una vez y llama `hablar(persona)` desde cada botón.
 */
export function useHablamos(): { hablar: (p: Pick<Persona, "id" | "nombre">) => Promise<void>; ocupada: string | null; hoja: ReactNode } {
  const avisar = useAviso();
  const [ocupada, setOcupada] = useState<string | null>(null);
  const [linea, setLinea] = useState<{ persona: Pick<Persona, "id" | "nombre">; charla: string } | null>(null);
  async function hablar(p: Pick<Persona, "id" | "nombre">) {
    if (ocupada) return;
    setOcupada(p.id);
    try {
      const r = await escribir<{ charla: string }>("personas.hablamos", { persona: p.id });
      setLinea({ persona: p, charla: r.charla });
      avisar(`Anotado: hablaste con ${p.nombre}`, () => void escribir("personas.quitar_charla", { charla: r.charla }).then(() => setLinea(null)).catch((e) => avisar(mensajeDe(e))));
    } catch (e) {
      avisar(mensajeDe(e));
    } finally {
      setOcupada(null);
    }
  }
  return { hablar, ocupada, hoja: <HojaDeLinea persona={linea?.persona ?? null} charla={linea?.charla ?? null} abierto={linea !== null} onCerrar={() => setLinea(null)} /> };
}
