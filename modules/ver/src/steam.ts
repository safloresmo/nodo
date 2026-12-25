import type { ContextoSync, RegistroExterno, ResultadoSync } from "@nodo/plugin-sdk";

// «Traer de Steam» (conector `steam`, sincronización `juegos`): cada juego es un título de tipo Juego con su appid como id externo, así
// que volver a traer no duplica nada. Del servicio solo se actualizan los minutos (`propios`); el nombre, la plataforma, el estado, la
// portada y el último día se escriben al crear o si estaban vacíos: lo que la persona cambió a mano no se pisa.
// Sin verificar contra una llave real: las formas de las respuestas salen de la documentación de la Web API de Steam.

/** Un tope razonable de juegos por corrida: los más jugados primero. */
export const MAX_JUEGOS = 500;
const SIN_DATOS =
  "Steam no devolvió juegos: pon tu perfil y los «Detalles del juego» en público (Steam > Editar perfil > Privacidad) y revisa que el usuario sea el tuyo.";

export interface JuegoDeSteam {
  appid?: unknown;
  name?: unknown;
  playtime_forever?: unknown;
  playtime_2weeks?: unknown;
  rtime_last_played?: unknown;
}

const entero = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);

/** Un juego de Steam al título que lo representa; null si no trae appid o nombre. `reciente`: lo jugó en las últimas dos semanas. */
export function convertirJuego(j: JuegoDeSteam, reciente: boolean, zona: string): RegistroExterno | null {
  const appid = typeof j.appid === "number" && Number.isInteger(j.appid) && j.appid > 0 ? String(j.appid) : null;
  const nombre = typeof j.name === "string" ? j.name.trim().slice(0, 120) : "";
  if (!appid || !nombre) return null;
  const minutos = Math.min(entero(j.playtime_forever), 6_000_000);
  const ultimo = entero(j.rtime_last_played);
  return {
    id: appid,
    igualA: ["nombre"],
    propios: ["minutos_steam"],
    datos: {
      nombre,
      tipo: "Juego",
      plataforma: "Steam",
      // «Viendo» es el estado de lo que se está jugando
      estado: reciente ? "Viendo" : minutos > 0 ? "En pausa" : "Quiero ver",
      steam_appid: appid,
      minutos_steam: minutos,
      tocado: ultimo ? new Intl.DateTimeFormat("en-CA", { timeZone: zona }).format(new Date(ultimo * 1000)) : null,
      // solo los que se han jugado: una biblioteca entera de portadas pesaría de más
      portada: minutos > 0 ? `https://cdn.cloudflare.steamstatic.com/steam/apps/${appid}/header.jpg` : null,
    },
  };
}

const juegosDe = (r: unknown): JuegoDeSteam[] | undefined => {
  const g = (r as { response?: { games?: unknown } } | null)?.response?.games;
  return Array.isArray(g) ? (g as JuegoDeSteam[]) : undefined;
};

export async function traerDeSteam(ctx: ContextoSync): Promise<ResultadoSync> {
  const usuario = String(ctx.ajustes.usuario ?? "").trim();
  let steamid = /^\d{17}$/.test(usuario) ? usuario : "";
  if (!steamid) {
    const r = (await ctx.llamar("resolver_nombre", { vanityurl: usuario })) as { response?: { success?: unknown; steamid?: unknown } };
    if (r.response?.success !== 1 || typeof r.response.steamid !== "string" || !/^\d{17}$/.test(r.response.steamid)) throw new Error(`Steam no conoce el perfil «${usuario}»: usa tu SteamID64 (17 dígitos) o el nombre de tu perfil.`);
    steamid = r.response.steamid;
  }
  const todos = juegosDe(await ctx.llamar("juegos", { steamid }));
  if (!todos) throw new Error(SIN_DATOS);
  const recientes = new Set((juegosDe(await ctx.llamar("recientes", { steamid })) ?? []).filter((j) => entero(j.playtime_2weeks) > 0).map((j) => String(j.appid)));
  const registros = [...todos]
    .sort((a, b) => entero(b.playtime_forever) - entero(a.playtime_forever))
    .slice(0, MAX_JUEGOS)
    .flatMap((j) => convertirJuego(j, recientes.has(String(j.appid)), ctx.zona) ?? []);
  return { registros };
}
