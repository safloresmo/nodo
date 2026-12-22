import { DIAS_CORREGIBLES, DomainError, type DiaCruzado, MAX_NOTA, MAX_SINTOMAS, coincidencia, cuentaDeDias, esAnimoBueno, repartoDeAnimo, sumaDias } from "@nodo/core";
import type { Tx } from "@nodo/db";
import { type ActionDef, camposDeDinero, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { serieDeMetrica } from "./calculos.ts";
import { area, delArea, fecha, id, motivo } from "./comun.ts";
import { type Datos, leer } from "./leer.ts";
import { hoyEn } from "./medicinas.ts";

// «Cómo te sientes»: ánimo, síntomas y una nota por día, solo de quien los escribe (migración 0067: la base los abre únicamente a su
// autor, también en un área compartida). Viven en sus propias tablas, no en «records»: ningún tablero, widget, enlace público,
// búsqueda ni libro de cambios los alcanza, y quitar es borrar. Nodo solo cuenta lo anotado: no diagnostica, no aconseja y no
// interpreta el texto. Una llave (un acceso de la propia persona) ve y anota como en Medicinas, pero nunca recibe el texto de la nota.

const nivel = z.number().int().min(1).max(5).describe("Cómo te sentiste: 1 muy bajo, 2 bajo, 3 regular, 4 bien, 5 muy bien.");
const fuerza = z.number().int().min(0).max(3).describe("0 nada, 1 leve, 2 medio, 3 fuerte.");
const nombreDeSintoma = z.string().trim().min(1).max(40);
const fechaOpcional = fecha.optional().describe("AAAA-MM-DD, de hoy a 30 días atrás. Sin ella, hoy.");

async function exigirSalud(tx: Tx, areaId: string): Promise<void> {
  const { rows } = await tx.query("select module from areas where id = $1", [areaId]);
  if (rows[0]?.module !== "salud") throw new DomainError("invalido", "esa área no es de Salud");
}

function diaPermitido(dia: string, hoy: string): void {
  if (dia > hoy) throw new DomainError("invalido", "ese día aún no llega");
  if (dia < sumaDias(hoy, -DIAS_CORREGIBLES)) throw new DomainError("invalido", `solo se corrigen los últimos ${DIAS_CORREGIBLES} días`);
}

/** Los síntomas vivos de la persona en el área, los que más anota primero. */
async function sintomasVivos(tx: Tx, areaId: string, hoy: string) {
  const { rows } = await tx.query(
    `select s.id, s.name, s.position, count(d.*) filter (where d.strength > 0)::int as veces
     from symptoms s left join symptom_days d on d.symptom_id = s.id and d.day > ($2::date - 90)
     where s.area_id = $1 and s.user_id = app.user_id() and not s.archived group by s.id order by veces desc, s.position, s.name, s.id`,
    [areaId, hoy],
  );
  return rows as { id: string; name: string; position: number; veces: number }[];
}

/** Lo que otras cosas anotadas dicen de un día: «null» si ese día no hay dato (nunca cuenta como «no»). */
function factoresDe(datos: Datos | null, desde: string, hoy: string, dias: number) {
  if (!datos) return [];
  const metricas = datos.metricas.map((m) => ({ fecha: m.d.fecha, pasos: m.d.pasos, sueno_min: m.d.sueno_min, pulso_reposo: m.d.pulso_reposo, hrv: m.d.hrv, parcial: m.d.parcial, confirmado: m.d.confirmado }));
  // el sueño de un día es el de la noche que acabó esa mañana: el dato que el reloj anota con esa fecha
  const sueno = new Map(serieDeMetrica(metricas, "sueno_min", hoy, dias).map((p) => [p.fecha, p.valor]));
  const pasos = new Map(serieDeMetrica(metricas, "pasos", hoy, dias).map((p) => [p.fecha, p.valor]));
  const lista: { clave: string; titulo: string; frase: string; dia: (f: string) => boolean | null }[] = [
    { clave: "sueno", titulo: "poco sueño", frase: "Dormiste menos de 6 horas", dia: (f) => (sueno.has(f) ? sueno.get(f)! < 360 : null) },
    { clave: "pasos", titulo: "caminar mucho", frase: "Caminaste 8 000 pasos o más", dia: (f) => (pasos.has(f) ? pasos.get(f)! >= 8000 : null) },
  ];
  for (const h of datos.habitosDefinidos) {
    const marcas = new Map(datos.habitos.filter((x) => typeof x.d[h.clave] === "boolean").map((x) => [x.d.dia, x.d[h.clave] as boolean]));
    lista.push({ clave: `habito:${h.clave}`, titulo: `«${h.etiqueta}»`, frase: `Marcaste «${h.etiqueta}»`, dia: (f) => marcas.get(f) ?? null });
  }
  return lista;
}

interface Lectura {
  hoy: string;
  sintomas: { id: string; nombre: string; archivado: boolean }[];
  animo: Map<string, { animo: number | null; nota: string | null }>;
  fuerzas: Map<string, Map<string, number>>;
}

async function leerDias(tx: Tx, areaId: string, desde: string, hoy: string, soloVivos = false): Promise<Lectura> {
  const [{ rows: ss }, { rows: ds }, { rows: fs }] = await Promise.all([
    tx.query("select id, name, archived from symptoms where area_id = $1 and user_id = app.user_id() order by position, name, id", [areaId]),
    tx.query("select to_char(day, 'YYYY-MM-DD') as day, mood, note from mood_days where area_id = $1 and user_id = app.user_id() and day between $2 and $3", [areaId, desde, hoy]),
    tx.query("select to_char(day, 'YYYY-MM-DD') as day, symptom_id, strength from symptom_days where area_id = $1 and user_id = app.user_id() and day between $2 and $3", [areaId, desde, hoy]),
  ]);
  const fuerzas = new Map<string, Map<string, number>>();
  for (const f of fs) (fuerzas.get(f.symptom_id) ?? fuerzas.set(f.symptom_id, new Map()).get(f.symptom_id)!).set(f.day, f.strength);
  return {
    hoy,
    sintomas: (ss as { id: string; name: string; archived: boolean }[]).filter((s) => !soloVivos || !s.archived).map((s) => ({ id: s.id, nombre: s.name, archivado: s.archived })),
    animo: new Map(ds.map((d) => [d.day as string, { animo: d.mood as number | null, nota: d.note as string | null }])),
    fuerzas,
  };
}

/** Las coincidencias de ánimo y síntomas con lo demás que se anota, como cuentas de días. */
function coincidencias(l: Lectura, factores: ReturnType<typeof factoresDe>, desde: string, hoy: string) {
  const fechas: string[] = [];
  for (let f = desde; f <= hoy; f = sumaDias(f, 1)) fechas.push(f);
  const resultados: { titulo: string; que: string; dia: (f: string) => boolean | null }[] = [
    { titulo: "Sentirte bien", que: "con ánimo bien o muy bien", dia: (f) => (l.animo.get(f)?.animo == null ? null : esAnimoBueno(l.animo.get(f)!.animo)) },
    ...l.sintomas.map((s) => ({ titulo: s.nombre, que: `con ${s.nombre.toLowerCase()}`, dia: (f: string) => (l.fuerzas.get(s.id)?.has(f) ? l.fuerzas.get(s.id)!.get(f)! > 0 : null) })),
  ];
  const hay: { titulo: string; factor: string; con_frase: string; con: string; con_si: number; con_de: number; sin_frase: string; sin: string; sin_si: number; sin_de: number; que: string; anotados: number; diferencia: number }[] = [];
  let pendiente: { titulo: string; anotados: number } | null = null;
  for (const r of resultados) {
    for (const fa of factores) {
      const c = coincidencia(fechas.map((f): DiaCruzado => ({ fecha: f, resultado: r.dia(f), factor: fa.dia(f) })));
      if (c.estado === "alcanza") hay.push({ titulo: `${r.titulo} y ${fa.titulo}`, factor: fa.clave, con_frase: fa.frase, con: cuentaDeDias(c.con.si, c.con.de), con_si: c.con.si, con_de: c.con.de, sin_frase: "Los demás días", sin: cuentaDeDias(c.sin.si, c.sin.de), sin_si: c.sin.si, sin_de: c.sin.de, que: r.que, anotados: c.anotados, diferencia: Math.abs(c.con.si / c.con.de - c.sin.si / c.sin.de) });
      else if (c.estado === "no_alcanza" && c.anotados > 0 && (!pendiente || c.anotados > pendiente.anotados)) pendiente = { titulo: `${r.titulo} y ${fa.titulo}`, anotados: c.anotados };
    }
  }
  hay.sort((a, b) => b.diferencia - a.diferencia || (a.titulo < b.titulo ? -1 : 1));
  const lista = hay.slice(0, 6).map(({ diferencia: _, ...resto }) => resto);
  return { lista, aun_no_alcanza: lista.length === 0 && pendiente ? pendiente : null };
}

const salidaDia = z.object({ fecha: z.string(), animo: z.number().int().nullable(), nota: z.string().nullable().optional().describe("Solo para ti en la web; nunca llega con una llave."), sintomas: z.array(z.object({ sintoma: id, fuerza: z.number().int() })) });

export interface OpcionesDeCita {
  animo: boolean;
  coincidencias: boolean;
  notas: boolean;
}

/** Lo que entra a «Resumen para tu cita» (cada parte solo si la persona la pidió): ánimo, síntomas y coincidencias, sin juicios. */
export async function animoParaCita(tx: Tx, areaId: string, hoy: string, dias: number, op: OpcionesDeCita, conLlave: boolean) {
  const desde = sumaDias(hoy, -(dias - 1));
  const l = await leerDias(tx, areaId, desde, hoy);
  const out: Record<string, unknown> = {};
  if (op.animo) {
    const niveles = [...l.animo.values()].map((d) => d.animo).filter((n): n is number => n !== null);
    const ultima = (s: { id: string }) => [...(l.fuerzas.get(s.id) ?? new Map<string, number>())].filter(([, v]) => v > 0).map(([f]) => f).sort().at(-1) ?? null;
    out.animo = { dias_anotados: niveles.length, reparto: repartoDeAnimo(niveles) };
    out.sintomas = l.sintomas
      .map((s) => {
        const v = [...(l.fuerzas.get(s.id)?.values() ?? [])];
        return { nombre: s.nombre, dias: v.filter((x) => x > 0).length, leves: v.filter((x) => x === 1).length, medios: v.filter((x) => x === 2).length, fuertes: v.filter((x) => x === 3).length, ultima_vez: ultima(s) };
      })
      .filter((s) => s.dias > 0)
      .sort((a, b) => b.dias - a.dias || (a.nombre < b.nombre ? -1 : 1));
    // la nota solo sale si la persona la pidió, y nunca con una llave
    if (op.notas && !conLlave) out.notas = [...l.animo].filter(([, d]) => d.nota).sort(([a], [b]) => (a < b ? -1 : 1)).map(([f, d]) => ({ fecha: f, nota: d.nota }));
  }
  if (op.coincidencias) {
    const datos = await leer(tx, areaId, hoy, ["metricas", "habitos"], dias).catch((e: unknown) => {
      if (e instanceof DomainError && e.code === "invalido") return null;
      throw e;
    });
    out.coincidencias = coincidencias(l, factoresDe(datos, desde, hoy, dias), desde, hoy).lista;
  }
  return out;
}

export const accionesDeAnimo: ActionDef[] = [
  defineAction({
    id: "salud.ver_animo",
    descripcion: "Cómo se ha sentido la persona: su día de hoy, los síntomas que eligió, sus últimos días (30 por omisión), cuántos días hubo de cada nivel y las coincidencias con lo demás que anota (sueño, pasos, hábitos) dichas como cuentas de días, nunca como causa. Es solo de la persona: nadie más del área lo ve. Sin al menos 10 días anotados de las dos cosas, dice que aún no alcanza. No diagnostica ni aconseja; el texto de la nota no se entrega con una llave.",
    permiso: "leer",
    entrada: z.strictObject({ area, hoy: fecha.optional().describe("Ver como si hoy fuera esta fecha."), dias: z.union([z.literal(30), z.literal(90), z.literal(180)]).default(30) }),
    salida: z.object({
      hoy: z.string(),
      sintomas: z.array(z.object({ id, nombre: z.string(), veces: z.number().int().describe("Días con el síntoma en los últimos 90.") })),
      de_hoy: salidaDia,
      dias: z.array(salidaDia).describe("Solo los días con algo anotado, del más nuevo al más viejo."),
      anotados: z.number().int(),
      bien_o_muy_bien: z.number().int(),
      reparto: z.array(z.object({ nivel: z.number().int(), nombre: z.string(), dias: z.number().int() })),
      por_sintoma: z.array(z.object({ sintoma: id, nombre: z.string(), archivado: z.boolean(), leves: z.number().int(), medios: z.number().int(), fuertes: z.number().int(), dias: z.number().int(), ultima_vez: z.string().nullable() })),
      coincidencias: z.array(z.object({ titulo: z.string(), factor: z.string(), con_frase: z.string(), con: z.string(), con_si: z.number().int(), con_de: z.number().int(), sin_frase: z.string(), sin: z.string(), sin_si: z.number().int(), sin_de: z.number().int(), que: z.string(), anotados: z.number().int() })),
      aun_no_alcanza: z.object({ titulo: z.string(), anotados: z.number().int() }).nullable(),
      recordatorio: z.boolean(),
    }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar({ tx, ahora, keyId }, e) {
      await exigirSalud(tx, e.area);
      const hoy = e.hoy ?? (await hoyEn(tx, ahora ?? new Date())).hoy;
      const desde = sumaDias(hoy, -(e.dias - 1));
      const l = await leerDias(tx, e.area, desde, hoy);
      const vivos = await sintomasVivos(tx, e.area, hoy);
      const diaDe = (f: string) => ({ fecha: f, animo: l.animo.get(f)?.animo ?? null, ...(keyId ? {} : { nota: l.animo.get(f)?.nota ?? null }), sintomas: l.sintomas.filter((s) => l.fuerzas.get(s.id)?.has(f)).map((s) => ({ sintoma: s.id, fuerza: l.fuerzas.get(s.id)!.get(f)! })) });
      const fechas = new Set<string>([...l.animo.keys(), ...[...l.fuerzas.values()].flatMap((m) => [...m.keys()])]);
      const dias = [...fechas].sort().reverse().map(diaDe);
      const niveles = [...l.animo.values()].map((d) => d.animo).filter((n): n is number => n !== null);
      const datos = await leer(tx, e.area, hoy, ["metricas", "habitos"], e.dias).catch((x: unknown) => {
        if (x instanceof DomainError && x.code === "invalido") return null;
        throw x;
      });
      const c = coincidencias(l, factoresDe(datos, desde, hoy, e.dias), desde, hoy);
      const { rows: aj } = await tx.query("select reminder from mood_settings where area_id = $1 and user_id = app.user_id()", [e.area]);
      return {
        hoy,
        sintomas: vivos.map((s) => ({ id: s.id, nombre: s.name, veces: s.veces })),
        de_hoy: diaDe(hoy),
        dias,
        anotados: niveles.length,
        bien_o_muy_bien: niveles.filter(esAnimoBueno).length,
        reparto: repartoDeAnimo(niveles),
        por_sintoma: l.sintomas
          .map((s) => {
            const v = [...(l.fuerzas.get(s.id) ?? new Map<string, number>())];
            return { sintoma: s.id, nombre: s.nombre, archivado: s.archivado, leves: v.filter(([, x]) => x === 1).length, medios: v.filter(([, x]) => x === 2).length, fuertes: v.filter(([, x]) => x === 3).length, dias: v.filter(([, x]) => x > 0).length, ultima_vez: v.filter(([, x]) => x > 0).map(([f]) => f).sort().at(-1) ?? null };
          })
          .filter((s) => s.dias > 0)
          .sort((a, b) => b.dias - a.dias || (a.nombre < b.nombre ? -1 : 1)),
        coincidencias: c.lista,
        aun_no_alcanza: c.aun_no_alcanza,
        recordatorio: aj[0]?.reminder === true,
      };
    },
  }),

  defineAction({
    id: "salud.anotar_animo",
    descripcion: `Anota cómo se sintió la persona un día (de hoy a ${DIAS_CORREGIBLES} días atrás) y, si quiere, una nota. Repetir el mismo día lo corrige. «animo» o «nota» en null los quita; si no queda ninguno de los dos, el día de ánimo se borra de verdad. Es solo de la persona. El texto de la nota es suyo: ni Nodo nadie debe interpretarlo.`,
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, fecha: fechaOpcional, animo: nivel.nullable().optional(), nota: z.string().trim().max(MAX_NOTA).nullable().optional(), motivo, ...camposDeDinero }),
    salida: z.object({ fecha: z.string(), animo: z.number().int().nullable(), con_nota: z.boolean(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, animo: 4, motivo: "ejemplo" }),
    async ejecutar({ tx, userId, ahora }, e) {
      await exigirSalud(tx, e.area);
      const dia = e.fecha ?? (await hoyEn(tx, ahora ?? new Date())).hoy;
      diaPermitido(dia, (await hoyEn(tx, ahora ?? new Date())).hoy);
      const { rows } = await tx.query("select mood, note from mood_days where user_id = $1 and area_id = $2 and day = $3 for update", [userId, e.area, dia]);
      const animo = e.animo === undefined ? (rows[0]?.mood ?? null) : e.animo;
      const nota = e.nota === undefined ? (rows[0]?.note ?? null) : e.nota || null;
      if (animo === null && nota === null) {
        await tx.query("delete from mood_days where user_id = $1 and area_id = $2 and day = $3", [userId, e.area, dia]);
        return { fecha: dia, animo: null, con_nota: false };
      }
      await tx.query(
        `insert into mood_days (user_id, area_id, day, mood, note) values ($1, $2, $3, $4, $5)
         on conflict (user_id, area_id, day) do update set mood = excluded.mood, note = excluded.note, version = mood_days.version + 1, updated_at = now()`,
        [userId, e.area, dia, animo, nota],
      );
      return { fecha: dia, animo, con_nota: nota !== null };
    },
  }),

  defineAction({
    id: "salud.anotar_sintomas",
    descripcion: `Anota la fuerza (0 nada, 1 leve, 2 medio, 3 fuerte) de uno o más síntomas de la persona en un día (de hoy a ${DIAS_CORREGIBLES} días atrás). Repetir un síntoma el mismo día lo corrige. Un síntoma que no se menciona queda sin anotar ese día, que no es lo mismo que «nada». Es solo de la persona.`,
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, fecha: fechaOpcional, sintomas: z.array(z.strictObject({ sintoma: id, fuerza })).min(1).max(MAX_SINTOMAS), motivo, ...camposDeDinero }),
    salida: z.object({ fecha: z.string(), anotados: z.number().int(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, sintomas: [{ sintoma: e.registro, fuerza: 1 }], motivo: "ejemplo" }),
    async ejecutar({ tx, userId, ahora }, e) {
      await exigirSalud(tx, e.area);
      const { hoy } = await hoyEn(tx, ahora ?? new Date());
      const dia = e.fecha ?? hoy;
      diaPermitido(dia, hoy);
      const ids = [...new Set(e.sintomas.map((s) => s.sintoma))];
      const { rows } = await tx.query("select id from symptoms where area_id = $1 and user_id = $2 and not archived and id = any($3::uuid[])", [e.area, userId, ids]);
      if (rows.length !== ids.length) throw new DomainError("no_existe", "uno de esos síntomas no existe o ya lo quitaste");
      for (const s of e.sintomas) {
        await tx.query(
          `insert into symptom_days (user_id, area_id, symptom_id, day, strength) values ($1, $2, $3, $4, $5)
           on conflict (symptom_id, day) do update set strength = excluded.strength, updated_at = now()`,
          [userId, e.area, s.sintoma, dia, s.fuerza],
        );
      }
      return { fecha: dia, anotados: ids.length };
    },
  }),

  defineAction({
    id: "salud.elegir_sintoma",
    descripcion: `Añade un síntoma que la persona quiere seguir (hasta ${MAX_SINTOMAS} a la vez), con el nombre que ella diga. Si ya tuvo uno con ese nombre y lo quitó, vuelve con su historia.`,
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, nombre: nombreDeSintoma, motivo, ...camposDeDinero }),
    salida: z.object({ sintoma: id, nombre: z.string(), recuperado: z.boolean(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, nombre: "Dolor de cabeza", motivo: "ejemplo" }),
    async ejecutar({ tx, userId }, e) {
      await exigirSalud(tx, e.area);
      const { rows: vivo } = await tx.query("select id, name from symptoms where area_id = $1 and user_id = $2 and lower(name) = lower($3) and not archived", [e.area, userId, e.nombre]);
      if (vivo[0]) return { sintoma: vivo[0].id, nombre: vivo[0].name, recuperado: false };
      const { rows: viejo } = await tx.query("select id, name from symptoms where area_id = $1 and user_id = $2 and lower(name) = lower($3) order by created_at desc limit 1", [e.area, userId, e.nombre]);
      if (viejo[0]) {
        await tx.query("update symptoms set archived = false where id = $1", [viejo[0].id]);
        return { sintoma: viejo[0].id, nombre: viejo[0].name, recuperado: true };
      }
      const { rows } = await tx.query("insert into symptoms (user_id, area_id, name, position) values ($1, $2, $3, (select coalesce(max(position) + 1, 0) from symptoms where user_id = $1 and area_id = $2)) returning id", [userId, e.area, e.nombre]);
      return { sintoma: rows[0].id, nombre: e.nombre, recuperado: false };
    },
  }),

  defineAction({
    id: "salud.quitar_sintoma",
    descripcion: "Deja de seguir un síntoma: ya no sale para anotar, pero lo anotado antes se conserva y se sigue viendo en los meses y en el resumen. Con «elegir_sintoma» y el mismo nombre vuelve.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, sintoma: id, motivo, ...camposDeDinero }),
    salida: z.object({ sintoma: id, prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, sintoma: e.registro, motivo: "ejemplo" }),
    async ejecutar({ tx, userId }, e) {
      const { rowCount } = await tx.query("update symptoms set archived = true where id = $1 and area_id = $2 and user_id = $3 and not archived", [e.sintoma, e.area, userId]);
      if (!rowCount) throw new DomainError("no_existe", "ese síntoma no existe o ya lo quitaste");
      return { sintoma: e.sintoma };
    },
  }),

  defineAction({
    id: "salud.quitar_dia_de_animo",
    descripcion: "Borra de verdad lo que la persona anotó un día: el ánimo y la nota, los síntomas o todo (sin «partes»). No queda copia en el libro de cambios ni en ningún otro lado.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, fecha, partes: z.array(z.enum(["animo", "sintomas"])).min(1).optional().describe("Qué borrar: «animo» (ánimo y nota) o «sintomas». Sin ellas, las dos."), motivo, ...camposDeDinero }),
    salida: z.object({ fecha: z.string(), borrado: z.boolean(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, fecha: "2026-12-10", motivo: "ejemplo" }),
    async ejecutar({ tx, userId }, e) {
      const partes = e.partes ?? ["animo", "sintomas"];
      let n = 0;
      if (partes.includes("animo")) n += (await tx.query("delete from mood_days where user_id = $1 and area_id = $2 and day = $3", [userId, e.area, e.fecha])).rowCount ?? 0;
      if (partes.includes("sintomas")) n += (await tx.query("delete from symptom_days where user_id = $1 and area_id = $2 and day = $3", [userId, e.area, e.fecha])).rowCount ?? 0;
      return { fecha: e.fecha, borrado: n > 0 };
    },
  }),

  defineAction({
    id: "salud.borrar_animo_y_sintomas",
    descripcion: "Borra de verdad todo lo que la persona anotó de ánimo, síntomas y notas en esta área: días, síntomas elegidos y recordatorio. No se puede deshacer.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, motivo, ...camposDeDinero }),
    salida: z.object({ dias: z.number().int(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, motivo: "ejemplo" }),
    async ejecutar({ tx, userId }, e) {
      const { rowCount } = await tx.query("delete from mood_days where user_id = $1 and area_id = $2", [userId, e.area]);
      await tx.query("delete from symptoms where user_id = $1 and area_id = $2", [userId, e.area]);
      await tx.query("delete from mood_settings where user_id = $1 and area_id = $2", [userId, e.area]);
      return { dias: rowCount ?? 0 };
    },
  }),

  defineAction({
    id: "salud.recordar_animo",
    descripcion: "Enciende o apaga el recordatorio opcional para anotar el día. Empieza apagado. El aviso dice solo «Tu nota del día», sin nada de lo anotado.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, activo: z.boolean(), motivo, ...camposDeDinero }),
    salida: z.object({ activo: z.boolean(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, activo: true, motivo: "ejemplo" }),
    async ejecutar({ tx, userId }, e) {
      await exigirSalud(tx, e.area);
      await tx.query("insert into mood_settings (user_id, area_id, reminder) values ($1, $2, $3) on conflict (user_id, area_id) do update set reminder = excluded.reminder", [userId, e.area, e.activo]);
      return { activo: e.activo };
    },
  }),
];

