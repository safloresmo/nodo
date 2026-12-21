import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { runAction } from "@nodo/plugin-sdk";
import { type Mundo, falla, preparar, registro } from "./ayuda.ts";

// Festivos de ley y días que da la empresa: nada viene fijo en el código; cada día lo registra una persona o una conversión.

let m: Mundo;
const MOTIVO = "prueba";
before(async () => {
  m = await preparar(["turnos"]);
});
after(() => m?.cerrar());

test("un festivo sin «tipo» lo da la empresa; solo «Obligatorio por ley» es de ley, y el calendario lo dice con texto", async () => {
  await m.correr(m.ana, "registrar_festivo", { fecha: "2026-12-24", nombre: "Nochebuena", medio_dia: true, motivo: MOTIVO });
  await m.correr(m.ana, "registrar_festivo", { fecha: "2026-12-31", nombre: "Fin de año", motivo: MOTIVO });
  await m.correr(m.ana, "registrar_festivo", { fecha: "2026-12-25", nombre: "Navidad", tipo: "Obligatorio por ley", motivo: MOTIVO });
  await m.correr(m.ana, "registrar_festivo", { fecha: "2027-01-01", nombre: "Año Nuevo", tipo: "Obligatorio por ley", motivo: MOTIVO });
  await m.correr(m.ana, "registrar_festivo", { fecha: "2026-12-30", nombre: "Paro", tipo: "De la empresa", motivo: MOTIVO });
  await assert.rejects(m.correr(m.ana, "registrar_festivo", { fecha: "2026-12-31", nombre: "Otro", tipo: "Cualquiera", motivo: MOTIVO }), falla("invalido"));

  const tipos = (await m.registrosDe("festivos")).map((f) => [f.data.fecha, f.data.tipo]).sort();
  assert.deepEqual(tipos, [["2026-12-24", "De la empresa"], ["2026-12-25", "Obligatorio por ley"], ["2026-12-30", "De la empresa"], ["2026-12-31", "De la empresa"], ["2027-01-01", "Obligatorio por ley"]]);

  const tablero = (await m.sql("select id from dashboards where area_id = $1 and name = 'Calendario'", [m.area]))[0].id;
  const { calendario } = ((await runAction(m.pool, registro, m.ana, "trabajo.ver_tablero_trabajo", { tablero, ahora: "2026-12-15T18:00:00Z", calendario: { bloque: "calendario", desde: "2026-12-20", hasta: "2027-01-02" } })) as any).datos;
  const titulo = (fecha: string) => calendario.eventos.find((e: any) => e.fecha === fecha).titulo;
  assert.match(titulo("2026-12-25"), /Navidad · Festivo de ley$/);
  assert.match(titulo("2027-01-01"), /Año Nuevo · Festivo de ley$/);
  assert.match(titulo("2026-12-24"), /Nochebuena \(medio día\) · Lo da la empresa$/);
  assert.match(titulo("2026-12-31"), /Fin de año · Lo da la empresa$/);
  assert.ok(calendario.eventos.filter((e: any) => e.fecha >= "2026-12-24").every((e: any) => e.categoria === "Descanso o festivo"));
});
