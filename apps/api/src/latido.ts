import { readFile } from "node:fs/promises";

/** El latido es un archivo con la hora (segundos UTC) de la última vez que algo salió bien; sin él no hay nada que vigilar. */
export async function horasDesdeElLatido(ruta: string, ahora = Date.now()): Promise<number | null> {
  const t = Number((await readFile(ruta, "utf8").catch(() => "")).trim());
  return t > 0 ? (ahora / 1000 - t) / 3600 : null;
}

/**
 * Horas desde la última copia fuera del servidor, o null si no se exige. Se exige desde que `respaldo.sh` corre con la
 * configuración remota puesta (`desde`); mientras no haya latido remoto cuenta desde ahí, así que la primera vez no falla
 * hasta que haya pasado el siguiente respaldo.
 */
export async function horasDesdeLaCopiaRemota(latido: string, desde: string, ahora = Date.now()): Promise<number | null> {
  const exigida = await horasDesdeElLatido(desde, ahora);
  if (exigida === null) return null;
  return (await horasDesdeElLatido(latido, ahora)) ?? exigida;
}
