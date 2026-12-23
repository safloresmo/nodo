import { DomainError, normalizeConcept } from "@nodo/core";
import { type DineroDeColeccion, type Tx, applyChange, categoriaPropuesta, coleccionesDeDinero, conectarRegistro, crearDesdeMovimiento, daGastos, declararCargos, dineroDe, enlazar, igualar, leerGasto, leerMovimiento, origenesDe, preferencia, seSepararon } from "@nodo/db";
import { type ActionDef, camposDeDinero, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { cargoVigente, diaPorFijar, siguienteFecha } from "./calculos.ts";
import { alta, area, delArea, fecha, id, motivo, movimiento, pesos } from "./comun.ts";
import { hoyDe, leer } from "./leer.ts";

// Las conexiones de dinero vistas desde Finanzas (docs/plan/conexiones.md). La regla vive en la puerta de escritura (@nodo/db): aquí se
// pregunta, se elige y se suma. Qué áreas hay y cómo se leen sus gastos lo declara cada módulo; aquí no se nombra a ninguno.

// Un pago de otra área que es un cargo fijo de aquí: se registra ese, con lo que de verdad costó, y se adelanta su fecha.
declararCargos(async (tx, o) => {
  const datos = await leer(tx, o.area);
  const r = datos.recurrentes.find((x) => x.id === o.cargo);
  if (!r || (r.d.estado ?? "activo") !== "activo" || !cargoVigente(r.d)) throw new DomainError("no_existe", "ese cargo fijo no existe, está pausado o ya terminó");
  const cuenta = datos.cuentas.find((c) => c.id === o.cuenta)!;
  const frecuencia = r.d.frecuencia ?? "mensual";
  const dia = diaPorFijar(r.d.siguiente_fecha, r.d.dia, frecuencia);
  await applyChange(tx, { collectionId: datos.colecciones.recurrentes!, recordId: r.id, change: { kind: "update", patch: { siguiente_fecha: siguienteFecha(r.d.siguiente_fecha, frecuencia, r.d.dia), ...(dia === null ? {} : { dia }) }, version: r.version }, reason: o.motivo, batch: o.lote });
  return (await alta(tx, datos, "movimientos", movimiento(cuenta, { fecha: o.fecha, importe: -o.monto, concepto: r.d.nombre, clase: "gasto", categoria: r.d.categoria ?? o.categoria, operacion: o.lote, origen: "recurrente" }), o.motivo, { lote: o.lote })).recordId;
});

const DIA = 86_400_000;
const lejos = (a: string, b: string): number => Math.abs(Date.parse(a) - Date.parse(b)) / DIA;
const palabras = (t: string): string[] => normalizeConcept(t).split(" ").filter((p) => p.length > 2);
const seParecen = (a: string, b: string): boolean => { const de = new Set(palabras(a)); return palabras(b).some((p) => de.has(p)); };

/** Crea en su área el gasto de un movimiento («es de mi viaje a Lago Azul») y los conecta. */
export async function decirDeQueEs(tx: Tx, movimiento: string, de: { area?: string | undefined; cosa?: string | undefined }, lote?: string): Promise<{ registro: string; lote: string }> {
  const modulo = de.area ? (await tx.query("select module from areas where id = $1 and not archived and app.can(id, 'write')", [de.area])).rows[0]?.module : null;
  const c = coleccionesDeDinero().find((x) => x.modulo === modulo && x.def.nuevo);
  if (!c) throw new DomainError("no_existe", "esa área no existe, no puedes escribir en ella o no lleva gastos");
  if (c.def.cosa && !de.cosa) throw new DomainError("invalido", "di de cuál es («cosa»)");
  return crearDesdeMovimiento(tx, { movimiento, area: de.area!, modulo: c.modulo, clave: c.clave, cosa: c.def.cosa ? de.cosa! : null, ...(lote ? { lote } : {}) });
}

const salidaOrigen = z.object({
  conexion: id,
  tipo: z.enum(["gasto", "reembolso"]),
  registro: id,
  area: id,
  area_nombre: z.string(),
  modulo: z.string(),
  clave: z.string(),
  cosa: id.nullable(),
  cosa_nombre: z.string().nullable(),
  frase: z.string().describe("«De tu viaje a Lago Azul»."),
});
const salidaGasto = z.object({ concepto: z.string(), monto: z.string(), moneda: z.string(), fecha: z.string() });

interface GastoDeArea { registro: string; huella: string; area: string; area_nombre: string; modulo: string; clave: string; cosa: string | null; concepto: string; centavos: number; moneda: string; fecha: string; def: DineroDeColeccion }

/** Los gastos de las áreas donde quien pide puede escribir y que no están en Finanzas, los más nuevos primero. */
async function sinConectar(tx: Tx, persona: string): Promise<GastoDeArea[]> {
  const lista: GastoDeArea[] = [];
  for (const { modulo, clave, def } of coleccionesDeDinero()) {
    const { rows } = await tx.query(
      `select r.id, r.data, a.id as area, a.name from records r join collections c on c.id = r.collection_id join areas a on a.id = r.area_id
       where c.owner_module = $1 and c.key = $2 and not r.archived and not a.archived and app.can(a.id, 'write') and not exists (select 1 from money_links l join records m on m.id = l.movement_id where l.record_id = r.id and not m.archived)
       order by r.id desc limit 2000`,
      [modulo, clave],
    );
    for (const r of rows) {
      const g = leerGasto(def, r.data);
      if (!g || (def.quien && r.data[def.quien] !== persona)) continue;
      lista.push({ registro: r.id, huella: def.huella + r.id, area: r.area, area_nombre: r.name, modulo, clave, cosa: def.cosa ? (r.data[def.cosa.campo] ?? null) : null, def, ...g });
    }
  }
  return lista;
}

export const accionesDeConexiones: ActionDef[] = [
  defineAction({
    id: "finanzas.destino_de_gasto",
    descripcion: "Lo que hace falta para llevar a Finanzas un gasto de un área: qué prefiere la persona en esa área («solo», «preguntar» o «no»), en qué áreas de Finanzas puede anotar, sus cuentas y categorías, la cuenta y la categoría que se proponen, y lo que evita contarlo dos veces: movimientos que parecen el mismo y cargos fijos que tocan por esos días.",
    permiso: "leer",
    entrada: z.strictObject({
      area: id.describe("El área del gasto (el viaje, la casa…), no la de Finanzas."),
      clave: z.string().max(60).optional().describe("La colección del gasto, para proponer su categoría."),
      en: id.optional().describe("El área de Finanzas; sin ella, la habitual o la única."),
      concepto: z.string().max(200).optional(),
      monto: z.string().max(30).optional().describe("Con él se buscan movimientos parecidos."),
      moneda: z.string().max(3).optional(),
      fecha: fecha.optional(),
    }),
    salida: z.object({
      modo: z.enum(["solo", "preguntar", "no"]),
      detalle: z.boolean(),
      neutro: z.string().nullable().describe("Lo que dirá Finanzas si no se pide el detalle."),
      areas: z.array(z.object({ area: id, nombre: z.string() })),
      en: id.nullable(),
      cuentas: z.array(z.object({ cuenta: id, nombre: z.string(), clase: z.string(), moneda: z.string() })),
      categorias: z.array(z.object({ categoria: id, nombre: z.string() })),
      cuenta: id.nullable(),
      habitual: z.boolean().describe("La persona ya eligió cuenta para esta área."),
      categoria: id.nullable(),
      parecidos: z.array(z.object({ movimiento: id, cuenta_nombre: z.string() }).extend(salidaGasto.shape)),
      cargos: z.array(z.object({ cargo: id, nombre: z.string(), monto: z.string().nullable(), fecha: z.string(), cuenta: id.nullable() })),
    }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar({ tx }, e) {
      const pref = await preferencia(tx, e.area);
      const modulo = (await tx.query("select module from areas where id = $1", [e.area])).rows[0]?.module as string | undefined;
      // un área que todavía no guarda esos gastos (falta ponerla al día) no los ofrece
      const tiene = new Set((await tx.query("select key from collections where area_id = $1 and owner_module = $2 and not archived", [e.area, modulo])).rows.map((c) => c.key));
      const def = coleccionesDeDinero().find((c) => c.modulo === modulo && tiene.has(c.clave) && (!e.clave || c.clave === e.clave))?.def;
      const areas = (await tx.query("select id, name from areas where module = 'finanzas' and not archived and app.can(id, 'write') order by id")).rows as { id: string; name: string }[];
      const en = areas.find((a) => a.id === (e.en ?? pref.finance_id))?.id ?? areas[0]?.id ?? null;
      const comun = { modo: pref.mode, detalle: pref.detail, neutro: def?.neutro ?? null, areas: areas.map((a) => ({ area: a.id, nombre: a.name })), en };
      if (!en || !def) return { ...comun, en: def ? en : null, areas: def ? comun.areas : [], cuentas: [], categorias: [], cuenta: null, habitual: false, categoria: null, parecidos: [], cargos: [] };
      const datos = await leer(tx, en);
      const moneda = e.moneda ?? "MXN";
      // primero las de su moneda; las de otra también sirven, diciendo cuánto cobraron
      const cuentas = datos.cuentas.filter((c) => daGastos(c.d as never)).sort((a, b) => Number(b.d.moneda === moneda) - Number(a.d.moneda === moneda));
      const categorias = datos.categorias.filter((c) => !c.d.oculta && c.d.tipo !== "ingreso").map((c) => ({ id: c.id, nombre: c.d.nombre }));
      const habitual = cuentas.find((c) => c.id === pref.account_id);
      const dia = e.fecha ?? (await hoyDe(tx));
      const centavos = e.monto && /^\d+(\.\d{1,2})?$/.test(e.monto) ? Math.round(Number(e.monto) * 100) : null;
      const nombres = new Map(datos.cuentas.map((c) => [c.id, c.d.nombre]));
      const candidatos = centavos === null ? [] : datos.movimientos.filter((m) => leerMovimiento(m.d as never)?.centavos === centavos && m.d.moneda === moneda && lejos(m.d.fecha, dia) <= 5);
      const ya = new Set((candidatos.length ? (await tx.query("select movement_id from money_links where movement_id = any($1::uuid[])", [candidatos.map((m) => m.id)])).rows : []).map((x) => x.movement_id));
      return {
        ...comun,
        cuentas: cuentas.map((c) => ({ cuenta: c.id, nombre: c.d.nombre, clase: c.d.clase, moneda: c.d.moneda })),
        categorias: categorias.map((c) => ({ categoria: c.id, nombre: c.nombre })),
        cuenta: (habitual?.d.moneda === moneda ? habitual : undefined)?.id ?? cuentas[0]?.id ?? null,
        habitual: !!habitual,
        categoria: categorias.find((c) => c.id === pref.category_id)?.id ?? categoriaPropuesta(categorias, def.categorias)?.id ?? null,
        parecidos: candidatos.filter((m) => !ya.has(m.id)).slice(0, 3).map((m) => ({ movimiento: m.id, cuenta_nombre: nombres.get(m.d.cuenta) ?? "", concepto: m.d.concepto, monto: pesos(-m.d.importe), moneda: m.d.moneda, fecha: m.d.fecha })),
        cargos: datos.recurrentes
          .filter((r) => (r.d.estado ?? "activo") === "activo" && cargoVigente(r.d) && (r.d.moneda ?? "MXN") === moneda && lejos(r.d.siguiente_fecha, dia) <= 12 && ((e.concepto && seParecen(r.d.nombre, e.concepto)) || (centavos !== null && r.d.monto === centavos)))
          .slice(0, 3)
          .map((r) => ({ cargo: r.id, nombre: r.d.nombre, monto: r.d.monto === null ? null : pesos(r.d.monto), fecha: r.d.siguiente_fecha, cuenta: r.d.cuenta })),
      };
    },
  }),

  defineAction({
    id: "finanzas.preferir_conexion",
    descripcion: "Dice qué hacer con los gastos de un área: «solo» (se anotan solos en Finanzas), «preguntar» (por omisión) o «no» (no se ofrecen), con la cuenta y la categoría habituales. Es de cada persona. Con «solo», lo de $5,000 o más se sigue preguntando.",
    permiso: "datos",
    agentes: false,
    prueba: true,
    entrada: z.strictObject({ area: id.describe("El área del gasto."), modo: z.enum(["solo", "preguntar", "no"]), en: id.nullable().optional(), cuenta: id.nullable().optional(), categoria: id.nullable().optional(), detalle: z.boolean().optional(), motivo, ...camposDeDinero }),
    salida: z.object({ modo: z.string(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, modo: "preguntar" as const, motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      const antes = await preferencia(tx, e.area);
      const [en, cuenta, categoria] = [e.en === undefined ? antes.finance_id : e.en, e.cuenta === undefined ? antes.account_id : e.cuenta, e.categoria === undefined ? antes.category_id : e.categoria];
      if (e.modo === "solo" && (!en || !cuenta)) throw new DomainError("invalido", "para anotarlos solos elige la cuenta de Finanzas");
      if (en) {
        const datos = await leer(tx, en);
        if (cuenta && !datos.cuentas.some((c) => c.id === cuenta && daGastos(c.d as never))) throw new DomainError("no_existe", "esa cuenta no existe en esa área de Finanzas");
        if (categoria && !datos.categorias.some((c) => c.id === categoria)) throw new DomainError("no_existe", "esa categoría no existe en esa área de Finanzas");
      }
      await tx.query(
        `insert into money_preferences (user_id, area_id, mode, finance_id, account_id, category_id, detail) values (app.user_id(), $1, $2, $3, $4, $5, $6)
         on conflict (user_id, area_id) do update set mode = $2, finance_id = $3, account_id = $4, category_id = $5, detail = $6, updated_at = now()`,
        [e.area, e.modo, en, en ? cuenta : null, en ? categoria : null, e.detalle ?? antes.detail],
      );
      return { modo: e.modo };
    },
  }),

  defineAction({
    id: "finanzas.anotar_de_area",
    descripcion: "Lleva a Finanzas un gasto que ya está en su área (un viaje, la casa, la salud…) y los deja conectados: se corrige en un lado y el otro lo sigue. Si ya se había anotado, conecta el que hay. Lo que no mandes sale de lo que la persona prefiere en esa área. «monto» es lo que cobró la cuenta: obligatorio si es de otra moneda. Con «movimiento» conecta uno que ya está; con «cargo» registra ese cargo fijo.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      registro: id.describe("El gasto en su área."),
      en: id.optional().describe("El área de Finanzas."),
      cuenta: z.string().trim().min(1).max(200).optional().describe("El nombre o el id."),
      categoria: z.string().trim().min(1).max(200).nullable().optional(),
      detalle: z.boolean().optional().describe("En un gasto de salud, decir también qué fue."),
      monto: z.union([z.string(), z.number()]).optional(),
      movimiento: id.optional(),
      cargo: id.optional(),
      motivo,
      ...camposDeDinero,
    }),
    salida: z.object({ movimiento: id, area: id, monto: z.string(), moneda: z.string(), ya_estaba: z.boolean(), lote: id, prueba: z.literal(true).optional() }),
    area: async ({ tx }, e) => (await tx.query("select area_id from records where id = $1", [e.registro])).rows[0]?.area_id ?? null,
    ejemplo: (e) => ({ registro: e.registro, cuenta: "Nómina", motivo: "ejemplo" }),
    async ejecutar({ tx }, { registro, en, motivo: _, prueba: __, confirmacion: ___, ...destino }) {
      const { hecho, lote } = await conectarRegistro(tx, registro, { area: en, ...destino });
      return { movimiento: hecho.movimiento, area: hecho.area, monto: hecho.monto, moneda: hecho.moneda, ya_estaba: hecho.ya_estaba, lote };
    },
  }),

  defineAction({
    id: "finanzas.ver_conexion",
    descripcion: "El otro lado de un gasto: con el id de un movimiento dice de qué área viene («De tu viaje a Lago Azul»); con el de un gasto de un área, en qué cuenta de Finanzas está. «separados»: los montos ya no coinciden y hay que elegir. Si no puedes leer las dos áreas, responde como si no hubiera conexión.",
    permiso: "leer",
    entrada: z.strictObject({ registro: id }),
    salida: z.object({
      es_gasto: z.boolean().describe("El registro es un gasto que se puede conectar."),
      conexion: salidaOrigen
        .extend({ movimiento: id, movimiento_area: id, cuenta_nombre: z.string(), en_area: salidaGasto.nullable(), en_finanzas: salidaGasto, estado: z.enum(["igual", "separados", "sin_area", "sin_movimiento"]), se_puede_corregir: z.boolean() })
        .nullable(),
    }),
    area: async ({ tx }, e) => (await tx.query("select area_id from records where id = $1", [e.registro])).rows[0]?.area_id ?? null,
    ejemplo: (e) => ({ registro: e.registro }),
    async ejecutar({ tx }, e) {
      const propio = (await tx.query("select r.data, r.archived, c.key, c.owner_module from records r join collections c on c.id = r.collection_id where r.id = $1", [e.registro])).rows[0];
      const def0 = dineroDe(propio.owner_module, propio.key);
      const es_gasto = !propio.archived && (def0 ? leerGasto(def0, propio.data) : propio.owner_module === "finanzas" && propio.key === "movimientos" ? (leerMovimiento(propio.data) ?? (propio.data.clase === "reembolso" ? {} : null)) : null) !== null;
      const l = (
        await tx.query(
          `select l.*, r.data as rd, r.archived as ra, c.key, m.data as md, m.archived as ma, a.name, a.module, app.can(l.area_id, 'write') and app.can(l.finance_id, 'write') as puede,
                  (select k.data ->> 'nombre' from records k where k.id = (m.data ->> 'cuenta')::uuid) as cuenta
           from money_links l join records r on r.id = l.record_id join collections c on c.id = r.collection_id join records m on m.id = l.movement_id join areas a on a.id = l.area_id
           where (l.record_id = $1 and l.kind = 'gasto') or l.movement_id = $1 order by m.archived, l.id desc limit 1`,
          [e.registro],
        )
      ).rows[0];
      if (!l) return { es_gasto, conexion: null };
      const def = dineroDe(l.module, l.key)!;
      const g = leerGasto(def, l.rd);
      const mov = { concepto: String(l.md.concepto), centavos: Math.abs(l.md.importe), moneda: String(l.md.moneda), fecha: String(l.md.fecha) };
      const cosa = def.cosa ? ((l.rd[def.cosa.campo] as string | undefined) ?? null) : null;
      const nombre = cosa ? ((await tx.query("select data ->> $2 as n from records where id = $1", [cosa, def.cosa!.nombre])).rows[0]?.n ?? null) : null;
      const decir = (x: typeof mov) => ({ concepto: x.concepto, monto: pesos(x.centavos), moneda: x.moneda, fecha: x.fecha });
      const estado = l.ma ? "sin_movimiento" : l.ra || !g ? "sin_area" : l.kind === "gasto" && seSepararon(g, mov, { area: Number(l.seen_record), movimiento: Number(l.seen_movement) }) ? "separados" : "igual";
      return {
        es_gasto,
        conexion: {
          conexion: l.id, tipo: l.kind, registro: l.record_id, area: l.area_id, area_nombre: l.name, modulo: l.module, clave: l.key, cosa, cosa_nombre: nombre, frase: nombre ? `${def.de} ${nombre}` : def.cosa ? `De ${l.name}` : def.de,
          movimiento: l.movement_id, movimiento_area: l.finance_id, cuenta_nombre: l.cuenta ?? "", en_area: g && decir(g), en_finanzas: decir(mov), estado, se_puede_corregir: l.puede,
        },
      } as never;
    },
  }),

  defineAction({
    id: "finanzas.igualar_conexion",
    descripcion: "Cuando un gasto dice un monto en su área y otro en Finanzas, elige: «area» o «finanzas» pasan el monto de ese lado al otro; «asi» deja los dos como están y no vuelve a avisar.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ conexion: id, usar: z.enum(["area", "finanzas", "asi"]), motivo, ...camposDeDinero }),
    salida: z.object({ lote: id.nullable(), prueba: z.literal(true).optional() }),
    area: async ({ tx }, e) => (await tx.query("select finance_id from money_links where id = $1", [e.conexion])).rows[0]?.finance_id ?? null,
    ejemplo: (e) => ({ conexion: e.registro, usar: "asi" as const, motivo: "ejemplo" }),
    ejecutar: ({ tx }, e) => igualar(tx, e.conexion, e.usar, e.motivo),
  }),

  defineAction({
    id: "finanzas.soltar_conexion",
    descripcion: "Separa gastos conectados: los dos lados se quedan como están y dejan de seguirse. No borra nada.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ conexiones: z.array(id).min(1).max(200), motivo, ...camposDeDinero }),
    salida: z.object({ sueltas: z.number().int(), prueba: z.literal(true).optional() }),
    area: async ({ tx }, e) => (await tx.query("select finance_id from money_links where id = $1", [e.conexiones[0]])).rows[0]?.finance_id ?? null,
    ejemplo: (e) => ({ conexiones: [e.registro], motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      return { sueltas: (await tx.query("delete from money_links where id = any($1::uuid[])", [e.conexiones])).rowCount ?? 0 };
    },
  }),

  defineAction({
    id: "finanzas.gastos_parecidos",
    descripcion: "Los gastos de tus áreas que ya están anotados en Finanzas sin estar conectados: por su huella, o con el mismo monto y moneda y hasta 3 días de diferencia. Solo los propone; para conectarlos, «conectar_gastos» con los pares que elijas.",
    permiso: "leer",
    entrada: z.strictObject({ area, limite: z.number().int().min(1).max(200).default(100) }),
    salida: z.object({ total: z.number().int(), pares: z.array(z.object({ registro: id, movimiento: id, seguro: z.boolean().describe("Es el mismo por su huella, no por parecido."), area: id, area_nombre: z.string(), modulo: z.string(), en_area: salidaGasto, en_finanzas: salidaGasto })) }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar({ tx, userId }, e) {
      const movimientos = (
        await tx.query(
          `select r.id, r.data, r.fingerprint from records r join collections c on c.id = r.collection_id
           where r.area_id = $1 and c.owner_module = 'finanzas' and c.key = 'movimientos' and not r.archived and not exists (select 1 from money_links l where l.movement_id = r.id) order by r.id desc limit 5000`,
          [e.area],
        )
      ).rows.flatMap((r) => { const g = leerMovimiento(r.data); return g ? [{ id: r.id as string, huella: r.fingerprint as string | null, ...g }] : []; });
      const libres = new Set(movimientos.map((m) => m.id));
      const porHuella = new Map(movimientos.filter((m) => m.huella).map((m) => [m.huella!, m]));
      const gastos = await sinConectar(tx, userId);
      const pares: { g: GastoDeArea; m: (typeof movimientos)[number]; seguro: boolean }[] = [];
      const tomar = (g: GastoDeArea, m: (typeof movimientos)[number] | undefined, seguro: boolean) => { if (m && libres.delete(m.id)) pares.push({ g, m, seguro }); };
      for (const g of gastos) tomar(g, porHuella.get(g.huella), true);
      const hechos = new Set(pares.map((p) => p.g.registro));
      for (const g of gastos) {
        if (hechos.has(g.registro)) continue;
        tomar(g, movimientos.filter((m) => libres.has(m.id) && m.centavos === g.centavos && m.moneda === g.moneda && lejos(m.fecha, g.fecha) <= 3).sort((a, b) => lejos(a.fecha, g.fecha) - lejos(b.fecha, g.fecha))[0], false);
      }
      const decir = (x: { concepto: string; centavos: number; moneda: string; fecha: string }) => ({ concepto: x.concepto, monto: pesos(x.centavos), moneda: x.moneda, fecha: x.fecha });
      return { total: pares.length, pares: pares.sort((a, b) => (a.g.fecha < b.g.fecha ? 1 : -1)).slice(0, e.limite).map(({ g, m, seguro }) => ({ registro: g.registro, movimiento: m.id, seguro, area: g.area, area_nombre: g.area_nombre, modulo: g.modulo, en_area: decir(g), en_finanzas: decir(m) })) };
    },
  }),

  defineAction({
    id: "finanzas.conectar_gastos",
    descripcion: "Conecta gastos de tus áreas con movimientos que ya están en Finanzas, por pares. No crea ni cambia ningún monto; si dicen distinto, se quedan así. Para separarlos, «soltar_conexion».",
    permiso: "datos",
    prueba: true,
    porMinuto: 20,
    entrada: z.strictObject({ area, pares: z.array(z.strictObject({ registro: id, movimiento: id })).min(1).max(200), motivo, ...camposDeDinero }),
    salida: z.object({ conectados: z.number().int(), conexiones: z.array(id), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, pares: [{ registro: e.registro, movimiento: e.registro }], motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      const conexiones: string[] = [];
      for (const p of e.pares) {
        const { hecho } = await conectarRegistro(tx, p.registro, { area: e.area, movimiento: p.movimiento });
        conexiones.push((await tx.query("select id from money_links where movement_id = $1", [hecho.movimiento])).rows[0].id);
      }
      return { conectados: conexiones.length, conexiones };
    },
  }),

  defineAction({
    id: "finanzas.cosas_para_conectar",
    descripcion: "De qué puede ser un movimiento: tus viajes, mascotas, autos, tu casa o tu salud, donde puedes escribir. Si es un reembolso, los gastos ya conectados de esa área de Finanzas de los que puede ser la devolución.",
    permiso: "leer",
    entrada: z.strictObject({ movimiento: id.optional(), area: area.optional().describe("Sin movimiento, el área de Finanzas donde se va a anotar.") }).refine((e) => (e.movimiento === undefined) !== (e.area === undefined), "manda «movimiento» o «area», uno solo"),
    salida: z.object({
      areas: z.array(z.object({ area: id, nombre: z.string(), modulo: z.string(), con_cosa: z.boolean(), cosas: z.array(z.object({ cosa: id, nombre: z.string() })) })),
      gastos: z.array(z.object({ movimiento: id, frase: z.string() }).extend(salidaGasto.shape)),
    }),
    area: async ({ tx }, e) => e.area ?? (await tx.query("select area_id from records where id = $1", [e.movimiento])).rows[0]?.area_id ?? null,
    ejemplo: (e) => ({ movimiento: e.registro }),
    async ejecutar({ tx }, e) {
      const m = e.movimiento ? (await tx.query("select area_id, data from records where id = $1", [e.movimiento])).rows[0] : null;
      if (m?.data.clase === "reembolso") {
        const filas = (await tx.query("select r.id, r.data from money_links l join records r on r.id = l.movement_id where l.finance_id = $1 and l.kind = 'gasto' and not r.archived and r.data ->> 'moneda' = $2 and r.data ->> 'fecha' <= $3 order by r.data ->> 'fecha' desc limit 60", [m.area_id, m.data.moneda, m.data.fecha])).rows;
        const origenes = await origenesDe(tx, filas.map((f) => f.id));
        return { areas: [], gastos: filas.flatMap((f) => { const o = origenes.get(f.id); return o ? [{ movimiento: f.id, frase: o.frase, concepto: String(f.data.concepto), monto: pesos(Math.abs(f.data.importe)), moneda: String(f.data.moneda), fecha: String(f.data.fecha) }] : []; }) };
      }
      const areas = [];
      for (const { modulo, clave, def } of coleccionesDeDinero()) {
        if (!def.nuevo) continue;
        const { rows } = await tx.query("select a.id, a.name from areas a join collections c on c.area_id = a.id and c.owner_module = $1 and c.key = $2 and not c.archived where a.module = $1 and not a.archived and app.can(a.id, 'write') order by a.id", [modulo, clave]);
        for (const a of rows) {
          const cosas = def.cosa ? (await tx.query("select r.id, r.data ->> $3 as n from records r join collections c on c.id = r.collection_id where r.area_id = $1 and c.key = $2 and c.owner_module = $4 and not r.archived order by r.id desc limit 60", [a.id, def.cosa.coleccion, def.cosa.nombre, modulo])).rows : [];
          if (def.cosa && !cosas.length) continue;
          areas.push({ area: a.id, nombre: a.name, modulo, con_cosa: !!def.cosa, cosas: cosas.map((c) => ({ cosa: c.id, nombre: c.n ?? "" })) });
        }
      }
      return { areas, gastos: [] };
    },
  }),

  defineAction({
    id: "finanzas.es_de",
    descripcion: "Dice de qué es un movimiento ya anotado en Finanzas: crea el gasto en su área («es de mi viaje a Lago Azul») y los conecta. Para un reembolso, manda en «gasto» el movimiento que te devolvieron: resta de lo que costó.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ movimiento: id, de: id.optional().describe("El área: Viajes, Casa, Mascotas…"), cosa: id.optional().describe("El viaje, la mascota, el auto."), gasto: id.optional().describe("Solo para un reembolso: el movimiento del gasto."), motivo, ...camposDeDinero }),
    salida: z.object({ frase: z.string(), registro: id, conexion: id, lote: id.nullable().describe("Con «deshacer_carga» se quita el gasto creado en el área."), prueba: z.literal(true).optional() }),
    area: async ({ tx }, e) => (await tx.query("select area_id from records where id = $1", [e.movimiento])).rows[0]?.area_id ?? null,
    ejemplo: (e) => ({ movimiento: e.registro, de: e.area, motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      let lote: string | null = null;
      const m = (await tx.query("select data, archived from records where id = $1", [e.movimiento])).rows[0];
      if (m.data.clase === "reembolso") {
        const suyo = e.gasto ? (await tx.query("select record_id from money_links where movement_id = $1 and kind = 'gasto'", [e.gasto])).rows[0] : null;
        if (!suyo) throw new DomainError("invalido", "di de qué gasto es el reembolso («gasto»)");
        const centavos = Math.abs(m.data.importe);
        await enlazar(tx, suyo.record_id, e.movimiento, "reembolso", centavos, centavos);
      } else {
        lote = (await decirDeQueEs(tx, e.movimiento, { area: e.de, cosa: e.cosa })).lote;
      }
      const o = (await origenesDe(tx, [e.movimiento])).get(e.movimiento)!;
      return { frase: o.frase, registro: o.registro, conexion: o.conexion, lote };
    },
  }),

  defineAction({
    id: "finanzas.lo_que_te_cuesta",
    descripcion: "Lo que te cuesta cada cosa en un año: tu casa, tu salud, cada viaje, cada mascota, cada auto. Suma lo conectado de Finanzas mes por mes, menos sus reembolsos, sin mezclar monedas. Una compra a meses cuenta completa el día de la compra; lo de fecha futura todavía no. «separados»: los gastos cuyo monto ya no coincide con el de su área, para elegir cuál vale con «igualar_conexion».",
    permiso: "leer",
    entrada: z.strictObject({ area, anio: z.number().int().min(1990).max(2100).optional().describe("Sin él, este año."), hoy: fecha.optional() }),
    salida: z.object({
      hoy: z.string(),
      anio: z.number().int(),
      cosas: z.array(z.object({ area: id, area_nombre: z.string(), modulo: z.string(), cosa: id.nullable(), nombre: z.string(), moneda: z.string(), total: z.string(), gastos: z.number().int(), por_mes: z.array(z.string()).describe("De enero a diciembre, en pesos.") })),
      separados: z.array(z.object({ movimiento: id, conexion: id, area_nombre: z.string(), en_area: salidaGasto, en_finanzas: salidaGasto })),
    }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar({ tx }, e) {
      const hoy = e.hoy ?? (await hoyDe(tx));
      const anio = e.anio ?? Number(hoy.slice(0, 4));
      const filas = (await tx.query("select m.id, m.data from money_links l join records m on m.id = l.movement_id where l.finance_id = $1 and not m.archived and m.data ->> 'fecha' between $2 and $3", [e.area, `${anio}-01-01`, `${anio}-12-31`])).rows.filter((f) => f.data.fecha <= hoy);
      const origenes = await origenesDe(tx, filas.map((f) => f.id));
      const grupos = new Map<string, { area: string; area_nombre: string; modulo: string; cosa: string | null; nombre: string; moneda: string; total: number; gastos: number; por_mes: number[] }>();
      for (const f of filas) {
        const o = origenes.get(f.id);
        if (!o) continue;
        const moneda = String(f.data.moneda);
        const k = `${o.area}|${o.cosa ?? ""}|${moneda}`;
        const g = grupos.get(k) ?? { area: o.area, area_nombre: o.area_nombre, modulo: o.modulo, cosa: o.cosa, nombre: o.cosa_nombre ?? o.area_nombre, moneda, total: 0, gastos: 0, por_mes: Array<number>(12).fill(0) };
        g.total -= f.data.importe;
        g.gastos += o.tipo === "gasto" ? 1 : 0;
        g.por_mes[Number(String(f.data.fecha).slice(5, 7)) - 1]! -= f.data.importe;
        grupos.set(k, g);
      }
      // de cualquier año: un monto que se separó no debe quedarse escondido
      const separados = (
        await tx.query(
          `select l.id, l.movement_id, l.seen_record, l.seen_movement, r.data as rd, m.data as md, c.key, a.name, a.module from money_links l
           join records r on r.id = l.record_id join collections c on c.id = r.collection_id join records m on m.id = l.movement_id join areas a on a.id = l.area_id
           where l.finance_id = $1 and l.kind = 'gasto' and not r.archived and not m.archived order by l.id desc limit 5000`,
          [e.area],
        )
      ).rows.flatMap((l) => {
        const def = dineroDe(l.module, l.key);
        const g = def && leerGasto(def, l.rd);
        const m = leerMovimiento(l.md);
        if (!g || !m || !seSepararon(g, m, { area: Number(l.seen_record), movimiento: Number(l.seen_movement) })) return [];
        const decir = (x: typeof m) => ({ concepto: x.concepto, monto: pesos(x.centavos), moneda: x.moneda, fecha: x.fecha });
        return [{ movimiento: l.movement_id as string, conexion: l.id as string, area_nombre: l.name as string, en_area: decir(g), en_finanzas: decir(m) }];
      });
      return { hoy, anio, separados: separados.slice(0, 50), cosas: [...grupos.values()].sort((a, b) => b.total - a.total).map((g) => ({ ...g, total: pesos(g.total), por_mes: g.por_mes.map(pesos) })) };
    },
  }),
];
