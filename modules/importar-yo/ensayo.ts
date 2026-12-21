import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { type Actor, createPool, withActor } from "@nodo/db";
import { startDatabase } from "@nodo/db/testing";
import { correrImportacion } from "./src/ejecutar.ts";
import { deshacerImportacion } from "./src/importar.ts";
import { informeDeResultado } from "./src/informe.ts";
import { leerArchivo } from "./src/lector.ts";

// El ensayo completo en un Postgres desechable que vive en TMPDIR: crea una cuenta, corre la prueba (no debe dejar nada),
// la importación real, la repite (no debe crear nada) y la deshace. Imprime solo conteos y nombres de estructura.
// Se llama desde `migrar.ts --ensayo <exportacion>`; con TMPDIR en una carpeta privada (install -d -m 700 ~/.cache/nodo-pruebas).

export async function ensayo(archivo: string, o: { areas?: string[] | undefined; huellasOriginales?: boolean }): Promise<number> {
  const exportacion = leerArchivo(archivo, { hoy: new Intl.DateTimeFormat("en-CA").format(new Date()), areas: o.areas });
  const fallas: string[] = [];
  const revisa = (ok: boolean, que: string) => {
    console.log(`${ok ? "ok   " : "FALLA"} ${que}`);
    if (!ok) fallas.push(que);
  };
  // ENSAYO_BASE: un archivo con { appUrl, usuario } de un servidor de ensayo que ya vive y que otro ensayo también usa
  const compartida = process.env.ENSAYO_BASE ? (JSON.parse(readFileSync(process.env.ENSAYO_BASE, "utf8")) as { appUrl: string; usuario: string }) : null;
  const base = compartida ? { appUrl: compartida.appUrl, stop: async () => {} } : await startDatabase();
  const pool = createPool(base.appUrl, 2, 0);
  try {
    const dueno: Actor = { userId: compartida?.usuario ?? randomUUID() };
    const espacio = compartida ? ((await withActor(pool, dueno, (tx) => tx.query("select workspace_id from memberships where user_id = $1", [dueno.userId]))).rows[0].workspace_id as string) : await withActor(pool, null, async (tx) => (await tx.query("select app.register_user($1, 'ensayo', 'Ensayo') as ws", [dueno.userId])).rows[0].ws as string);
    const q = async (sql: string) => (await withActor(pool, dueno, (tx) => tx.query(sql, [espacio]))).rows;
    const cuenta = async () => JSON.stringify(await q("select (select count(*) from areas where workspace_id = $1) as areas, (select count(*) from records where workspace_id = $1) as registros, (select count(*) from dashboards where workspace_id = $1) as tableros, (select count(*) from imported_ledger where workspace_id = $1) as libro"));
    const vacia = await cuenta();
    const vivosAntes = [Number((await q("select count(*) as n from records where workspace_id = $1 and not archived"))[0].n), Number((await q("select count(*) as n from areas where workspace_id = $1 and not archived"))[0].n)];
    const base0 = { espacio, exportacion, motivo: "ensayo de la importación", huellasOriginales: o.huellasOriginales };

    const medir = async <T>(que: string, f: () => Promise<T>): Promise<T> => {
      const t0 = performance.now();
      const r = await f();
      console.log(`\n(${que}: ${((performance.now() - t0) / 1000).toFixed(1)} s)`);
      return r;
    };
    const prueba = await medir("prueba", () => correrImportacion(pool, dueno, { ...base0, prueba: true }));
    console.log("== prueba");
    for (const l of informeDeResultado(prueba.resultado)) console.log(l);
    revisa(prueba.resultado.ok && !prueba.guardado && (await cuenta()) === vacia, "la prueba verifica y no deja nada");

    const real = await medir("importación real", () => correrImportacion(pool, dueno, base0));
    console.log("\n== importación real (en esta base desechable)");
    for (const l of informeDeResultado(real.resultado)) console.log(l);
    revisa(real.guardado && real.resultado.ok, "la importación cuadra y se guarda");
    const despues = await cuenta();

    const otra = await medir("repetirla", () => correrImportacion(pool, dueno, base0));
    revisa(otra.guardado && otra.resultado.creados === 0 && otra.resultado.libro_importado === 0 && otra.resultado.tableros_creados === 0 && otra.resultado.cambiados.length === 0 && (await cuenta()) === despues, "repetirla no crea, no cambia ni duplica nada");

    const lotes = real.resultado.lotes.map((l) => `${l.lote}@${l.area}`);
    // ENSAYO_CONSERVAR=<archivo>: deja lo importado vivo (con sus lotes en ese archivo) para probarlo junto a otra importación
    if (process.env.ENSAYO_CONSERVAR) {
      writeFileSync(process.env.ENSAYO_CONSERVAR, JSON.stringify({ lotes }), { mode: 0o600 });
      console.log("\n== no se deshace: la importación queda viva");
      console.log(fallas.length ? `\nENSAYO CON ${fallas.length} FALLAS` : "\nENSAYO EN VERDE");
      return fallas.length ? 1 : 0;
    }
    const hecho = await withActor(pool, dueno, (tx) => deshacerImportacion(tx, lotes, "ensayo: deshacer la importación"));
    const vivos = Number((await q("select count(*) as n from records where workspace_id = $1 and not archived"))[0].n);
    const areas = Number((await q("select count(*) as n from areas where workspace_id = $1 and not archived"))[0].n);
    console.log(`deshacer: ${hecho.registros} renglones, ${hecho.areas} áreas archivadas`);
    revisa(vivos === vivosAntes[0] && areas === vivosAntes[1], "deshacer deja el espacio sin áreas ni registros vivos de esta importación");

    const nueva = await correrImportacion(pool, dueno, base0);
    revisa(nueva.guardado && nueva.resultado.ok && nueva.resultado.lotes.every((l) => !real.resultado.lotes.some((x) => x.area === l.area)), "después de deshacer, importar otra vez crea áreas nuevas");
    // y se deshace de nuevo: en una base compartida no queda nada vivo de este ensayo
    await withActor(pool, dueno, (tx) => deshacerImportacion(tx, nueva.resultado.lotes.map((l) => `${l.lote}@${l.area}`), "ensayo: deshacer la segunda importación"));
  } finally {
    await pool.end();
    await base.stop();
  }
  console.log(fallas.length ? `\nENSAYO CON ${fallas.length} FALLAS` : "\nENSAYO EN VERDE");
  return fallas.length ? 1 : 0;
}
