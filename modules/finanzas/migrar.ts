import { createPool } from "@nodo/db";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones } from "./src/index.ts";
import { leerArchivoYo } from "./src/lector.ts";

// npm run migrar-yo -- [--prueba] --usuario <uuid> --area <uuid> <exportacion.sql>
// Lee la exportación de «yo», la escribe en un área de Finanzas vacía y verifica. Con --prueba lo deshace todo
// y solo imprime el reporte. Entra con la base de la aplicación (DATABASE_URL_APP), nunca con el superusuario.
// npm run migrar-yo -- --crear-area <nombre> --espacio <uuid> --usuario <uuid>
// Crea el área de Finanzas vacía con la misma acción que la web (finanzas.crear_finanzas) e imprime su id.

const args = process.argv.slice(2);
const valor = (nombre: string) => (args.includes(nombre) ? args[args.indexOf(nombre) + 1] : undefined);
const CON_VALOR = ["--usuario", "--area", "--crear-area", "--espacio"];
const archivo = args.find((a, i) => !a.startsWith("--") && !CON_VALOR.includes(args[i - 1] ?? ""));
const usuario = valor("--usuario");
const area = valor("--area");
const crearArea = valor("--crear-area");
const espacio = valor("--espacio");
if (!usuario || !process.env.DATABASE_URL_APP || (crearArea !== undefined ? !crearArea || !espacio : !archivo || !area)) {
  console.error("uso: npm run migrar-yo -- [--prueba] --usuario <uuid> --area <uuid> <exportacion.sql>   |   --crear-area <nombre> --espacio <uuid> --usuario <uuid>   (con DATABASE_URL_APP en el entorno)");
  process.exit(2);
}

const hoy = new Intl.DateTimeFormat("en-CA").format(new Date());
const pool = createPool(process.env.DATABASE_URL_APP, 2, 0);
try {
  if (crearArea !== undefined) {
    const r = (await runAction(pool, createRegistry(acciones), { userId: usuario }, "finanzas.crear_finanzas", { espacio, nombre: crearArea, motivo: "área para importar de «yo»" })) as { area: string };
    console.log(`Área creada: ${r.area}`);
  } else {
    const exportacion = leerArchivoYo(archivo!, hoy);
    const r = (await runAction(pool, createRegistry(acciones), { userId: usuario }, "finanzas.importar_de_yo", { area, exportacion, motivo: "importado de «yo»", ...(args.includes("--prueba") ? { prueba: true } : {}) })) as Record<string, any>;
    console.log(args.includes("--prueba") ? "ENSAYO: nada se guardó\n" : `Importado. Lote para deshacer: ${r.lote}\n`);
    console.log(`creados ${r.creados}, repetidos ${r.repetidos}, libro de «yo» importado ${r.libro_importado}`);
    if (r.cambiados.length) console.log(`cambiaron en «yo» desde la importación anterior (no se tocaron): ${r.cambiados.join(", ")}`);
    for (const v of r.verificacion) console.log(`${v.ok ? "ok   " : "FALLA"} ${v.regla}: ${v.detalle}`);
    console.log("\nSaldos de apertura (diferencias históricas de «yo»), en pesos:");
    for (const a of r.aperturas) console.log(`  ${a.cuenta}: en «yo» ${a.saldo_en_yo / 100}, movimientos ${a.suma_de_movimientos / 100}, apertura ${a.apertura / 100}`);
    if (r.categorias_creadas.length) console.log(`\nCategorías creadas (de fábrica en «yo» o fuera de su catálogo): ${r.categorias_creadas.join(", ")}`);
    for (const a of r.advertencias) console.log(`aviso: ${a}`);
    process.exitCode = r.ok ? 0 : 1;
  }
} finally {
  await pool.end();
}
