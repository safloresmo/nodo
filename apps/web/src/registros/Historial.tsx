import { useAccion } from "../lib/api.ts";
import { autorDe } from "../lib/autor.ts";

interface Renglon {
  renglon: string;
  accion: string;
  motivo: string;
  cuando: string;
  deshace: string | null;
  autor: { persona: string | null; llave: string | null };
}

const QUE: Record<string, string> = { create: "Creado", update: "Cambiado", archive: "Archivado", restore: "Restaurado" };
const cuando = (iso: string) => new Date(iso).toLocaleString("es-MX", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** Lo que le ha pasado a un registro, del más nuevo al más viejo, con quién lo hizo: «llave · persona» si fue un agente. */
export function Historial({ registro }: { registro: string }) {
  const libro = useAccion<{ renglones: Renglon[] }>("nucleo.ver_libro", { objetivo: registro, limite: 20 });
  return (
    <details className="historial">
      <summary>Historial</summary>
      {libro.error ? (
        <p className="gris">No se pudo cargar el historial.</p>
      ) : !libro.datos ? (
        <p className="gris">Cargando el historial…</p>
      ) : libro.datos.renglones.length === 0 ? (
        <p className="gris">Sin cambios anotados.</p>
      ) : (
        <ul>
          {libro.datos.renglones.map((r) => (
            <li key={r.renglon}>
              <span>
                {r.deshace ? "Deshecho" : (QUE[r.accion] ?? r.accion)} · {autorDe(r.autor)}
              </span>
              <span className="gris">
                {cuando(r.cuando)} · {r.motivo}
              </span>
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}
