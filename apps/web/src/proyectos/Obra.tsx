// El dibujo de obra de un proyecto sin foto: crece con su etapa (solar, cimientos, muros, techo y, al lanzarlo, bandera).
export const NIVEL: Record<string, number> = { Idea: 0, Diseño: 1, Construcción: 2, Pruebas: 3, Lanzado: 4, "En pausa": 1 };

export function Obra({ etapa }: { etapa: string }) {
  const n = NIVEL[etapa] ?? 0;
  return (
    <svg className="proy-obra" viewBox="0 0 120 70" preserveAspectRatio="xMidYMax meet" aria-hidden="true" focusable="false">
      <path d="M6 60 H114" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
      {n < 2 && <rect x="34" y="30" width="52" height="30" rx="3" fill="none" stroke="currentColor" strokeWidth="2.5" strokeDasharray="5 5" opacity=".6" />}
      {n >= 1 && <rect x="32" y="53" width="56" height="7" rx="2" fill="currentColor" opacity=".55" />}
      {n >= 2 && (
        <>
          <rect x="36" y="30" width="48" height="23" fill="currentColor" />
          <rect x="44" y="37" width="9" height="9" rx="1.5" fill="var(--hoja)" />
          <rect x="67" y="37" width="9" height="9" rx="1.5" fill="var(--hoja)" />
        </>
      )}
      {n >= 3 && <path d="M30 31 L60 10 L90 31 Z" fill="currentColor" opacity=".75" stroke="currentColor" strokeWidth="3" strokeLinejoin="round" />}
      {n >= 4 && (
        <>
          <path d="M60 10 V-1" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" transform="translate(0 4)" />
          <path d="M61 3 H75 L70 7.5 L75 12 H61 Z" fill="currentColor" />
        </>
      )}
    </svg>
  );
}
