/** Consultas a servicios públicos por el servidor de Nodo (apps/api/src/consultas.ts). Nunca lanza: si no hay respuesta, lo dice y lo manual sigue. */
export type Consulta<T> = { ok: true; datos: T | null } | { ok: false; error: string };

export async function consultar<T>(tipo: string, params: Record<string, string | number>): Promise<Consulta<T>> {
  try {
    const q = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]));
    const res = await fetch(`/api/consulta/${tipo}?${q}`, { credentials: "same-origin" });
    const cuerpo = (await res.json().catch(() => ({}))) as { ok?: boolean; datos?: T | null; error?: string };
    if (res.ok && cuerpo.ok) return { ok: true, datos: cuerpo.datos ?? null };
    return { ok: false, error: cuerpo.error ?? "No se pudo consultar. Escríbelo a mano." };
  } catch {
    return { ok: false, error: "No se pudo consultar. Escríbelo a mano." };
  }
}
