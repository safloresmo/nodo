import { DomainError, centsToPesos, leerFondo } from "@nodo/core";
import type { Tx } from "@nodo/db";
import { type ActionDef, camposDeDinero, defineAction } from "@nodo/plugin-sdk";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { alta, area, bloquear, cambia, centavos, delArea, empleoRef, fecha, id, instante, motivo, pesos } from "./comun.ts";
import { configuraciones, describirConfig, entradaDeFondo, estadoDe, fondoDe } from "./fondo.ts";
import { type Datos, type Reg, ahoraDe, empleoDe, registroDe } from "./leer.ts";

// Las acciones del fondo de ahorro de nómina: su configuración con vigencia (nada fijo en el código), su lectura, el enlace con la
// cuenta de Finanzas que lo representa y la entrega. Trabajo no escribe en Finanzas: lee lo que necesita con el permiso de quien
// actúa y, para el dinero que sí entra al cobrar el fondo, devuelve la receta del ingreso. Lo que el recibo dice manda.

const AVISO = "Lo de la empresa va estimado mientras tus recibos no lo traigan; no es asesoría fiscal.";
const monto = z.union([z.string(), z.number()]).describe("En pesos: 120.50 o «$1,234.56».");
const soloDefinidos = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

const requerirFondo = (datos: Datos) => {
  if (!datos.partes.nomina) throw new DomainError("invalido", "esa área no tiene la parte de nómina: quien la administra la activa con «activar_parte» (parte «nomina»)");
  if (!datos.colecciones.fondos_de_ahorro || !datos.colecciones.entregas_de_fondo) throw new DomainError("invalido", "esta área de Trabajo es anterior al fondo de ahorro: quien la administra puede ponerla al día con «actualizar_trabajo»", { actualizar: true });
};

/** Los centavos de un resultado de lectura pasan a pesos. */
const DINERO = new Set(["trabajador", "empresa_real", "empresa_estimada", "empresa", "total", "monto", "saldo", "diferencia", "tope_anual", "saldo_a_la_fecha", "pendiente_despues"]);
function enPesos(valor: unknown, clave = ""): unknown {
  if (Array.isArray(valor)) return valor.map((v) => enPesos(v, clave));
  if (valor && typeof valor === "object") return Object.fromEntries(Object.entries(valor).map(([k, v]) => [k, enPesos(v, k)]));
  return DINERO.has(clave) && typeof valor === "number" ? centsToPesos(valor) : valor;
}

interface Cuenta {
  id: string;
  nombre: string;
  clase: string;
  moneda: string;
}
/** Las cuentas vivas de un área de Finanzas que quien actúa puede ver. */
async function cuentasDeFinanzas(tx: Tx, finanzas: string): Promise<Reg<Cuenta>[]> {
  const { rows } = await tx.query("select r.id, r.version, r.data from records r join collections c on c.id = r.collection_id where r.area_id = $1 and c.key = 'cuentas' and c.owner_module = 'finanzas' and not r.archived order by r.id", [finanzas]);
  return rows.map((r) => ({ id: r.id, version: r.version, d: { id: r.id, nombre: String(r.data.nombre ?? ""), clase: String(r.data.clase ?? ""), moneda: String(r.data.moneda ?? "MXN") } }));
}

const diaAntes = (f: string): string => new Date(Date.parse(`${f}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
/** La cuenta del fondo de un empleo, si quien actúa puede verla. */
async function cuentaLigada(tx: Tx, cuenta: string): Promise<Cuenta | null> {
  const { rows } = await tx.query("select r.id, r.data from records r join collections c on c.id = r.collection_id where r.id = $1 and c.key = 'cuentas' and c.owner_module = 'finanzas' and not r.archived", [cuenta]);
  const r = rows[0];
  return r ? { id: r.id, nombre: String(r.data.nombre ?? ""), clase: String(r.data.clase ?? ""), moneda: String(r.data.moneda ?? "MXN") } : null;
}

/** Un movimiento de Finanzas por su id o por la huella que dejó la receta de la entrega. */
async function movimientoDe(tx: Tx, finanzas: string, por: { id?: string; huella?: string }) {
  const { rows } = await tx.query(
    por.id
      ? "select r.id, r.data from records r join collections c on c.id = r.collection_id where r.id = $1 and r.area_id = $2 and c.key = 'movimientos' and c.owner_module = 'finanzas' and not r.archived"
      : "select r.id, r.data from records r join collections c on c.id = r.collection_id where r.fingerprint = $1 and r.area_id = $2 and c.key = 'movimientos' and c.owner_module = 'finanzas' and not r.archived",
    [por.id ?? por.huella, finanzas],
  );
  return rows[0] as { id: string; data: Record<string, unknown> } | undefined;
}

const descripcionDeConfig = (f: ReturnType<typeof describirConfig>) => ({ ...f, tope_anual: f.tope_anual === null ? null : pesos(f.tope_anual) });

export const accionesDeFondo: ActionDef[] = [
  defineAction({
    id: "trabajo.definir_fondo_de_ahorro",
    descripcion:
      "Define o cambia, como datos con vigencia, el fondo de ahorro de nómina de un empleo: el porcentaje que te descuentan («porcentaje_trabajador»), lo que pone la empresa («empresa_iguala»: true si iguala lo tuyo, o «porcentaje_empresa» si pone otro porcentaje de la misma base; sin ninguno de los dos, no pone nada), la «base» (texto libre, por ahora: sueldo), un «tope_anual» opcional de lo que se estima de la empresa y cuándo se entrega («entrega_mes» y «entrega_dia»). Nada va fijo en el código. Lo que mandes se suma a lo que ya regía: para cambiar solo el porcentaje a 13 desde el 1 de enero, manda «porcentaje_trabajador»: 13 y «desde»: «2027-01-01»; la configuración anterior se cierra el día anterior y los recibos viejos siguen calculándose con la suya. Con «desde» igual al de una configuración ya hecha, la corrige. Un «null» borra ese dato. «Preparado» es una configuración sin fecha de inicio (la primera rige «de siempre», 2000-01-01) y sin recibos con ahorro: no estima ni cuenta en ningún total. La retención EMPIEZA cuando mandas «desde» con el día del primer pago con descuento (puede ser futuro: entonces «por empezar»): eso cierra la configuración sin fecha y abre otra con lo mismo; ya firmó contrato y le retienen es esto. Sin «desde», una configuración preparada se corrige en su lugar y sigue preparada. «hasta» pausa o apaga (el último día de la retención, por ejemplo al cambiar de empleo); null la reabre. «porcentaje_empresa» 0 es «la empresa no pone nada»; sin él y sin «empresa_iguala», no se sabe. Lo que descuenta cada recibo lo dice el recibo: esto solo estima lo de la empresa cuando el recibo no lo trae y dice cuándo se entrega. «deshacer_carga» con su «lote» lo revierte.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      empleo: empleoRef,
      desde: fecha.optional().describe("Desde cuándo rige. La primera configuración de un empleo rige de siempre (así lo ya registrado también se calcula); las siguientes, por omisión, desde hoy."),
      porcentaje_trabajador: z.number().min(0).max(100).nullable().optional().describe("Lo que te descuentan, en por ciento de la base: 10 es el diez por ciento."),
      hasta: fecha.nullable().optional().describe("El último día de la retención: la pausa o la apaga (cambiaste de empleo). null la reabre. Solo sobre la configuración que rige."),
      empresa_iguala: z.boolean().optional().describe("true si la empresa pone lo mismo que tú."),
      porcentaje_empresa: z.number().min(0).max(100).nullable().optional().describe("Lo que pone la empresa en por ciento de la misma base que el tuyo, si no iguala."),
      base: z.string().trim().max(200).nullable().optional().describe("Sobre qué se calcula (texto libre por ahora): «sueldo»."),
      tope_anual: monto.nullable().optional().describe("Lo más que se estima de la empresa en un año, en pesos."),
      entrega_mes: z.number().int().min(1).max(12).nullable().optional().describe("El mes en que se entrega el fondo: 12 es diciembre."),
      entrega_dia: z.number().int().min(1).max(31).nullable().optional(),
      nota: z.string().trim().max(500).nullable().optional(),
      motivo,
      ...camposDeDinero,
    }),
    salida: z.object({
      fondo: id,
      version: z.number().int(),
      creada: z.boolean().describe("false si corrigió la configuración que ya empezaba ese día."),
      cerro: id.nullable().describe("La configuración anterior que se cerró."),
      configuracion: z.record(z.string(), z.unknown()),
      estado: z.string().describe("sin_configurar, preparado, por_empezar, en_marcha, pausado o entregado."),
      empieza: z.string().nullable().describe("El día en que empieza (o empezó) la retención, si hay fecha."),
      avisos: z.array(z.string()),
      lote: id,
      prueba: z.literal(true).optional(),
    }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, porcentaje_trabajador: 10, empresa_iguala: true, entrega_mes: 12, entrega_dia: 15, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const { datos, hoy } = await ahoraDe(ctx.tx, e.area);
      requerirFondo(datos);
      const emp = empleoDe(datos, e.empleo);
      await bloquear(ctx.tx, emp.id);
      if (e.empresa_iguala === true && e.porcentaje_empresa !== undefined && e.porcentaje_empresa !== null) throw new DomainError("invalido", "la empresa o iguala lo tuyo o pone un porcentaje: manda una de las dos cosas");
      const dicho = soloDefinidos({ hasta: e.hasta, porcentaje_trabajador: e.porcentaje_trabajador, empresa_iguala: e.empresa_iguala, porcentaje_empresa: e.porcentaje_empresa, base: e.base, tope_anual: e.tope_anual === undefined || e.tope_anual === null ? e.tope_anual : centavos(e.tope_anual, "tope_anual", true), entrega_mes: e.entrega_mes, entrega_dia: e.entrega_dia, nota: e.nota });
      if (!Object.keys(dicho).length && e.desde === undefined) throw new DomainError("invalido", "no mandaste nada que definir: el porcentaje, lo que pone la empresa, el tope o cuándo se entrega");
      const propias = configuraciones(datos, emp.id);
      const antes = estadoDe(datos, emp.id, hoy);
      // una configuración preparada se corrige en su lugar: sin «desde» no se abre otra a partir de hoy (eso sería empezar la retención sin decirlo)
      const sinFecha = antes.estado === "preparado" && e.hasta === undefined ? propias.at(-1) : undefined;
      // la que aún no empieza se corrige en su lugar, también su fecha: abrir otra dejaría la primera fecha en pie
      const porEmpezar = antes.estado === "por_empezar" && e.hasta === undefined ? propias.find((f) => f.d.desde > hoy) : undefined;
      const otras = propias.filter((f) => f !== porEmpezar);
      const rige = [...propias].filter((f) => f.d.desde <= hoy && (f.d.hasta === null || f.d.hasta >= hoy)).at(-1) ?? [...propias].filter((f) => f.d.desde <= hoy).at(-1);
      const desde = e.desde ?? (e.hasta !== undefined && rige ? rige.d.desde : ((sinFecha ?? porEmpezar)?.d.desde ?? (propias.length ? hoy : "2000-01-01")));
      const lote = randomUUID();
      const misma = porEmpezar ?? propias.find((f) => f.d.desde === desde);
      const posterior = otras.find((f) => f.d.desde > desde);
      if (posterior) throw new DomainError("invalido", `ya hay una configuración que empieza el ${posterior.d.desde}: corrígela mandando «desde»: ${posterior.d.desde}, o fija la nueva desde después`);
      const abierta = porEmpezar ? undefined : propias.find((f) => f.d.desde < desde && (f.d.hasta === null || f.d.hasta >= desde));
      if (abierta && abierta.d.hasta !== null) throw new DomainError("invalido", `la configuración del ${abierta.d.desde} al ${abierta.d.hasta} cubre el ${desde}: elige una fecha después de ella`);
      // lo que no se manda sigue como regía: así cambiar un porcentaje no obliga a repetir lo demás
      const previa = misma ?? [...propias].filter((f) => f.d.desde < desde).at(-1);
      const heredado = previa ? { porcentaje_trabajador: previa.d.porcentaje_trabajador, empresa_iguala: previa.d.empresa_iguala, porcentaje_empresa: previa.d.porcentaje_empresa, base: previa.d.base, tope_anual: previa.d.tope_anual, entrega_mes: previa.d.entrega_mes, entrega_dia: previa.d.entrega_dia } : { porcentaje_trabajador: null, empresa_iguala: false, porcentaje_empresa: null, base: null, tope_anual: null, entrega_mes: null, entrega_dia: null };
      const campos: Record<string, unknown> = { ...heredado, ...dicho };
      if (e.empresa_iguala === true) campos.porcentaje_empresa = null;
      if (e.porcentaje_empresa !== undefined && e.porcentaje_empresa !== null) campos.empresa_iguala = false;
      if (campos.entrega_mes === null) campos.entrega_dia = null;
      if (e.hasta !== undefined && !misma) throw new DomainError("invalido", "no hay una configuración que rija para pausar: define el fondo primero");
      if (e.hasta !== undefined && e.hasta !== null && misma && e.hasta < misma.d.desde) throw new DomainError("invalido", `«hasta» no puede ser antes de que empiece la retención (${misma.d.desde})`);
      const base = { empleo: emp.id, desde, hasta: e.hasta !== undefined ? e.hasta : misma ? misma.d.hasta : null, moneda: emp.d.moneda, ...campos, nota: e.nota === undefined ? (misma?.d.nota ?? null) : e.nota };
      const avisos: string[] = [];
      if (campos.empresa_iguala === false && campos.porcentaje_empresa !== null && campos.porcentaje_trabajador === null) avisos.push("la empresa pone un porcentaje pero el tuyo no está definido: sin él no se puede estimar lo de la empresa.");
      if (campos.entrega_mes === null) avisos.push("sin el mes de entrega no se puede decir cuándo te dan el fondo.");
      const dir = (x: Awaited<ReturnType<typeof ahoraDe>>, estadoNuevo = estadoDe(x.datos, emp.id, x.hoy)) => {
        if (estadoNuevo.estado === "preparado") avisos.push("el fondo quedó PREPARADO: sin fecha de inicio no estima, no propone descuentos en los recibos y no cuenta en ningún total. Cuando la persona diga que ya le retienen, manda «desde» con el día del primer pago con descuento.");
        if (estadoNuevo.estado === "por_empezar") avisos.push(`la retención empieza el ${estadoNuevo.empieza}: desde ese día se propone el descuento en los recibos.`);
        return estadoNuevo;
      };

      let cerro: string | null = null;
      if (misma) {
        // al mover la fecha, la configuración anterior termina el día antes; primero la que se acorta, para que nunca se encimen
        const anterior = porEmpezar && desde !== porEmpezar.d.desde ? otras.filter((f) => f.d.desde < desde).at(-1) : undefined;
        const ajustar = async () => void (anterior && (await cambia(ctx.tx, datos, "fondos_de_ahorro", anterior, { hasta: diaAntes(desde) }, e.motivo, lote)));
        const seAdelanta = desde < misma.d.desde;
        if (seAdelanta) await ajustar();
        const hecho = await cambia(ctx.tx, datos, "fondos_de_ahorro", misma, base, e.motivo, lote);
        if (!seAdelanta) await ajustar();
        const nuevo = dir(await ahoraDe(ctx.tx, e.area));
        return { fondo: misma.id, version: hecho.record.version, creada: false, cerro, configuracion: descripcionDeConfig(describirConfig({ id: misma.id, version: hecho.record.version, d: { ...misma.d, ...base } as never })), estado: nuevo.estado, empieza: nuevo.empieza, avisos, lote };
      }
      if (abierta) {
        await cambia(ctx.tx, datos, "fondos_de_ahorro", abierta, { hasta: diaAntes(desde) }, e.motivo, lote);
        cerro = abierta.id;
      }
      const hecho = await alta(ctx.tx, datos, "fondos_de_ahorro", base, e.motivo, { lote });
      const nuevo = dir(await ahoraDe(ctx.tx, e.area));
      return { fondo: hecho.recordId, version: hecho.record.version, creada: true, cerro, configuracion: descripcionDeConfig(describirConfig({ id: hecho.recordId, version: hecho.record.version, d: base as never })), estado: nuevo.estado, empieza: nuevo.empieza, avisos, lote };
    },
  }),

  defineAction({
    id: "trabajo.fondo_de_ahorro",
    descripcion:
      "Lo que llevas en tu fondo de ahorro de nómina, por empleo y por año: lo que aportaste según tus RECIBOS (los descuentos del grupo «ahorro»; el recibo manda, no el porcentaje), lo que la empresa lleva puesto (del recibo si aparece como un concepto de ahorro; si no, ESTIMADO con la configuración que regía ese día y marcado como estimado), lo ya entregado, la próxima entrega esperada, la configuración vigente y su historial y si está ligado a una cuenta de Finanzas (donde cuenta en tu patrimonio sin ser dinero disponible). Sin recibos con ahorro dice cómo empezar, no ceros. «estado» dice si está sin configurar, PREPARADO (configuración sin fecha de inicio y sin recibos con ahorro: no cuenta en nada), por empezar (empieza en «empieza»), en marcha, pausado o entregado; «pregunta_si_empezo» es true cuando hay recibos con ahorro y nadie dijo que el fondo ya empezó. Si la persona cuenta que ya firmó contrato o que ya le retienen: confirma porcentaje, día del primer pago con descuento y si la empresa pone algo, y actívalo con «definir_fondo_de_ahorro» y «desde». No es asesoría fiscal.",
    permiso: "leer",
    entrada: z.strictObject({ area, empleo: empleoRef, anio: z.number().int().min(2000).max(2100).optional().describe("El año de la fecha de pago de las aportaciones que se listan; por omisión, el de hoy."), ahora: instante.optional().describe("Ver las cuentas como si ahora fuera este instante (UTC).") }),
    salida: z.record(z.string(), z.unknown()),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar(ctx, e) {
      const { datos, hoy } = await ahoraDe(ctx.tx, e.area, e.ahora);
      if (!datos.partes.nomina) requerirFondo(datos);
      const emps = e.empleo ? [empleoDe(datos, e.empleo)] : datos.empleos;
      const anio = e.anio ?? Number(hoy.slice(0, 4));
      const empleos = [];
      for (const emp of emps) {
        const l = fondoDe(datos, emp.id, hoy);
        const configs = configuraciones(datos, emp.id);
        const vigente = configs.find((f) => f.d.desde <= hoy && (f.d.hasta === null || f.d.hasta >= hoy)) ?? null;
        const sinFondo = configs.length === 0 && l.aportes.length === 0 && l.entregas.length === 0;
        const punto = estadoDe(datos, emp.id, hoy, l);
        const sinCuentas = punto.estado === "preparado" || punto.estado === "por_empezar";
        if (e.empleo === undefined && sinFondo) continue;
        const cuenta = emp.d.fondo_cuenta ? await cuentaLigada(ctx.tx, emp.d.fondo_cuenta) : null;
        const avisos = [...l.avisos];
        if (sinFondo) avisos.push("este empleo aún no tiene fondo de ahorro: defínelo con «definir_fondo_de_ahorro» y registra tus recibos con el descuento del grupo «ahorro».");
        else if (configs.length === 0) avisos.push("hay recibos con ahorro pero ninguna configuración del fondo: lo de la empresa no se estima y no se sabe cuándo se entrega («definir_fondo_de_ahorro»).");
        if (punto.estado === "preparado") avisos.push("el fondo está PREPARADO, no activo: tiene su configuración pero sin fecha de inicio y sin recibos con ahorro, así que no se estima ni cuenta en ningún total. Si la persona cuenta que ya firmó contrato o que ya le retienen, confirma el porcentaje, el día del primer pago con descuento y si la empresa pone algo, y actívalo con «definir_fondo_de_ahorro» y «desde».");
        if (punto.estado === "por_empezar") avisos.push(`la retención empieza el ${punto.empieza}: hasta entonces no hay nada que sumar.`);
        if (punto.pregunta_si_empezo) avisos.push("hay recibos con ahorro y el fondo no tenía fecha de inicio: pregunta «¿ya empezó tu fondo de ahorro?» y, si sí, actívalo con «definir_fondo_de_ahorro» y «desde» el día de pago del primer recibo con ahorro.");
        if (!sinFondo && !sinCuentas && !emp.d.fondo_cuenta) avisos.push("el fondo no está ligado a una cuenta de Finanzas, así que no cuenta en tu patrimonio de allá: crea una cuenta de clase «inversion» y ligala con «ligar_fondo».");
        if (emp.d.fondo_cuenta && !cuenta) avisos.push("la cuenta de Finanzas ligada no se ve (¿se archivó, o tu llave no tiene acceso a Finanzas?).");
        const entregas = l.entregas.map((x) => ({ ...x, ...(datos.entregas.find((r) => r.d.empleo === emp.id && r.d.fecha === x.fecha) ? { entrega: datos.entregas.find((r) => r.d.empleo === emp.id && r.d.fecha === x.fecha)!.id, ingreso_finanzas: datos.entregas.find((r) => r.d.empleo === emp.id && r.d.fecha === x.fecha)!.d.ingreso_finanzas } : {}) }));
        empleos.push({
          empleo: emp.id,
          nombre: emp.d.nombre,
          moneda: emp.d.moneda,
          configuracion: { vigente: vigente ? descripcionDeConfig(describirConfig(vigente)) : null, historial: [...configs].reverse().map((f) => descripcionDeConfig(describirConfig(f))) },
          estado: punto.estado,
          empieza: punto.empieza,
          pregunta_si_empezo: punto.pregunta_si_empezo,
          saldo: sinFondo || sinCuentas ? null : { trabajador: l.pendiente.trabajador, empresa_real: l.pendiente.empresa_real, empresa_estimada: l.pendiente.empresa_estimada, empresa: l.pendiente.empresa_real + l.pendiente.empresa_estimada, total: l.pendiente.total, recibos: l.pendiente.recibos, desde: l.pendiente.desde, estimado: l.pendiente.empresa_estimada > 0 },
          anio,
          aportaciones: l.aportes.filter((a) => a.fecha.startsWith(`${anio}-`)).map((a) => ({ recibo: a.recibo, fecha: a.fecha, trabajador: a.trabajador, empresa: a.empresa, empresa_estimada: a.empresa_estimada })),
          por_anio: l.por_anio.map((p) => ({ ...p, empresa: p.empresa_real + p.empresa_estimada, total: p.trabajador + p.empresa_real + p.empresa_estimada })),
          entregas,
          proxima_entrega: l.proxima_entrega,
          finanzas: emp.d.fondo_cuenta ? { cuenta: emp.d.fondo_cuenta, nombre: cuenta?.nombre ?? null, visible: cuenta !== null, en_patrimonio: cuenta !== null } : null,
          avisos,
        });
      }
      return enPesos({ hoy, estimado: true, aviso: AVISO, empleos }) as Record<string, unknown>;
    },
  }),

  defineAction({
    id: "trabajo.ligar_fondo",
    descripcion:
      "Une el fondo de ahorro de un empleo con la cuenta de Finanzas que lo representa (de clase «inversion», en la misma moneda: créala antes, por ejemplo «Fondo de ahorro»), sin crear ni mover dinero. Desde entonces Finanzas lo cuenta en «Tienes» y en el patrimonio, pero NO como dinero disponible ni en «Libre después de deudas», y lo lee directo de tus recibos (sin copiar nada: si corriges un recibo, el fondo se corrige solo). Esa cuenta no debe llevar movimientos propios de dinero (si tiene un saldo inicial, se suma: sirve para lo de antes de tus recibos) ni valores anotados (Finanzas usaría el último valor en vez de seguir a los recibos). Una cuenta es el fondo de un solo empleo. Con «quitar»: true deshace el enlace sin tocar la cuenta. «deshacer_carga» con su «lote» lo revierte.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, empleo: empleoRef, finanzas: id.describe("El área de Finanzas donde está la cuenta."), cuenta: z.string().trim().min(1).max(200).optional().describe("La cuenta de Finanzas (su nombre o su id)."), quitar: z.literal(true).optional(), motivo, ...camposDeDinero }),
    salida: z.object({ empleo: id, cuenta: id.nullable(), nombre: z.string().nullable(), fondo_hoy: z.string().nullable(), avisos: z.array(z.string()), lote: id, prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, finanzas: e.area, cuenta: "Fondo de ahorro", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const { datos, hoy } = await ahoraDe(ctx.tx, e.area);
      requerirFondo(datos);
      const emp = empleoDe(datos, e.empleo);
      await bloquear(ctx.tx, emp.id);
      const lote = randomUUID();
      if (e.quitar) {
        if (!emp.d.fondo_cuenta) throw new DomainError("invalido", "ese empleo no tiene su fondo ligado a ninguna cuenta");
        await cambia(ctx.tx, datos, "empleos", emp, { fondo_cuenta: null }, e.motivo, lote);
        return { empleo: emp.id, cuenta: null, nombre: null, fondo_hoy: null, avisos: ["el enlace se quitó; la cuenta de Finanzas no se tocó y el fondo deja de contar en su patrimonio"], lote };
      }
      if (!e.cuenta) throw new DomainError("invalido", "manda «cuenta»: la cuenta de Finanzas que representa el fondo");
      const cuentas = await cuentasDeFinanzas(ctx.tx, e.finanzas);
      if (!cuentas.length) throw new DomainError("no_existe", "no veo cuentas en esa área de Finanzas (¿no es de Finanzas, o tu llave no tiene acceso?)");
      const cuenta = registroDe(cuentas, e.cuenta, (c) => c.nombre, "una cuenta");
      if (cuenta.d.clase !== "inversion") throw new DomainError("invalido", `«${cuenta.d.nombre}» es de clase «${cuenta.d.clase}»: el fondo va en una cuenta de clase «inversion» (cuenta en tu patrimonio sin ser dinero disponible). Crea una, por ejemplo «Fondo de ahorro»`);
      if (cuenta.d.moneda !== emp.d.moneda) throw new DomainError("invalido", `la cuenta es ${cuenta.d.moneda} y el empleo «${emp.d.nombre}» es ${emp.d.moneda}`);
      const otro = datos.empleos.find((x) => x.id !== emp.id && x.d.fondo_cuenta === cuenta.id);
      if (otro) throw new DomainError("invalido", `esa cuenta ya es el fondo de «${otro.d.nombre}»`);
      const avisos: string[] = [];
      const { rows } = await ctx.tx.query(
        "select (select coalesce(sum((r.data ->> 'importe')::bigint), 0) from records r join collections c on c.id = r.collection_id where c.key = 'movimientos' and c.owner_module = 'finanzas' and r.area_id = $1 and not r.archived and r.data ->> 'cuenta' = $2::text)::bigint as saldo, (select count(*) from records r join collections c on c.id = r.collection_id where c.key = 'valuaciones' and c.owner_module = 'finanzas' and r.area_id = $1 and not r.archived and r.data ->> 'cuenta' = $2::text)::int as valores",
        [e.finanzas, cuenta.id],
      );
      const saldo = Number(rows[0]?.saldo ?? 0);
      if (saldo !== 0) avisos.push(`la cuenta ya tiene ${centsToPesos(saldo)} de saldo en Finanzas: se suma a lo que dicen tus recibos (sirve para lo de antes de ellos; si no es eso, usa una cuenta sin movimientos).`);
      if (Number(rows[0]?.valores ?? 0) > 0) avisos.push("la cuenta tiene valores anotados: Finanzas usa el último valor anotado en vez de seguir a tus recibos. Quítalos si quieres que el fondo siga a los recibos.");
      await cambia(ctx.tx, datos, "empleos", emp, { fondo_cuenta: cuenta.id }, e.motivo, lote);
      return { empleo: emp.id, cuenta: cuenta.id, nombre: cuenta.d.nombre, fondo_hoy: pesos(fondoDe(datos, emp.id, hoy).pendiente.total), avisos, lote };
    },
  }),

  defineAction({
    id: "trabajo.registrar_entrega_de_fondo",
    descripcion:
      "Registra que el fondo de ahorro se cobró: la fecha, lo que recibiste y, con «finanzas» (el área) y «cuenta», a qué cuenta de Finanzas entró. Ahí SÍ hay dinero real: el depósito es un ingreso que sube esa cuenta, y el fondo queda en cero (lo que llevaba hasta esa fecha sale de la cuenta del fondo, sin duplicar ni perder). Dice cuánto llevaba el fondo según tus recibos y la diferencia con lo que recibiste (positiva: la empresa puso más de lo estimado, o hubo intereses). Trabajo no escribe en Finanzas: si el ingreso aún no existe, devuelve en «para_finanzas» la receta de «finanzas.registrar_movimiento» (con una huella que evita duplicarlo); después de registrarlo, repite esta llamada con la misma fecha y monto y se liga a su entrega (o manda «movimiento»). Una entrega por empleo y fecha. «deshacer_carga» con su «lote» la revierte.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      empleo: empleoRef,
      fecha: fecha.describe("El día en que lo recibiste."),
      monto: monto.describe("Lo que recibiste, en pesos."),
      finanzas: id.optional().describe("El área de Finanzas donde entró el dinero."),
      cuenta: z.string().trim().min(1).max(200).optional().describe("La cuenta de Finanzas a la que entró (nombre o id); para la receta del ingreso."),
      movimiento: id.optional().describe("El ingreso de Finanzas que es ese depósito; sin él, el que lleva la huella de esta entrega."),
      nota: z.string().trim().max(500).optional(),
      motivo,
      ...camposDeDinero,
    }),
    salida: z.object({
      entrega: id,
      version: z.number().int(),
      repetido: z.boolean(),
      empleo: z.string(),
      fecha: z.string(),
      monto: z.string(),
      saldo_a_la_fecha: z.string().describe("Lo que el fondo llevaba ese día según tus recibos."),
      diferencia: z.string().describe("Lo recibido menos lo que llevaba."),
      estimado: z.boolean().describe("true si lo que llevaba incluye lo de la empresa estimado."),
      pendiente_despues: z.string().describe("Lo que queda en el fondo, de los recibos ya registrados, tras esta entrega."),
      ingreso_finanzas: id.nullable(),
      ligada: z.boolean(),
      para_finanzas: z.object({ accion: z.literal("finanzas.registrar_movimiento"), entrada: z.record(z.string(), z.unknown()), faltan: z.array(z.string()), despues: z.string() }).nullable(),
      avisos: z.array(z.string()),
      lote: id,
      prueba: z.literal(true).optional(),
    }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, fecha: "2026-12-15", monto: "1200.00", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const { datos, hoy } = await ahoraDe(ctx.tx, e.area);
      requerirFondo(datos);
      const emp = empleoDe(datos, e.empleo);
      await bloquear(ctx.tx, emp.id);
      const recibido = centavos(e.monto, "monto");
      const lote = randomUUID();
      const avisos: string[] = [];
      if (e.fecha > hoy) avisos.push("esa fecha aún no llega: el fondo no baja en tu patrimonio hasta entonces.");
      const huella = `trabajo|fondo|${emp.id}|${e.fecha}`;

      const previa = datos.entregas.find((x) => x.d.empleo === emp.id && x.d.fecha === e.fecha);
      if (previa && previa.d.monto !== recibido) throw new DomainError("invalido", `ya hay una entrega el ${e.fecha} por ${pesos(previa.d.monto)}: si estaba mal, «deshacer_carga» con su lote y regístrala de nuevo`, { entrega: previa.id });
      if (previa && previa.d.ingreso_finanzas !== null && (e.movimiento === undefined || e.movimiento === previa.d.ingreso_finanzas)) avisos.push("esa entrega ya estaba registrada y ligada: no se escribió nada.");

      // el ingreso de Finanzas que es el depósito, si ya existe
      let ligar: { id: string; importe: number } | null = null;
      let receta: ReturnType<typeof paraFinanzas> | null = null;
      if (e.finanzas && !(previa && previa.d.ingreso_finanzas !== null)) {
        const m = await movimientoDe(ctx.tx, e.finanzas, e.movimiento ? { id: e.movimiento } : { huella });
        if (!m && e.movimiento) throw new DomainError("no_existe", "no veo ese movimiento en esa área de Finanzas (¿es de otra área, está archivado o tu llave no tiene acceso a Finanzas?)");
        if (m) {
          if (m.data.clase !== "ingreso") throw new DomainError("invalido", `ese movimiento es de clase «${String(m.data.clase)}», no un ingreso`);
          if (m.data.moneda !== emp.d.moneda) throw new DomainError("invalido", `el ingreso es en ${String(m.data.moneda)} y el fondo en ${emp.d.moneda}`);
          const usado = datos.entregas.find((x) => x.id !== previa?.id && x.d.ingreso_finanzas === m.id) ?? datos.recibos.find((x) => x.d.ingreso_finanzas === m.id);
          if (usado) throw new DomainError("invalido", `ese ingreso ya está ligado a otro registro (${usado.id})`);
          ligar = { id: m.id, importe: Number(m.data.importe) };
          if (ligar.importe !== recibido) avisos.push(`el ingreso (${pesos(ligar.importe)}) no es lo que dices que recibiste (${pesos(recibido)}): difieren ${pesos(Math.abs(ligar.importe - recibido))}. Se ligó igual; revisa cuál es el correcto.`);
        } else receta = paraFinanzas(e.finanzas, e.cuenta, emp.d.nombre, e.fecha, recibido, huella);
      }
      if (!e.finanzas && e.movimiento) throw new DomainError("invalido", "para ligar un ingreso manda también «finanzas» (el área donde está)");

      const entrada = entradaDeFondo(datos, emp.id, hoy);
      const l = leerFondo({ ...entrada, entregas: previa ? entrada.entregas : [...entrada.entregas, { fecha: e.fecha, monto: recibido }] });
      const leida = l.entregas.find((x) => x.fecha === e.fecha)!;
      if (leida.saldo === 0) avisos.push("según tus recibos el fondo no llevaba nada a esa fecha: registra tus recibos con el descuento del grupo «ahorro» (o revisa la fecha).");
      if (!emp.d.fondo_cuenta) avisos.push("el fondo no está ligado a una cuenta de Finanzas («ligar_fondo»): el depósito sube tu cuenta, pero nada baja el fondo en tu patrimonio de allá.");
      if (leida.estimado) avisos.push("lo que el fondo llevaba incluye lo de la empresa estimado: la diferencia puede ser solo esa estimación.");
      if (!ligar && !receta && e.finanzas === undefined) avisos.push("la entrega quedó sin ligar a ningún ingreso de Finanzas: manda «finanzas» y «cuenta» para ver cómo registrar el depósito.");

      let id_ = previa?.id ?? "";
      let version = previa?.version ?? 1;
      const repetido = previa !== undefined && !ligar;
      if (!previa) {
        const hecho = await alta(ctx.tx, datos, "entregas_de_fondo", { empleo: emp.id, fecha: e.fecha, monto: recibido, moneda: emp.d.moneda, ingreso_finanzas: ligar?.id ?? null, cuenta_destino: e.cuenta ?? null, nota: e.nota ?? null }, e.motivo, { lote });
        id_ = hecho.recordId;
        version = hecho.record.version;
      } else if (ligar) {
        const hecho = await cambia(ctx.tx, datos, "entregas_de_fondo", previa, { ingreso_finanzas: ligar.id, ...(e.cuenta ? { cuenta_destino: e.cuenta } : {}) }, e.motivo, lote);
        version = hecho.record.version;
      }
      // lo que queda de los recibos ya registrados tras esta entrega, sin mirar el reloj
      const despues = leerFondo({ ...entrada, hoy: "9999-12-31", entregas: l.entregas.map((x) => ({ fecha: x.fecha, monto: x.monto })) });
      return { entrega: id_, version, repetido, empleo: emp.d.nombre, fecha: e.fecha, monto: pesos(recibido), saldo_a_la_fecha: pesos(leida.saldo), diferencia: pesos(leida.diferencia), estimado: leida.estimado, pendiente_despues: pesos(despues.pendiente.total), ingreso_finanzas: ligar?.id ?? previa?.d.ingreso_finanzas ?? null, ligada: ligar !== null || previa?.d.ingreso_finanzas != null, para_finanzas: receta, avisos, lote };
    },
  }),
];

/** Lo que Finanzas necesita para recibir el depósito de la entrega; la huella evita duplicarlo y deja ligarlo después. */
function paraFinanzas(finanzas: string, cuenta: string | undefined, empleo: string, dia: string, importe: number, huella: string) {
  const entrada: Record<string, unknown> = { area: finanzas, ...(cuenta ? { cuenta } : {}), monto: pesos(importe), concepto: `Fondo de ahorro de ${empleo}`, clase: "ingreso", fecha: dia, huella, origen: "manual" };
  return { accion: "finanzas.registrar_movimiento" as const, entrada, faltan: [...(cuenta ? [] : ["cuenta"]), "motivo"], despues: "Con el ingreso registrado, repite «registrar_entrega_de_fondo» con la misma fecha y monto (lo encuentra por su huella) y queda ligado. Es dinero real que entra a esa cuenta: cuenta como ingreso del mes. Si quieres que no cuente como sueldo, «corregir_movimiento» con otra procedencia." };
}
