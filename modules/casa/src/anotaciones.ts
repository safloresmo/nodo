import { randomUUID } from "node:crypto";
import { DomainError } from "@nodo/core";
import { applyChange, undoBatch } from "@nodo/db";
import { type ActionDef, camposDeDinero, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { area, delArea, id, motivo, persona as personaEntrada } from "./comun.ts";
import { leer, personaDe, registroDe } from "./leer.ts";

export const accionesDeAnotaciones: ActionDef[] = [
  defineAction({
    id: "casa.resolver_anotacion_miembro",
    descripcion: "Conserva una anotación importada de una persona: la empareja con una cuenta que tiene acceso o una invitación nominal vigente, o la archiva. No crea personas; escribe en el libro y devuelve un lote reversible.",
    permiso: "definicion",
    prueba: true,
    entrada: z.strictObject({ area, anotacion: z.string().trim().min(1).describe("La anotación sin cuenta: su nombre anotado o su id."), version: z.number().int().positive(), decision: z.enum(["emparejar", "archivar"]), persona: personaEntrada.optional().describe("Solo para emparejar: la cuenta que tiene acceso al área o una invitación vigente, por su nombre o su id."), motivo, prueba: camposDeDinero.prueba }),
    salida: z.object({ anotacion: id, lote: id, decision: z.enum(["emparejar", "archivar"]), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, anotacion: e.registro, version: e.version, decision: "archivar" as const, motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      const datos = await leer(tx, e.area);
      const registro = registroDe(datos.miembros, e.anotacion, (d) => d.nombre_anotado ?? d.apodo ?? "", "anotación");
      if (registro.version !== e.version) throw new DomainError("conflicto", "la anotación cambió; vuelve a leerla");
      if (registro.d.persona) throw new DomainError("invalido", "esta anotación ya está emparejada");
      const lote = randomUUID();
      if (e.decision === "emparejar") {
        if (!e.persona) throw new DomainError("invalido", "indica la cuenta real que corresponde a esta anotación");
        const persona = personaDe(datos, e.persona);
        await applyChange(tx, { collectionId: datos.colecciones.miembros!, recordId: registro.id, change: { kind: "update", patch: { persona: persona.id }, version: registro.version }, reason: e.motivo, unit: "centavos", batch: lote });
      } else {
        await applyChange(tx, { collectionId: datos.colecciones.miembros!, recordId: registro.id, change: { kind: "archive", version: registro.version }, reason: e.motivo, batch: lote });
      }
      return { anotacion: registro.id, lote, decision: e.decision };
    },
  }),
  defineAction({
    id: "casa.deshacer_resolucion_miembro",
    descripcion: "Deshace el emparejamiento o archivo de una anotación con su lote, si nadie la cambió después.",
    permiso: "definicion",
    agentes: false,
    prueba: true,
    entrada: z.strictObject({ area, lote: id, motivo, prueba: camposDeDinero.prueba }),
    salida: z.object({ deshechos: z.number().int(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, lote: e.lote, motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      // solo el lote de una resolución de esta área: ningún otro lote se deshace por aquí
      const { rows } = await tx.query(
        `select count(*)::int as n, (count(*) filter (where l.area_id = $2 and l.target_type = 'record' and exists (
           select 1 from records r join collections c on c.id = r.collection_id where r.id = l.target_id and c.owner_module = 'casa' and c.key = 'miembros')))::int as ok
         from ledger l where l.batch = $1 and l.undoes is null`,
        [e.lote, e.area],
      );
      if (rows[0].n === 0 || rows[0].n !== rows[0].ok) throw new DomainError("no_existe", "no hay ninguna resolución de anotaciones con ese lote en esta área");
      return { deshechos: await undoBatch(tx, e.lote, e.motivo) };
    },
  }),
];
