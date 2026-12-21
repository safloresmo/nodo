import { createPool, withActor } from "@nodo/db";
import { correrImportacion, espacioDe } from "./src/ejecutar.ts";
import { deshacerImportacion } from "./src/importar.ts";
import { informeDelPlan, informeDeResultado } from "./src/informe.ts";
import { planDeImportacion } from "./src/plan.ts";
import { leerArchivo } from "./src/lector.ts";

// El resto de «yo» (todo menos Finanzas, que tiene su importador) a áreas nuevas de la cuenta del dueño.
//
//   node modules/importar-yo/migrar.ts --ensayo <exportacion>                       Postgres desechable, sin servidor
//   node modules/importar-yo/migrar.ts --plan <exportacion>                         el plan, sin base de datos
//   node modules/importar-yo/migrar.ts [--prueba] --usuario <uuid> [--espacio <uuid>] <exportacion>
//   node modules/importar-yo/migrar.ts --deshacer <lote@área[,…]> --usuario <uuid>
//
// Opciones: --areas salud,casa (solo esas), --huellas-originales. La exportación es el .sql o un archivo SQLite.
// Entra con la base de la aplicación (DATABASE_URL_APP), nunca con el superusuario. Imprime solo conteos y nombres
// de estructura, nunca valores.

const args = process.argv.slice(2);
const valor = (nombre: string) => (args.includes(nombre) ? args[args.indexOf(nombre) + 1] : undefined);
const CON_VALOR = ["--usuario", "--espacio", "--areas", "--deshacer"];
const archivo = args.find((a, i) => !a.startsWith("--") && !CON_VALOR.includes(args[i - 1] ?? ""));
const areas = valor("--areas")?.split(",").filter(Boolean);
const huellasOriginales = args.includes("--huellas-originales");
const hoy = new Intl.DateTimeFormat("en-CA").format(new Date());
const motivo = "importado de «yo»";

const uso = () => {
  console.error("uso: migrar.ts --ensayo|--plan <exportacion>   |   [--prueba] --usuario <uuid> [--espacio <uuid>] [--areas a,b] [--huellas-originales] <exportacion>   |   --deshacer <lote@área[,…]> --usuario <uuid>");
  process.exit(2);
};

if (args.includes("--ensayo")) {
  if (!archivo) uso();
  const { ensayo } = await import("./ensayo.ts");
  process.exitCode = await ensayo(archivo!, { areas, huellasOriginales });
} else if (args.includes("--plan")) {
  if (!archivo) uso();
  for (const l of informeDelPlan(planDeImportacion(leerArchivo(archivo!, { hoy, areas }), { huellasOriginales }))) console.log(l);
} else {
  const usuario = valor("--usuario");
  if (!usuario || !process.env.DATABASE_URL_APP || (!archivo && !args.includes("--deshacer"))) uso();
  const pool = createPool(process.env.DATABASE_URL_APP!, 2, 0);
  try {
    if (args.includes("--deshacer")) {
      const hecho = await withActor(pool, { userId: usuario! }, (tx) => deshacerImportacion(tx, valor("--deshacer")!.split(",").filter(Boolean), "deshacer la importación de «yo»"));
      console.log(`Deshecho: ${hecho.registros} renglones del libro, ${hecho.areas} áreas archivadas${hecho.conservadas ? `; ${hecho.conservadas} no se archivaron porque aún tienen registros vivos (¿el lote era de una repetición?)` : ""}. Los registros que venían archivados y el libro de «yo» se quedan.`);
    } else {
      const exportacion = leerArchivo(archivo!, { hoy, areas });
      const espacio = await espacioDe(pool, { userId: usuario! }, valor("--espacio"));
      const { resultado: r, guardado } = await correrImportacion(pool, { userId: usuario! }, { espacio, exportacion, motivo, huellasOriginales, prueba: args.includes("--prueba") });
      console.log(args.includes("--prueba") ? "ENSAYO: nada se guardó\n" : guardado ? "Importado.\n" : "NO SE GUARDÓ NADA: la importación no cuadra, se deshizo entera.\n");
      for (const l of informeDeResultado(r)) console.log(l);
      // una repetición no crea nada: sus lotes están vacíos y no son los que se deshacen
      if (guardado) console.log(r.creados ? `\nPara deshacerla: --deshacer ${r.lotes.map((l) => `${l.lote}@${l.area}`).join(",")}` : "\nNo se creó nada: no hay nada nuevo que deshacer.");
      process.exitCode = r.ok ? 0 : 1;
    }
  } finally {
    await pool.end();
  }
}
