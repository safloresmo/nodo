import { createPool } from "@nodo/db";
import { acciones as accionesAuto } from "@nodo/auto";
import { acciones as accionesViajes } from "@nodo/viajes";
import { acciones as accionesMascotas } from "@nodo/mascotas";
import { accionesEstudio } from "@nodo/estudio";
import { accionesPersonas } from "@nodo/personas";
import { accionesRecuerdos } from "@nodo/recuerdos";
import { acciones as accionesVer } from "@nodo/ver";
import { acciones as accionesCasa } from "@nodo/casa";
import { acciones as accionesDeseados } from "@nodo/deseados";
import { accionesRecetario } from "@nodo/recetario";
import { acciones as accionesImpuestos } from "@nodo/impuestos";
import { acciones as accionesFinanzas } from "@nodo/finanzas";
import { acciones as accionesProyectos } from "@nodo/proyectos";
import { acciones as accionesSalud } from "@nodo/salud";
import { acciones as accionesTrabajo } from "@nodo/trabajo";
import { acciones } from "@nodo/nucleo";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import { conVoz } from "./src/voz.ts";

// Una acción a nombre de una persona, como si la pidiera desde su sesión: las mismas acciones y la misma seguridad por filas
// que la API, con la base de la aplicación (DATABASE_URL_APP), nunca con el superusuario. Imprime la respuesta en JSON.
//
//   node apps/api/accion.ts --usuario <uuid> <accion> '<entrada en JSON>'
//
// Sirve para operar sin la web: convertir un área de Casa (casa.convertir_area), traer a Salud (salud.traer_de_area)…

const args = process.argv.slice(2);
const i = args.indexOf("--usuario");
const usuario = i >= 0 ? args[i + 1] : undefined;
const [id, entrada = "{}"] = args.filter((_, j) => j !== i && j !== i + 1);
if (!usuario || !id || !process.env.DATABASE_URL_APP) {
  console.error("uso: node apps/api/accion.ts --usuario <uuid> <accion> '<entrada en JSON>'   (con DATABASE_URL_APP en el entorno)");
  process.exit(2);
}

const pool = createPool(process.env.DATABASE_URL_APP, 2, 0);
try {
  const registro = createRegistry(conVoz([...acciones, ...accionesFinanzas, ...accionesSalud, ...accionesCasa, ...accionesTrabajo, ...accionesProyectos, ...accionesDeseados, ...accionesRecetario(accionesCasa), ...accionesImpuestos, ...accionesAuto, ...accionesViajes, ...accionesMascotas, ...accionesEstudio(accionesDeseados), ...accionesPersonas([...acciones, ...accionesCasa, ...accionesFinanzas]), ...accionesRecuerdos(), ...accionesVer]));
  console.log(JSON.stringify(await runAction(pool, registro, { userId: usuario }, id, JSON.parse(entrada)), null, 2));
} catch (e) {
  const err = e as { code?: string; message?: string; detail?: unknown };
  console.error(JSON.stringify({ error: err.code ?? "error", mensaje: err.message, detalle: err.detail }));
  process.exitCode = 1;
} finally {
  await pool.end();
}
