import { createHash } from "node:crypto";
import type { BlockData } from "@nodo/blocks";

// Calendario suscribible de un bloque «calendario»: un evento de día completo por registro (de varios días si trae «hasta»; DTEND es exclusivo).

type Calendario = Extract<BlockData, { estado: "ok"; tipo: "calendario" }>;

// \ ; y , se escapan; todo salto de línea (también un \r suelto, U+0085, U+2028 y U+2029) pasa a \n y los demás controles se quitan
const escapar = (t: string) => t.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r\n|[\r\n\u0085\u2028\u2029]/g, "\\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");

/** Líneas de a lo más 75 octetos, sin partir un carácter de varios bytes (RFC 5545 §3.1). */
function plegar(linea: string): string {
  const partes: string[] = [];
  let actual = "";
  let bytes = 0;
  for (const c of linea) {
    const n = Buffer.byteLength(c);
    if (bytes + n > (partes.length ? 74 : 75)) {
      partes.push(actual);
      actual = "";
      bytes = 0;
    }
    actual += c;
    bytes += n;
  }
  return [...partes, actual].join("\r\n ");
}

const compacta = (fecha: string) => fecha.replaceAll("-", "");
const siguiente = (fecha: string) => new Date(Date.parse(`${fecha}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/**
 * `semilla` (el id del widget) y el registro dan un UID estable que no revela el id del registro. Los eventos son de día completo
 * (VALUE=DATE), así que no llevan zona horaria: caen en el mismo día en cualquiera. DTSTAMP va en UTC y fijo a la medianoche del día
 * para que el contenido no cambie en cada lectura.
 */
export function widgetIcs(nombre: string, semilla: string, datos: Calendario, ahora = new Date()): string {
  const sello = `${ahora.toISOString().slice(0, 10).replaceAll("-", "")}T000000Z`;
  const lineas = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Nodo//Widgets//ES", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", `X-WR-CALNAME:${escapar(nombre)}`, "REFRESH-INTERVAL;VALUE=DURATION:PT1H", "X-PUBLISHED-TTL:PT1H"];
  for (const e of datos.eventos) {
    const uid = createHash("sha256").update(`${semilla}:${e.registro}`).digest("hex").slice(0, 32);
    lineas.push("BEGIN:VEVENT", `UID:${uid}@nodo`, `DTSTAMP:${sello}`, `DTSTART;VALUE=DATE:${compacta(e.fecha)}`, `DTEND;VALUE=DATE:${compacta(siguiente(e.hasta && e.hasta > e.fecha ? e.hasta : e.fecha))}`, `SUMMARY:${escapar(e.titulo || "(sin título)")}`, "TRANSP:TRANSPARENT", "END:VEVENT");
  }
  lineas.push("END:VCALENDAR");
  return `${lineas.map(plegar).join("\r\n")}\r\n`;
}
