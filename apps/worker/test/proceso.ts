// Un proceso trabajador aparte, para la prueba de dos procesos a la vez: toma trabajos «contar» hasta que no quede
// ninguno y anota en `ejecuciones` cuál hizo cada proceso. Arranca a la hora que le dan para empalmarse con el otro.
import { createPool } from "@nodo/db";
import { crearCola } from "../src/cola.ts";

const pool = createPool(process.env.URL_APP!, 3);
const cola = crearCola({
  pool,
  lote: 3,
  manejadores: {
    contar: async (t) => {
      await t.actuar((tx) => tx.query("insert into ejecuciones (job, pid) values ($1, $2)", [t.id, process.pid]));
      await new Promise((r) => setTimeout(r, 15));
    },
  },
});
await new Promise((r) => setTimeout(r, Math.max(0, Number(process.env.ARRANCAR_A) - Date.now())));
for (;;) {
  const { hechos, fallidos } = await cola.procesar();
  if (!hechos && !fallidos) break;
}
await pool.end();
