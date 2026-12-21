import { qrMatriz } from "@nodo/blocks/cliente";
import { useMemo } from "react";

/** El enlace como código QR, para pasarlo de la computadora al teléfono. Siempre módulos oscuros sobre fondo claro: así lo leen todas las cámaras. */
export function Qr({ texto, etiqueta = "Código QR del enlace del widget" }: { texto: string; etiqueta?: string }) {
  const m = useMemo(() => {
    try {
      return qrMatriz(texto);
    } catch {
      return null;
    }
  }, [texto]);
  if (!m) return null;
  const zona = 4;
  const lado = m.length + 2 * zona;
  const d = m.flatMap((fila, y) => fila.map((o, x) => (o ? `M${x + zona} ${y + zona}h1v1h-1z` : ""))).join("");
  return (
    <svg className="qr" viewBox={`0 0 ${lado} ${lado}`} role="img" aria-label={etiqueta} shapeRendering="crispEdges">
      <rect className="qr-fondo" width={lado} height={lado} />
      <path className="qr-modulos" d={d} />
    </svg>
  );
}
