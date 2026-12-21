import { useAccion } from "../lib/api.ts";
import { useAreas } from "../marco/areas.tsx";

interface Descripcion {
  orden: string[];
}

/** Un campo de relación: elige uno de los registros de la colección a la que apunta, por su primer campo. */
export function CampoRelacion({ etiqueta, coleccionActual, apunta, valor, error, pide, alCambiar }: { etiqueta: string; coleccionActual: string; apunta: string; valor: string; error?: string | undefined; pide?: boolean | undefined; alCambiar: (v: string) => void }) {
  const { areas } = useAreas();
  const destino = areas.find((a) => a.colecciones.some((c) => c.coleccion === coleccionActual))?.colecciones.find((c) => c.clave === apunta)?.coleccion ?? null;
  const desc = useAccion<Descripcion>(destino ? "nucleo.describir_coleccion" : null, { coleccion: destino });
  const primero = desc.datos?.orden[0];
  const registros = useAccion<{ registros: { registro: string; datos: Record<string, unknown> }[] }>(primero ? "nucleo.leer_registros" : null, { coleccion: destino, campos: [primero], limite: 100 });
  return (
    <label className={`campo${error ? " con-error" : ""}`}>
      <span>
        {etiqueta}
        {!pide && <em className="opcional">opcional</em>}
      </span>
      <select value={valor} aria-invalid={error ? true : undefined} aria-required={pide || undefined} onChange={(e) => alCambiar(e.target.value)}>
        <option value="">{pide ? "Elige una opción" : "Sin registrar"}</option>
        {valor && !registros.datos?.registros.some((r) => r.registro === valor) && <option value={valor}>Cargando…</option>}
        {registros.datos?.registros.map((r) => (
          <option key={r.registro} value={r.registro}>
            {String(r.datos[primero!] ?? "")}
          </option>
        ))}
      </select>
      {error && <small role="alert">{error}</small>}
    </label>
  );
}
