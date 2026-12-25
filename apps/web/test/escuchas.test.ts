import assert from "node:assert/strict";
import { test } from "node:test";
import { errorDeLastfm, masEscuchados, ultimaSonada } from "../src/ver/escuchas.ts";

test("los artistas y canciones más escuchados salen con sus reproducciones", () => {
  const artistas = { topartists: { artist: [{ name: "Cocteau Twins", playcount: "42", "@attr": { rank: "1" } }, { name: "Slowdive", playcount: "7" }, { playcount: "3" }] } };
  assert.deepEqual(masEscuchados(artistas, "topartists"), [{ nombre: "Cocteau Twins", de: null, veces: 42 }, { nombre: "Slowdive", de: null, veces: 7 }]);
  const canciones = { toptracks: { track: { name: "Heaven or Las Vegas", playcount: "9", artist: { name: "Cocteau Twins" } } } };
  assert.deepEqual(masEscuchados(canciones, "toptracks"), [{ nombre: "Heaven or Las Vegas", de: "Cocteau Twins", veces: 9 }]);
  assert.deepEqual(masEscuchados({}, "topartists"), []);
});

test("lo último que sonó distingue lo que suena ahora de lo ya escuchado", () => {
  const ahora = { recenttracks: { track: [{ name: "Alison", artist: { "#text": "Slowdive" }, "@attr": { nowplaying: "true" } }, { name: "Sugar for the Pill", artist: { "#text": "Slowdive" }, date: { uts: "1766000000" } }] } };
  assert.deepEqual(ultimaSonada(ahora), { nombre: "Alison", de: "Slowdive", ahora: true });
  const antes = { recenttracks: { track: [{ name: "Sugar for the Pill", artist: { "#text": "Slowdive" }, date: { uts: "1766000000" } }] } };
  assert.deepEqual(ultimaSonada(antes), { nombre: "Sugar for the Pill", de: "Slowdive", ahora: false });
  assert.equal(ultimaSonada({ recenttracks: { track: [] } }), null);
});

test("un error de Last.fm se lee tal cual", () => {
  assert.equal(errorDeLastfm({ error: 6, message: "User not found" }), "User not found");
  assert.equal(errorDeLastfm({ recenttracks: {} }), null);
});
