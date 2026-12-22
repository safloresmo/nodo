import { useMemo } from "react";
import { PUNTOS } from "../lib/oculto.ts";
import { useOculto } from "../lib/useOculto.ts";
import { PINTURA, dibujarDocumento } from "./dibujos.ts";
import { anio, fechaCorta } from "./datos.ts";
import type { Documento } from "./datos.ts";
import "./documentos.css";

/** El color de la escena de un tipo: un tono del dibujo, puesto como variable en la tarjeta. */
export const pinturaDe = (tipo: string): string => `#${PINTURA[tipo] ?? PINTURA.otro}`;

/** El dibujo de un documento. Con «ocultar datos» el nombre, el detalle y los dígitos salen tapados. */
export function DibujoDeDocumento({ doc, nombre }: { doc: Pick<Documento, "tipo" | "detalle" | "ultimos" | "vence">; nombre: string }) {
  const oculto = useOculto();
  const html = useMemo(
    () => dibujarDocumento(doc.tipo, { nombre: oculto ? PUNTOS : nombre, detalle: oculto ? PUNTOS : (doc.detalle ?? ""), vence: fechaCorta(doc.vence), anio: anio(doc.vence), digitos: oculto && doc.ultimos ? "••••" : (doc.ultimos ?? "") }),
    [doc.tipo, doc.detalle, doc.ultimos, doc.vence, nombre, oculto],
  );
  return <span className="doc-dibujo" aria-hidden="true" dangerouslySetInnerHTML={{ __html: html }} />;
}
