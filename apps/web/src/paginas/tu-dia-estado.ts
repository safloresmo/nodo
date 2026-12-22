// Si el renglón de «Tu día» se oculta del Inicio: una preferencia de este dispositivo, sin avisos ni datos nuevos.
const CLAVE = "nodo.tu-dia.oculto";
const oyentes = new Set<() => void>();

export function ocultoEnInicio(): boolean {
  try {
    return localStorage.getItem(CLAVE) === "1";
  } catch {
    return false;
  }
}

export function ponerOcultoEnInicio(valor: boolean): void {
  try {
    if (valor) localStorage.setItem(CLAVE, "1");
    else localStorage.removeItem(CLAVE);
  } catch {
    // dura esta visita
  }
  for (const o of oyentes) o();
}

export function oirOcultoEnInicio(f: () => void): () => void {
  oyentes.add(f);
  return () => void oyentes.delete(f);
}

/** Lo que dice el renglón del Inicio según la hora de la persona y su plan: nada fuera de la mañana y de la tarde-noche. */
export function renglonDelDia(hora: string, plan: { planeado: boolean; cerrado: boolean; hechas: number; total: number } | null): { texto: string; ir: string } | null {
  if (plan?.cerrado) return null;
  const h = Number(hora.slice(0, 2));
  if (h >= 18) return { texto: "Cierra tu día", ir: "/tu-dia/cierre" };
  if (plan?.planeado && plan.total > 0) return { texto: `Tu día, ${plan.hechas} de ${plan.total}`, ir: "/tu-dia" };
  if (h < 12) return { texto: "Planea tu día", ir: "/tu-dia" };
  return null;
}
