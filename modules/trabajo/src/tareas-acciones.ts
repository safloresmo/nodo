import { DomainError } from "@nodo/core";
import { type ActionDef, camposDeDinero, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { alta, area, bloquear, cambia, delArea, fecha, id, motivo, texto } from "./comun.ts";
import { ESTADOS_DE_PROYECTO, ESTADOS_DE_TAREA, PRIORIDADES } from "./esquema.ts";
import { type Datos, ahoraDe, registroDe } from "./leer.ts";

// La parte opcional de tareas y proyectos. Solo existe en las áreas que la activaron («activar_parte» o «crear_trabajo»).

const conTareas = (datos: Datos): void => {
  if (!datos.partes.tareas) throw new DomainError("invalido", "esta área no tiene activada la parte de tareas: actívala con «activar_parte»");
};

export const accionesDeTareas: ActionDef[] = [
  defineAction({
    id: "trabajo.anadir_tarea",
    descripcion: "Añade una tarea de trabajo (parte opcional de tareas): su proyecto (por su nombre, si ya existe), estado, prioridad y fecha de vencimiento.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, tarea: texto, proyecto: texto.optional(), estado: z.enum(ESTADOS_DE_TAREA).default("Por hacer"), prioridad: z.enum(PRIORIDADES).optional(), vence: fecha.optional(), nota: z.string().trim().max(500).optional(), motivo, prueba: camposDeDinero.prueba }),
    salida: z.object({ tarea: id, version: z.number().int(), proyecto: z.string().nullable(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, tarea: "Revisar el informe", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const { datos } = await ahoraDe(ctx.tx, e.area);
      conTareas(datos);
      const p = e.proyecto ? registroDe(datos.proyectos, e.proyecto, (d) => d.nombre, "un proyecto") : null;
      const hecho = await alta(ctx.tx, datos, "tareas", { tarea: e.tarea, proyecto: p?.id ?? null, estado: e.estado, prioridad: e.prioridad ?? null, vence: e.vence ?? null, nota: e.nota ?? null }, e.motivo);
      return { tarea: hecho.recordId, version: hecho.record.version, proyecto: p?.d.nombre ?? null };
    },
  }),

  defineAction({
    id: "trabajo.mover_tarea",
    descripcion: "Pasa una tarea a otro estado («Por hacer», «En curso», «En revisión», «Hecha»). Si ya estaba así no escribe y lo dice; con «version» avisa de conflicto si alguien la cambió.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, tarea: texto.describe("La tarea (su nombre) o su id."), estado: z.enum(ESTADOS_DE_TAREA), version: z.number().int().optional(), motivo, prueba: camposDeDinero.prueba }),
    salida: z.object({ tarea: id, version: z.number().int(), estado: z.string(), ya_estaba: z.boolean(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, tarea: "Revisar el informe", estado: "Hecha" as const, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const pre = await ahoraDe(ctx.tx, e.area);
      conTareas(pre.datos);
      const t = registroDe(pre.datos.tareas, e.tarea, (d) => d.tarea, "una tarea");
      await bloquear(ctx.tx, t.id);
      const { datos } = await ahoraDe(ctx.tx, e.area);
      const fresca = datos.tareas.find((x) => x.id === t.id)!;
      if (e.version !== undefined && e.version !== fresca.version) throw new DomainError("conflicto", `la tarea va en la versión ${fresca.version} y mandaste la ${e.version}: alguien la cambió, vuelve a leerla`, { version: fresca.version });
      if (fresca.d.estado === e.estado) return { tarea: t.id, version: fresca.version, estado: e.estado, ya_estaba: true };
      const hecho = await cambia(ctx.tx, datos, "tareas", fresca, { estado: e.estado }, e.motivo);
      return { tarea: t.id, version: hecho.record.version, estado: e.estado, ya_estaba: false };
    },
  }),

  defineAction({
    id: "trabajo.definir_proyecto",
    descripcion: "Crea un proyecto de trabajo o cambia uno (parte opcional de tareas): nombre, cliente o equipo, estado y fecha de entrega. Sin «proyecto» crea uno nuevo (pide «nombre»).",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, proyecto: texto.optional().describe("El proyecto que cambias (su nombre o su id). Sin él se crea uno."), nombre: texto.optional(), cliente: z.string().trim().max(200).nullable().optional(), estado: z.enum(ESTADOS_DE_PROYECTO).optional(), entrega: fecha.nullable().optional(), motivo, prueba: camposDeDinero.prueba }),
    salida: z.object({ proyecto: id, version: z.number().int(), creado: z.boolean(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, nombre: "Rediseño del sitio", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const { datos } = await ahoraDe(ctx.tx, e.area);
      conTareas(datos);
      const campos = Object.fromEntries(Object.entries({ nombre: e.nombre, cliente: e.cliente, estado: e.estado, entrega: e.entrega }).filter(([, v]) => v !== undefined));
      if (e.proyecto === undefined) {
        if (!e.nombre) throw new DomainError("invalido", "para crear un proyecto manda «nombre»");
        const hecho = await alta(ctx.tx, datos, "proyectos", { estado: "Planeado", ...campos }, e.motivo);
        return { proyecto: hecho.recordId, version: hecho.record.version, creado: true };
      }
      if (!Object.keys(campos).length) throw new DomainError("invalido", "no mandaste nada que cambiar");
      const p = registroDe(datos.proyectos, e.proyecto, (d) => d.nombre, "un proyecto");
      await bloquear(ctx.tx, p.id);
      const fresco = (await ahoraDe(ctx.tx, e.area)).datos.proyectos.find((x) => x.id === p.id)!;
      const hecho = await cambia(ctx.tx, datos, "proyectos", fresco, campos, e.motivo);
      return { proyecto: p.id, version: hecho.record.version, creado: false };
    },
  }),
];
