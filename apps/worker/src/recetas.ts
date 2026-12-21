import type { Pool } from "@nodo/db";
import type { Manejador } from "./cola.ts";
import { TOPE_POR_PERSONA, bajarFoto } from "./imagenes.ts";
import type { OpcionesDeRed } from "./logos.ts";

// La foto de una receta pedida por dirección https (migración 0047, docs/adr/0015-recetario-publico.md): se baja con las mismas
// defensas que las imágenes de los registros y se guarda con app.receta_foto_poner. Un trabajo por receta.

export interface ConfigDeFotosDeReceta {
  pool: Pool;
  red?: OpcionesDeRed;
  topePorPersona?: number;
  bajar?: typeof bajarFoto;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function manejadorDeFotoDeReceta(config: ConfigDeFotosDeReceta): Manejador {
  const tope = config.topePorPersona ?? TOPE_POR_PERSONA;
  const bajar = config.bajar ?? bajarFoto;
  return async (t) => {
    const receta = t.key.replace(/^receta_foto:/, "");
    if (!UUID.test(receta)) return;
    const url = (await t.actuar((tx) => tx.query("select app.receta_foto_pendiente($1) as url", [receta]))).rows[0]?.url as string | null | undefined;
    if (!url) return;
    const r = await bajar(url, config.red);
    if ("transitorio" in r && t.intento < 3) throw new Error("sin respuesta del sitio");
    if ("foto" in r) {
      const f = r.foto;
      await t.actuar((tx) => tx.query("select app.receta_foto_poner($1, $2, $3, $4, $5, $6)", [receta, f.tipo, f.ancho, f.alto, Buffer.from(f.bytes), tope]));
    }
    // sin foto (no sirvió la dirección o no cupo) la receta se queda como estaba: la dirección pedida se suelta de todos modos
    await t.actuar((tx) => tx.query("select app.receta_foto_terminar($1, $2)", [receta, url]));
  };
}
