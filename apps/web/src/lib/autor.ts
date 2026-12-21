/** Quién hizo un cambio: «llave · persona» si fue un agente, solo la persona si no. */
export const autorDe = (a: { persona: string | null; llave: string | null }): string => [a.llave, a.persona].filter(Boolean).join(" · ") || "alguien que ya no ves";
