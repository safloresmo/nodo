import assert from "node:assert/strict";
import { test } from "node:test";
import { type Pedir, buscarTitulo, candidatoDeTvmaze, candidatosDeAnilist } from "../src/buscar.ts";

const ok = (v: unknown) => ({ estado: 200, cuerpo: new TextEncoder().encode(JSON.stringify(v)) });

const serie = {
  id: 17861,
  name: "Dark",
  premiered: "2017-12-01",
  averageRuntime: 56,
  url: "https://www.tvmaze.com/shows/17861/dark",
  image: { medium: "https://static.tvmaze.com/uploads/images/medium_portrait/1.jpg" },
  _embedded: { seasons: [{ episodeOrder: 10 }, { episodeOrder: 8 }, { episodeOrder: 8 }], nextepisode: { airdate: "2027-01-05" } },
};

test("TVmaze: suma los capítulos solo si todas las temporadas lo dicen y lee el próximo", () => {
  const c = candidatoDeTvmaze(serie)!;
  assert.deepEqual([c.nombre, c.tipo, c.total_capitulos, c.minutos_capitulo, c.proximo, c.anio, c.portada], ["Dark", "Serie", 26, 56, "2027-01-05", 2017, serie.image.medium]);
  const enEmision = candidatoDeTvmaze({ ...serie, _embedded: { seasons: [{ episodeOrder: 10 }, { episodeOrder: null }] } })!;
  assert.equal(enEmision.total_capitulos, null);
  assert.equal(enEmision.proximo, null);
  assert.equal(candidatoDeTvmaze({ ...serie, image: { medium: "http://x/y.jpg" } })!.portada, null);
  assert.equal(candidatoDeTvmaze(null), null);
  assert.equal(candidatoDeTvmaze({ id: 1 }), null);
});

test("AniList: nombre, película o serie, capítulos y próximo capítulo; lo raro se descarta", () => {
  const cuerpo = { data: { Page: { media: [
    { title: { romaji: "Shingeki no Kyojin", english: "Attack on Titan" }, format: "TV", episodes: 25, duration: 24, coverImage: { large: "https://s4.anilist.co/a.jpg" }, nextAiringEpisode: { airingAt: 1798000000 }, startDate: { year: 2013 }, siteUrl: "https://anilist.co/anime/16498" },
    { title: { romaji: "Kimi no Na wa." }, format: "MOVIE", episodes: 1, duration: 107, coverImage: { large: "javascript:x" }, nextAiringEpisode: null, startDate: { year: 2016 } },
    { title: {} },
  ] } } };
  const [a, b, ...resto] = candidatosDeAnilist(cuerpo);
  assert.equal(resto.length, 0);
  assert.deepEqual([a!.nombre, a!.tipo, a!.total_capitulos, a!.minutos_capitulo, a!.portada, a!.anio], ["Attack on Titan", "Serie", 25, 24, "https://s4.anilist.co/a.jpg", 2013]);
  assert.match(a!.proximo!, /^\d{4}-\d{2}-\d{2}$/);
  assert.deepEqual([b!.tipo, b!.total_capitulos, b!.portada, b!.proximo], ["Película", null, null, null]);
  assert.deepEqual(candidatosDeAnilist({ errors: [] }), []);
});

test("buscar: junta las dos fuentes, manda la consulta de AniList por POST y recuerda lo pedido", async () => {
  const pedidas: string[] = [];
  const pedir: Pedir = async (url, cuerpo) => {
    pedidas.push(`${cuerpo === undefined ? "GET" : "POST"} ${url}`);
    if (url.includes("/search/shows")) return ok([{ show: { id: 17861 } }]);
    if (url.includes("/shows/17861")) return ok(serie);
    return ok({ data: { Page: { media: [{ title: { romaji: "Dark Gathering" }, format: "TV", episodes: 12 }] } } });
  };
  const r = await buscarTitulo("Dark ", pedir);
  assert.deepEqual(r.candidatos.map((c) => [c.fuente, c.nombre]), [["TVmaze", "Dark"], ["AniList", "Dark Gathering"]]);
  assert.deepEqual(r.sin_respuesta, []);
  assert.ok(pedidas.includes("POST https://graphql.anilist.co"));
  const antes = pedidas.length;
  await buscarTitulo("dark", pedir);
  assert.equal(pedidas.length, antes, "la segunda vez sale de lo recordado");
});

test("buscar: si una fuente falla responde con la otra y si fallan las dos dice no_disponible", async () => {
  const sinTv: Pedir = async (url) => (url.includes("tvmaze") ? { estado: 503, cuerpo: new Uint8Array() } : ok({ data: { Page: { media: [{ title: { romaji: "Monster" }, format: "TV", episodes: 74 }] } } }));
  const r = await buscarTitulo("monster uno", sinTv);
  assert.deepEqual([r.candidatos.length, r.sin_respuesta], [1, ["TVmaze"]]);
  const nada: Pedir = async () => {
    throw new Error("sin red");
  };
  await assert.rejects(buscarTitulo("monster dos", nada), (e: { code?: string }) => e.code === "no_disponible");
});
