import { type ActionDef, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";

// «Volver a buscar» el logotipo de una marca: lo guardado se marca vencido (se sigue mostrando) y el proceso de
// trabajos lo pide otra vez, con los topes de la cola. La base limita a una vez por hora por marca.
export const logos: ActionDef[] = [
  defineAction({
    id: "nucleo.volver_a_buscar_logo",
    descripcion: "Vuelve a buscar el logotipo de una marca (el id del catálogo o su dominio). Mientras llega el nuevo se sigue mostrando el que había.",
    permiso: "leer",
    agentes: false,
    porMinuto: 10,
    entrada: z.strictObject({ clave: z.string().regex(/^[a-z0-9][a-z0-9.-]{1,80}$/, "una marca del catálogo o un dominio") }),
    salida: z.object({ en_cola: z.boolean().describe("false: la cola de logotipos está llena, prueba en un rato.") }),
    ejemplo: () => ({ clave: "netflix" }),
    async ejecutar({ tx }, e) {
      const { rows } = await tx.query("select app.logo_recheck($1, now()) as ok", [e.clave]);
      return { en_cola: rows[0].ok as boolean };
    },
  }),
];
