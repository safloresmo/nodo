import assert from "node:assert/strict";
import { test } from "node:test";
import { EVENTO_AREA_AL_DIA, marcarHecha, oirAreaAlDia, pendientesDe, versionDeLaApp, versionHecha } from "../src/editor/alActualizarse.ts";

const almacen = () => {
  const datos = new Map<string, string>();
  return { getItem: (k: string) => datos.get(k) ?? null, setItem: (k: string, v: string) => void datos.set(k, v) };
};

test("la versión de la app es el nombre con hash del script de entrada", () => {
  assert.equal(versionDeLaApp([{ src: "http://x/assets/otro-1a2b.js" }, { src: "http://x/assets/index-Ab_3-9.js" }]), "index-Ab_3-9.js");
  assert.equal(versionDeLaApp([{ src: "http://x/src/main.tsx" }]), null);
});

test("lo hecho se recuerda por cuenta y por área, y una versión nueva vuelve a pedirlo", () => {
  const a = almacen();
  const areas = [
    { area: "uno", modulo: "salud", nivel: "definicion" },
    { area: "dos", modulo: "finanzas", nivel: "datos" },
    { area: "tres", modulo: "libre", nivel: "definicion" },
    { area: "cuatro", modulo: "casa", nivel: "definicion" },
  ];
  assert.deepEqual(pendientesDe(areas, "ana", "index-1.js", a).map((x) => x.area), ["uno", "cuatro"]);
  marcarHecha("ana", "uno", "index-1.js", a);
  assert.equal(versionHecha("ana", "uno", a), "index-1.js");
  assert.equal(versionHecha("beto", "uno", a), null);
  assert.deepEqual(pendientesDe(areas, "ana", "index-1.js", a).map((x) => x.area), ["cuatro"]);
  assert.deepEqual(pendientesDe(areas, "beto", "index-1.js", a).map((x) => x.area), ["uno", "cuatro"]);
  assert.deepEqual(pendientesDe(areas, "ana", "index-2.js", a).map((x) => x.area), ["uno", "cuatro"]);
});

test("oirAreaAlDia avisa solo de su área y deja de oír al soltarse", () => {
  const destino = new EventTarget();
  let veces = 0;
  const soltar = oirAreaAlDia("casa-1", () => veces++, destino);
  destino.dispatchEvent(new CustomEvent(EVENTO_AREA_AL_DIA, { detail: "otra" }));
  assert.equal(veces, 0);
  destino.dispatchEvent(new CustomEvent(EVENTO_AREA_AL_DIA, { detail: "casa-1" }));
  assert.equal(veces, 1);
  soltar();
  destino.dispatchEvent(new CustomEvent(EVENTO_AREA_AL_DIA, { detail: "casa-1" }));
  assert.equal(veces, 1);
});
