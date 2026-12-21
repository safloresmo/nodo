import { FOTO_MAX_BYTES, type FotoNormalizada, MOTIVOS_DE_FOTO, normalizarFoto } from "@nodo/core";
import type { Pool } from "@nodo/db";
import type { Manejador } from "./cola.ts";
import { ErrorDeDescarga, type OpcionesDeRed, descargar } from "./logos.ts";

// Baja las imágenes de los campos «imagen» de un registro (migración 0035, docs/adr/0014-imagenes.md). Un trabajo por registro
// y persona: la base anota lo pendiente al guardar el registro y aquí se baja, se comprueba por sus bytes y se guarda una vez
// por contenido. Las descargas pasan por las mismas defensas que los logotipos (`descargar`): solo https a servidores públicos,
// cada redirección revisada entera, sin cookies ni referencia y con tiempo y tamaño acotados. Nada se procesa en una petición.

export interface ConfigDeImagenes {
  pool: Pool;
  red?: OpcionesDeRed;
  /** Lo que más ocupan las fotos distintas de una persona, en bytes (100 MB por omisión). */
  topePorPersona?: number;
}

export const TOPE_POR_PERSONA = 100 * 1024 * 1024;
const REGISTRO = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

type Resultado = { foto: FotoNormalizada } | { fallo: string } | { transitorio: string };

/** Baja una dirección y la deja lista o con el motivo (en español y sin nada de la dirección) por el que no sirve. */
export async function bajarFoto(url: string, red?: OpcionesDeRed): Promise<Resultado> {
  try {
    const r = await descargar(url, { tiempoMs: 15_000, ...red }, { maxBytes: FOTO_MAX_BYTES, parcial: false, agente: "Nodo/1.0", aceptar: "image/avif,image/webp,image/png,image/jpeg,image/gif;q=0.9" });
    if (r.estado === 429 || r.estado >= 500) return { transitorio: `El sitio de la imagen respondió con un error (${r.estado}).` };
    if (r.estado !== 200) return { fallo: `El sitio de la imagen respondió ${r.estado}: ${r.estado === 404 || r.estado === 410 ? "ya no está" : "no dejó verla"}.` };
    const n = normalizarFoto(r.cuerpo);
    return "foto" in n ? n : { fallo: MOTIVOS_DE_FOTO[n.motivo] };
  } catch (e) {
    const m = e instanceof ErrorDeDescarga ? e.message : "";
    if (m === "respuesta demasiado grande") return { fallo: MOTIVOS_DE_FOTO.pesada };
    if (m === "demasiadas redirecciones") return { fallo: "La dirección da demasiadas vueltas." };
    if (e instanceof ErrorDeDescarga && m !== "tiempo agotado" && m !== "no se encontró el servidor") return { fallo: "Nodo solo baja imágenes de direcciones https de sitios públicos, y esta no lo es." };
    return { transitorio: "No se pudo llegar al sitio de la imagen." };
  }
}

export function manejadorDeImagen(config: ConfigDeImagenes): Manejador {
  const tope = config.topePorPersona ?? TOPE_POR_PERSONA;
  return async (t) => {
    const registro = t.key.replace(/^imagen:/, "");
    if (!REGISTRO.test(registro)) return;
    // un registro guardado de nuevo mientras se baja deja campos pendientes después: se vuelve a mirar
    for (let vuelta = 0; vuelta < 3; vuelta++) {
      const { rows } = await t.actuar((tx) => tx.query("select * from app.imagenes_pendientes($1)", [registro]));
      if (rows.length === 0) return;
      let reintentar = false;
      for (const { campo, url } of rows as { campo: string; url: string }[]) {
        const r = await bajarFoto(url, config.red);
        if ("foto" in r) {
          const f = r.foto;
          await t.actuar((tx) => tx.query("select app.imagen_guardar($1, $2, $3, $4, $5, $6, $7, $8)", [registro, campo, url, f.tipo, f.ancho, f.alto, Buffer.from(f.bytes), tope]));
        } else if ("transitorio" in r && t.intento < 3) {
          reintentar = true;
        } else {
          const motivo = "fallo" in r ? r.fallo : `${r.transitorio} Reintenta más tarde.`;
          await t.actuar((tx) => tx.query("select app.imagen_fallar($1, $2, $3, $4)", [registro, campo, url, motivo]));
        }
      }
      // la cola reintenta a 1, 5 y 25 minutos; el campo sigue «pendiente» mientras tanto
      if (reintentar) throw new Error("sin respuesta del sitio");
    }
  };
}
