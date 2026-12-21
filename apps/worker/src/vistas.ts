import { type FotoNormalizada, proponerDeHtml } from "@nodo/core";
import type { Pool } from "@nodo/db";
import type { Manejador } from "./cola.ts";
import { bajarFoto } from "./imagenes.ts";
import { ErrorDeDescarga, type OpcionesDeRed, descargar } from "./logos.ts";

// Vista previa de los campos «enlace» de un registro (migración 0044, docs/adr/0014-imagenes.md). Un trabajo por registro y
// persona: se lee la página con las defensas de red de las fotos (`descargar`), se saca título, sitio e imagen con el lector de
// `nucleo.leer_enlace` y la miniatura se baja y valida como cualquier foto. Si el enlace ya es una imagen, ella es la miniatura.

export interface ConfigDeVistas {
  pool: Pool;
  red?: OpcionesDeRed;
  topePorPersona?: number;
  /** Cómo se baja la miniatura; las pruebas inyectan la suya (la propuesta de una página solo admite https). */
  bajar?: typeof bajarFoto;
}

const TOPE_POR_PERSONA = 100 * 1024 * 1024;
const REGISTRO = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

type Vista = { titulo: string | null; sitio: string | null; foto: FotoNormalizada | null };
type Resultado = { vista: Vista } | { fallo: string } | { transitorio: string };

/** Lee un enlace y devuelve lo que se ve de él, o el motivo (en español y sin la dirección) por el que no hay vista. */
export async function leerVista(enlace: string, red?: OpcionesDeRed, bajar: typeof bajarFoto = bajarFoto): Promise<Resultado> {
  let r: Awaited<ReturnType<typeof descargar>>;
  try {
    r = await descargar(enlace, { tiempoMs: 10_000, ...red }, { maxBytes: 1_000_000, parcial: true, agente: "Nodo/1.0", aceptar: "text/html,image/*;q=0.8" });
  } catch (e) {
    if (e instanceof ErrorDeDescarga && e.message !== "tiempo agotado" && e.message !== "no se encontró el servidor") return { fallo: "Nodo solo lee enlaces https de sitios públicos, y este no lo es." };
    return { transitorio: "No se pudo llegar al sitio del enlace." };
  }
  if (r.estado === 429 || r.estado >= 500) return { transitorio: `El sitio del enlace respondió con un error (${r.estado}).` };
  if (r.estado !== 200) return { fallo: `El sitio del enlace respondió ${r.estado}: no dejó verlo.` };
  if (r.tipo.startsWith("image/")) {
    const f = await bajar(r.url.href, red);
    return "foto" in f ? { vista: { titulo: null, sitio: r.url.hostname.replace(/^www\./, ""), foto: f.foto } } : f;
  }
  if (r.tipo !== "text/html") return { fallo: "El enlace no lleva a una página web ni a una imagen." };
  const { propuesta, bloqueado } = proponerDeHtml(new TextDecoder("utf-8").decode(r.cuerpo), r.url);
  if (bloqueado) return { fallo: "El sitio no dejó leer la página (es una verificación o un bloqueo)." };
  let foto: FotoNormalizada | null = null;
  if (propuesta.imagen) {
    const f = await bajar(propuesta.imagen, red);
    if ("transitorio" in f) return f;
    if ("foto" in f) foto = f.foto;
  }
  return { vista: { titulo: propuesta.titulo, sitio: propuesta.sitio, foto } };
}

export function manejadorDeVista(config: ConfigDeVistas): Manejador {
  const tope = config.topePorPersona ?? TOPE_POR_PERSONA;
  return async (t) => {
    const registro = t.key.replace(/^vista:/, "");
    if (!REGISTRO.test(registro)) return;
    for (let vuelta = 0; vuelta < 3; vuelta++) {
      const { rows } = await t.actuar((tx) => tx.query("select * from app.vistas_pendientes($1)", [registro]));
      if (rows.length === 0) return;
      let reintentar = false;
      for (const { campo, url } of rows as { campo: string; url: string }[]) {
        const r = await leerVista(url, config.red, config.bajar);
        if ("vista" in r) {
          const { titulo, sitio, foto: f } = r.vista;
          await t.actuar((tx) => tx.query("select app.vista_guardar($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)", [registro, campo, url, titulo, sitio, f?.tipo ?? null, f?.ancho ?? null, f?.alto ?? null, f ? Buffer.from(f.bytes) : null, tope]));
        } else if ("transitorio" in r && t.intento < 3) {
          reintentar = true;
        } else {
          const motivo = "fallo" in r ? r.fallo : `${r.transitorio} Reintenta más tarde.`;
          await t.actuar((tx) => tx.query("select app.vista_fallar($1, $2, $3, $4)", [registro, campo, url, motivo]));
        }
      }
      if (reintentar) throw new Error("sin respuesta del sitio");
    }
  };
}
