// Una cuenta con datos inventados y creíbles en todas las áreas, para la galería de capturas (galeria.test.ts).
// Cada bloque va por separado: si uno falla, se anota en `fallos` y los demás siguen.
import type { Page } from "playwright-core";
import { accion, espacioPersonal } from "./entorno.ts";

const mulberry = (semilla: number) => () => {
  semilla = (semilla + 0x6d2b79f5) | 0;
  let t = Math.imul(semilla ^ (semilla >>> 15), 1 | semilla);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

export interface Galeria {
  hoy: string;
  usuario: string;
  /** El id de cada área por clave: finanzas, trabajo, salud, casa, proyectos, deseados, impuestos, recetario, auto. */
  areas: Record<string, string>;
  fallos: string[];
}

const motivo = "datos de muestra";

export async function sembrarGaleria(page: Page, usuario: string, hoy = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date())): Promise<Galeria> {
  const rnd = mulberry(11);
  const entre = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
  const uno = <T>(xs: T[]) => xs[Math.floor(rnd() * xs.length)]!;
  const d = (n: number) => new Date(Date.parse(`${hoy}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
  const anio = Number(hoy.slice(0, 4));
  const espacio = await espacioPersonal(page);
  const areas: Record<string, string> = {};
  const fallos: string[] = [];
  const intentar = async (nombre: string, f: () => Promise<unknown>) => {
    try {
      await f();
    } catch (e) {
      fallos.push(`${nombre}: ${String((e as Error).message).slice(0, 220)}`);
    }
  };
  const crear = async (coleccion: string, filas: Record<string, unknown>[], unidad: "pesos" | "centavos" = "pesos") => {
    const hechos: string[] = [];
    for (let i = 0; i < filas.length; i += 200) {
      const pedir = (): Promise<{ registros: { registro: string }[] }> =>
        accion<{ registros: { registro: string }[] }>(page, "nucleo.crear_registros", { coleccion, registros: filas.slice(i, i + 200).map((datos) => ({ datos })), motivo, unidad }).catch(async (e: Error) => {
          if (!/429/.test(e.message)) throw e;
          await new Promise((r) => setTimeout(r, 10_000));
          return pedir();
        });
      hechos.push(...(await pedir()).registros.map((x) => x.registro));
    }
    return hechos;
  };
  const confirmando = async (id: string, entrada: object) => {
    const res = await page.request.post(`/api/v1/acciones/${id}`, { data: entrada });
    const cuerpo = await res.json();
    if (res.ok()) return cuerpo;
    if (!cuerpo.detalle?.confirmacion) throw new Error(`${id}: ${JSON.stringify(cuerpo)}`);
    return accion(page, id, { ...entrada, confirmacion: cuerpo.detalle.confirmacion });
  };
  const A = (modulo: string, id: string, extra: object = {}) => accion(page, id, { espacio, nombre: modulo, motivo, ...extra });

  // ---------------------------------------------------------------- Finanzas
  await intentar("finanzas", async () => {
    const f = await A("Finanzas", "finanzas.crear_finanzas");
    areas.finanzas = f.area;
    const c = f.colecciones as Record<string, string>;
    const [efectivo, nomina, ahorro, , , azul, oro, auto] = (await crear(c.cuentas!, [
      { nombre: "Efectivo", clase: "efectivo", moneda: "MXN" },
      { nombre: "Nómina", clase: "corriente", moneda: "MXN", banco: "BBVA" },
      { nombre: "Ahorro", clase: "ahorro", moneda: "MXN", banco: "Nu", rendimiento: 13 },
      { nombre: "Inversión GBM", clase: "inversion", moneda: "MXN", rendimiento: 9 },
      { nombre: "Afore", clase: "retiro", moneda: "MXN" },
      { nombre: "Tarjeta Azul", clase: "credito", moneda: "MXN", limite: 40000, dia_corte: 20, dia_pago: 8, tasa: 42 },
      { nombre: "Tarjeta Oro", clase: "credito", moneda: "MXN", limite: 25000, dia_corte: 5, dia_pago: 25, tasa: 38 },
      { nombre: "Préstamo del auto", clase: "prestamo", moneda: "MXN", principal: 90000, pago_minimo: 3200, tasa: 14, dia_pago: 5 },
    ])) as string[];
    const [casa, comida, transporte, ocio, salud, servicios, ropa, nominaCat] = (await crear(c.categorias!, [
      { nombre: "Casa", tipo: "gasto", tope_mensual: 9000 },
      { nombre: "Comida", tipo: "gasto", tope_mensual: 6000 },
      { nombre: "Transporte", tipo: "gasto", tope_mensual: 2500 },
      { nombre: "Ocio", tipo: "gasto", tope_mensual: 2000 },
      { nombre: "Salud", tipo: "gasto", tope_mensual: 1500 },
      { nombre: "Servicios", tipo: "gasto", tope_mensual: 2500 },
      { nombre: "Ropa", tipo: "gasto", tope_mensual: 1500 },
      { nombre: "Nómina", tipo: "ingreso" },
    ])) as string[];
    const movs: Record<string, unknown>[] = [];
    const mov = (fecha: string, cuenta: string, importe: number, concepto: string, clase: string, categoria?: string) =>
      movs.push({ fecha, cuenta, importe: importe.toFixed(2), moneda: "MXN", concepto, clase, ...(categoria ? { categoria } : {}), origen: "manual" });
    mov(d(-165), nomina!, 42000, "Saldo inicial", "saldo_inicial");
    mov(d(-165), efectivo!, 1500, "Saldo inicial", "saldo_inicial");
    mov(d(-165), ahorro!, 36000, "Saldo inicial", "saldo_inicial");
    for (let dia = -150; dia <= 0; dia++) {
      const f2 = d(dia);
      const md = Number(f2.slice(8));
      if (md === 1 || md === 16) mov(f2, nomina!, 14500 + entre(-300, 300), "Nómina", "ingreso", nominaCat);
      if (md === 3) mov(f2, nomina!, -7500, "Renta", "gasto", casa);
      if (md === 10) mov(f2, nomina!, -599, "Internet", "gasto", servicios);
      if (md === 12) mov(f2, nomina!, -(480 + entre(0, 160)), "Luz", "gasto", servicios);
      if (md === 7) mov(f2, nomina!, -450, "Gimnasio", "gasto", salud);
      if (md === 9) mov(f2, azul!, -129, "Música", "gasto", ocio);
      const n = rnd() < 0.72 ? (rnd() < 0.3 ? 2 : 1) : dia === 0 ? 1 : 0;
      for (let k = 0; k < n; k++) {
        const q = rnd();
        const medio = rnd() < 0.5 ? nomina! : rnd() < 0.5 ? efectivo! : rnd() < 0.5 ? azul! : oro!;
        if (q < 0.42) mov(f2, medio, -(60 + entre(0, 320)), uno(["Súper semanal", "Tacos", "Cena con amigos", "Café", "Comida corrida", "Panadería"]), "gasto", comida);
        else if (q < 0.58) mov(f2, medio, -(40 + entre(0, 700)), uno(["Gasolina", "Uber", "Estacionamiento", "Metro"]), "gasto", transporte);
        else if (q < 0.74) mov(f2, medio, -(80 + entre(0, 500)), uno(["Cine", "Libro", "Juego", "Concierto"]), "gasto", ocio);
        else if (q < 0.86) mov(f2, medio, -(120 + entre(0, 900)), uno(["Ferretería", "Artículos de limpieza", "Plantas"]), "gasto", casa);
        else if (q < 0.94) mov(f2, medio, -(150 + entre(0, 400)), uno(["Farmacia", "Consulta"]), "gasto", salud);
        else mov(f2, medio, -(300 + entre(0, 900)), "Ropa", "gasto", ropa);
      }
    }
    await crear(c.movimientos!, movs);
    const tras = (de: string, a: string, monto: string, fecha: string) => accion(page, "finanzas.registrar_traspaso", { area: f.area, de, a, monto, fecha, motivo });
    for (const n of [-110, -80, -50, -20]) await intentar("traspaso", () => tras("Nómina", "Inversión GBM", "3500.00", d(n)));
    for (const n of [-100, -40]) await intentar("traspaso", () => tras("Nómina", "Afore", "2000.00", d(n)));
    for (const [n, v] of [[-100, "3400.00"], [-70, "7200.00"], [-40, "10100.00"], [-15, "13600.00"]] as const) await intentar("valor", () => accion(page, "finanzas.capturar_valor", { area: f.area, cuenta: "Inversión GBM", valor: v, fecha: d(n), motivo }));
    for (const [n, v] of [[-90, "2050.00"], [-10, "4300.00"]] as const) await intentar("valor", () => accion(page, "finanzas.capturar_valor", { area: f.area, cuenta: "Afore", valor: v, fecha: d(n), motivo }));
    await intentar("afore", () => accion(page, "finanzas.aportar_a_retiro", { area: f.area, cuenta: "Afore", origen: "patronal", monto: "1200.00", fecha: d(-20), motivo }));
    await intentar("compra a meses", () => accion(page, "finanzas.registrar_compra_a_meses", { area: f.area, tarjeta: "Tarjeta Azul", monto: "4800.00", meses: 6, concepto: "Laptop a 6 meses", categoria: "Casa", fecha: d(-12), motivo }));
    await intentar("compra a meses 2", () => confirmando("finanzas.registrar_compra_a_meses", { area: f.area, tarjeta: "Tarjeta Oro", monto: "9000.00", meses: 12, concepto: "Sala nueva", categoria: "Casa", fecha: d(-40), motivo }));
    await crear(c.movimientos!, [
      { fecha: d(-26), cuenta: azul, importe: "-6200.00", moneda: "MXN", concepto: "Muebles", clase: "gasto", categoria: casa, origen: "manual" },
      { fecha: d(-18), cuenta: oro, importe: "-3100.00", moneda: "MXN", concepto: "Viaje a Puebla", clase: "gasto", categoria: ocio, origen: "manual" },
      { fecha: d(-70), cuenta: auto, importe: "-52000.00", moneda: "MXN", concepto: "Saldo inicial", clase: "saldo_inicial" },
    ]);
    await crear(c.recurrentes!, [
      { nombre: "Renta", monto: 7500, moneda: "MXN", frecuencia: "mensual", dia: 3, siguiente_fecha: d(11), cuenta: nomina, categoria: casa, estado: "activo" },
      { nombre: "Internet", monto: 599, moneda: "MXN", frecuencia: "mensual", dia: 10, siguiente_fecha: d(8), cuenta: nomina, categoria: servicios, estado: "activo" },
      { nombre: "Luz", monto: 540, moneda: "MXN", frecuencia: "mensual", dia: 12, siguiente_fecha: d(2), cuenta: nomina, categoria: servicios, estado: "activo" },
      { nombre: "Gimnasio", monto: 450, moneda: "MXN", frecuencia: "mensual", dia: 7, siguiente_fecha: d(4), cuenta: nomina, categoria: salud, estado: "activo" },
      { nombre: "Suscripción de música", monto: 129, moneda: "MXN", frecuencia: "mensual", dia: 9, siguiente_fecha: d(1), cuenta: azul, categoria: ocio, estado: "activo" },
    ]);
    await crear(c.ingresos_recurrentes!, [
      { nombre: "Nómina", clase: "sueldo", monto: 14500, moneda: "MXN", frecuencia: "quincenal", siguiente_fecha: d(3), cuenta: nomina, estado: "activo" },
      { nombre: "Proyecto freelance", clase: "otro", monto: 3000, moneda: "MXN", frecuencia: "mensual", siguiente_fecha: d(9), cuenta: nomina, estado: "estimado" },
    ]);
    const metas = (await crear(c.metas!, [
      { nombre: "Fondo de emergencia", objetivo: 60000, moneda: "MXN", limite: d(240), cuenta: ahorro },
      { nombre: "Viaje de verano", objetivo: 15000, moneda: "MXN", limite: d(180) },
      { nombre: "Laptop nueva", objetivo: 30000, moneda: "MXN" },
    ])) as string[];
    await crear(c.aportes!, [
      { meta: metas[0], fecha: d(-90), monto: 8000, moneda: "MXN" }, { meta: metas[0], fecha: d(-45), monto: 8000, moneda: "MXN" }, { meta: metas[0], fecha: d(-10), monto: 8000, moneda: "MXN" },
      { meta: metas[1], fecha: d(-30), monto: 4500, moneda: "MXN" }, { meta: metas[2], fecha: d(-60), monto: 8000, moneda: "MXN" },
    ]);
    await crear(c.por_confirmar!, [
      { concepto: "Gasolinera Norte", fecha: d(0), monto: 700, moneda: "MXN", terminacion: "4412" },
      { concepto: "Tienda de la esquina", fecha: d(0), monto: 86, moneda: "MXN", terminacion: "4412" },
    ]);
    await intentar("plan", () => accion(page, "finanzas.elegir_plan", { area: f.area, plan: "50_30_20", motivo }));
    await intentar("tanda", () => accion(page, "finanzas.crear_tanda", { area: f.area, nombre: "Familia", rol: "organizo", aportacion: "500.00", frecuencia: "semanal", primera_fecha: d(-28), participantes: ["Mariana", "Luis", "Rosa", "Beto", "Celia", "Hugo"].map((nombre) => ({ nombre, tuyo: nombre === "Mariana" })), cuenta_pago: "Nómina", motivo }));
    await intentar("amigos", async () => {
      await accion(page, "finanzas.crear_cuenta_de_amigos", { area: f.area, nombre: "Fin de semana en la playa", tu_nombre: "Mariana", amigos: ["Bruno", "Celia", "Diego"], desde: d(-14), hasta: d(-12), motivo });
      await accion(page, "finanzas.anotar_gasto_de_amigos", { area: f.area, grupo: "Fin de semana en la playa", concepto: "Casa en la playa", monto: "4000", division: "igual", anotar: false, fecha: d(-13), motivo });
      await accion(page, "finanzas.anotar_gasto_de_amigos", { area: f.area, grupo: "Fin de semana en la playa", concepto: "Gasolina", monto: "800", division: "igual", pago: "Bruno", anotar: false, fecha: d(-13), motivo });
    });
  });

  // ---------------------------------------------------------------- Trabajo
  await intentar("trabajo", async () => {
    const t = await A("Trabajo", "trabajo.crear_trabajo", { partes: ["turnos", "tareas", "nomina"] });
    areas.trabajo = t.area;
    const area = t.area as string;
    await accion(page, "trabajo.definir_empleo", { area, nombre: "Restaurante Casa Alba", moneda: "MXN", periodo_pago: "Semanal", motivo });
    await intentar("tarifa", () => confirmando("trabajo.definir_tarifa", { area, por_hora: "125.00", motivo }));
    await intentar("horario", () => accion(page, "trabajo.definir_horario", { area, nombre: "Tarde", dias: ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado"], entrada: "14:00", salida: "21:30", motivo }));
    for (let n = -60; n <= 3; n++) {
      const dia = new Date(Date.parse(`${d(n)}T12:00:00Z`)).getUTCDay();
      if (dia === 0) continue;
      await intentar("turno", () => accion(page, "trabajo.registrar_turno", { area, fecha: d(n), entrada: "14:00", salida: dia === 6 ? "20:00" : "21:30", ...(n >= 0 ? { estado: "Programado" } : {}), motivo }));
    }
    for (let n = 1; n <= 5; n++) {
      const fin = d(-n * 7);
      await intentar("recibo", () =>
        accion(page, "trabajo.registrar_recibo", { area, empleo: "Restaurante Casa Alba", periodo_desde: d(-n * 7 - 6), periodo_hasta: fin, fecha_pago: fin, percepciones: [{ tipo: "001", concepto: "Sueldo", gravado: `${entre(3300, 3900)}.00`, exento: "0.00" }, { tipo: "010", concepto: "Propinas", gravado: `${entre(300, 800)}.00`, exento: "0.00" }], deducciones: [{ tipo: "002", concepto: "ISR", importe: `${entre(180, 320)}.00` }, { tipo: "001", concepto: "IMSS", importe: "95.00" }], motivo }),
      );
    }
    const cols = (t.colecciones ?? {}) as Record<string, string>;
    if (cols.proyectos && cols.tareas) {
      const proys = await crear(cols.proyectos, [["Carta de verano", "Cocina", "En curso", 30], ["Inventario de bodega", "Gerencia", "Planeado", 14], ["Capacitación de meseros", "Recursos humanos", "En curso", 20]].map(([nombre, cliente, estado, n]) => ({ nombre, cliente, estado, entrega: d(n as number) })));
      await crear(cols.tareas, ["Probar platillos nuevos", "Contar el almacén", "Armar el rol de turnos", "Pedir insumos", "Revisar costos de la carta", "Agendar la capacitación", "Cerrar caja del mes", "Cambiar el menú del día"].map((tarea, i) => ({ tarea, proyecto: proys[i % proys.length], estado: ["Por hacer", "En curso", "En revisión", "Hecha"][i % 4], prioridad: uno(["Alta", "Media", "Baja"]), vence: d(entre(-2, 20)) })));
    }
  });

  // ---------------------------------------------------------------- Salud
  await intentar("salud", async () => {
    const s = await A("Salud", "salud.crear_salud");
    areas.salud = s.area;
    const area = s.area as string;
    const c = s.colecciones as Record<string, string>;
    await crear(c.pesajes!, Array.from({ length: 16 }, (_, i) => ({ fecha: d(-105 + i * 7), kilos: Number((82 - i * 0.3 + (rnd() - 0.5) * 0.4).toFixed(1)), cintura: Number((92 - i * 0.35).toFixed(1)), ...(i % 3 === 0 ? { grasa: Number((26 - i * 0.2).toFixed(1)) } : {}) })));
    await crear(c.metas!, [{ tipo: "peso", valor: 75, inicio: 82 }, { tipo: "calorias", valor: 2000 }]);
    const serie = (peso_kg: number, repeticiones: number) => ({ peso_kg, repeticiones });
    const planes: [string, string, unknown[]][] = [
      ["Pierna", "Fuerza", [{ nombre: "Sentadilla", series: [serie(80, 5), serie(85, 5), serie(85, 5)] }, { nombre: "Prensa", series: [serie(150, 10), serie(160, 8)] }]],
      ["Empuje", "Fuerza", [{ nombre: "Press de banca", series: [serie(60, 8), serie(62.5, 8), serie(62.5, 6)] }, { nombre: "Fondos", series: [serie(0, 12), serie(0, 10)] }]],
      ["Jalón", "Fuerza", [{ nombre: "Dominadas", series: [serie(0, 8), serie(0, 7)] }, { nombre: "Remo", series: [serie(55, 10), serie(55, 10)] }]],
    ];
    for (let i = 0; i < 22; i++) {
      const [act, tipo, ej] = planes[i % 3]!;
      await intentar("entreno", () => accion(page, "salud.registrar_entreno", { area, fecha: d(-100 + i * 4), actividad: act, tipo, ejercicios: ej, minutos: entre(40, 70), esfuerzo: entre(6, 9), motivo }));
    }
    for (let i = 0; i < 10; i++) await intentar("cardio", () => accion(page, "salud.registrar_entreno", { area, fecha: d(-95 + i * 9), actividad: uno(["Caminata larga", "Carrera suave", "Bicicleta"]), tipo: "Cardio", ejercicios: [], minutos: entre(30, 60), esfuerzo: entre(4, 7), motivo }));
    await crear(c.habitos!, Array.from({ length: 90 }, (_, i) => ({ dia: d(-89 + i), agua: rnd() < 0.75, sueno: rnd() < 0.55, movimiento: rnd() < 0.5, comida: rnd() < 0.65 })));
    await crear(c.metricas!, Array.from({ length: 60 }, (_, i) => ({ fecha: d(-60 + i), pasos: entre(4000, 12000), sueno_min: entre(380, 500), pulso_reposo: entre(56, 66), energia_activa: entre(300, 700), ...(i % 4 === 0 ? { hrv: entre(40, 70) } : {}) })).filter((x) => x.fecha < hoy));
    for (let i = 0; i < 20; i++) {
      await intentar("comida", () => accion(page, "salud.registrar_comidas", { area, fecha: d(-i), comidas: [{ momento: "Desayuno", descripcion: "Avena con fruta", calorias: 380, proteina: 18, carbohidratos: 55, grasa: 9 }, { momento: "Comida", descripcion: uno(["Pollo con arroz", "Tacos de frijol", "Pasta con verduras"]), calorias: entre(550, 750), proteina: entre(30, 45), carbohidratos: entre(60, 90), grasa: entre(15, 25) }, { momento: "Cena", descripcion: "Quesadillas", calorias: entre(400, 550), proteina: 22, carbohidratos: 40, grasa: 20 }], motivo }));
    }
    await crear(c.agenda!, [["Consulta de revisión", 4, "Cita médica", "09:30"], ["Análisis de sangre", 9, "Estudio", "08:00"], ["Vacuna de la gripa", 15, "Vacuna", "11:00"], ["Dentista", 22, "Cita médica", "17:00"]].map(([que, n, tipo, hora]) => ({ fecha: d(n as number), que, tipo, hora, hecho: false })));
    await crear(c.medicinas!, [
      { nombre: "Alergol 10 mg", forma: "Redonda", color: "Blanco", trae: 10, quedan: 4, por_toma: 1, horarios: ["08:00|Al despertar"], avisar_dias: 5, activa: true },
      { nombre: "Presionil 50 mg", forma: "Cápsula", color: "Azul", trae: 28, quedan: 20, por_toma: 1, horarios: ["08:00|Al despertar", "22:00|Antes de dormir"], avisar_dias: 5, activa: true },
      { nombre: "Magnesio 400 mg", forma: "Ovalada", color: "Rosa", trae: 30, quedan: 24, por_toma: 1, horarios: ["22:00|Antes de dormir"], avisar_dias: 5, activa: true },
      { nombre: "Vitamina D", forma: "Perla", color: "Ámbar", trae: 40, quedan: 30, por_toma: 1, horarios: ["14:00|Con la comida"], avisar_dias: 5, activa: true },
    ]);
    const niveles = [4, 3, 5, 2, 4];
    for (let i = 0; i < 30; i++) await intentar("ánimo", () => accion(page, "salud.anotar_animo", { area, fecha: d(-i), animo: niveles[(i * 7) % niveles.length], motivo }));
    await intentar("ritmo de comida", () => accion(page, "salud.definir_ritmo_de_comida", { area, ritmo: -0.4, minimo: 1800, version: 1, motivo }));
  });

  // ---------------------------------------------------------------- Casa
  await intentar("casa", async () => {
    const k = await A("Casa", "casa.crear_casa");
    areas.casa = k.area;
    const area = k.area as string;
    const c = k.colecciones as Record<string, string>;
    await crear(c.super!, [["Leche", "2 litros", "Súper", false], ["Tortillas", "1 kilo", "Tianguis", false], ["Jabón para trastes", "1", "Súper", true], ["Jitomate", "1 kilo", "Tianguis", false], ["Aspirinas", "1 caja", "Farmacia", false], ["Café", "500 g", "Súper", false], ["Papel de baño", "12 rollos", "Súper", false], ["Pan", "6 piezas", "Mercado", false], ["Huevo", "1 docena", "Mercado", true], ["Aguacate", "4 piezas", "Mercado", false]].map(([cosa, cantidad, lugar, comprado]) => ({ cosa, cantidad, lugar, comprado })));
    for (const [tarea, cada, n, cuarto] of [["Sacar la basura", 1, 0, "Cocina"], ["Regar las plantas", 3, 1, "Patio"], ["Lavar el baño", 7, 3, "Baño"], ["Cambiar sábanas", 14, 6, "Recámara"], ["Lavar la ropa", 7, 2, "Lavandería"], ["Trapear", 7, -1, "Sala"], ["Limpiar el refri", 30, 9, "Cocina"]] as const) {
      await intentar("quehacer", () => accion(page, "casa.definir_quehacer", { area, tarea, cada_dias: cada, responsable: "yo", proxima: d(n), cuarto, motivo }));
    }
    for (const [concepto, n, tipo, costo, extra] of [["Servicio del boiler", 5, "Mantenimiento", "800", {}], ["Seguro de la casa", 20, "Seguro", "3500", {}], ["Predial", 12, "Trámite", "1900", {}], ["Internet", 2, "Servicio", "599", { pago: true, cada_meses: 1 }], ["Luz", 6, "Servicio", "540", { pago: true, cada_meses: 2 }], ["Gas estacionario", 8, "Servicio", "650", { pago: true, cada_meses: 1 }]] as const) {
      await intentar("vencimiento", () => accion(page, "casa.registrar_vencimiento", { area, concepto, fecha: d(n), tipo, costo, ...extra, motivo }));
    }
    await intentar("garantía", () => accion(page, "casa.registrar_vencimiento", { area, concepto: "Garantía de la licuadora", compra_el: d(-300), garantia_meses: 24, motivo }));
    await crear(c.despensa!, [["Arroz", 2, 1, "Alacena", 90], ["Frijol", 1, 2, "Alacena", 120], ["Leche", 3, 2, "Refri", 6], ["Huevo", 12, 6, "Refri", 14], ["Pollo", 2, 1, "Congelador", 60], ["Detergente", 1, 1, "Limpieza", 200], ["Shampoo", 2, 1, "Baño", 300], ["Atún", 4, 2, "Alacena", 400], ["Yogur", 2, 1, "Refri", -4]].map(([producto, cantidad, minimo, lugar, n]) => ({ producto, cantidad, minimo, lugar, caduca: d(n as number) })));
    for (const [nombre, cuarto, costo, meses] of [["Refrigerador", "Cocina", "14500", 24], ["Lavadora", "Lavandería", "9800", 12], ["Televisión", "Sala", "8200", 12], ["Cafetera", "Cocina", "1800", 0], ["Cama matrimonial", "Recámara", "7600", 0], ["Escritorio", "Recámara", "3200", 0]] as const) {
      await intentar("cosa", () => accion(page, "casa.anadir_cosa", { area, nombre, cuarto, costo, compra_el: d(-entre(60, 600)), ...(meses ? { garantia_meses: meses } : {}), motivo }));
    }
    const menu: [number, string, string][] = [[0, "comida", "Chilaquiles verdes"], [0, "cena", "Sopa de verduras"], [1, "desayuno", "Avena con fruta"], [1, "comida", "Pollo con arroz"], [2, "comida", "Tacos de frijol"], [3, "cena", "Quesadillas"], [4, "comida", "Pasta con verduras"]];
    for (const [n, momento, nombre] of menu) await intentar("menú", () => accion(page, "casa.poner_en_menu", { area, fecha: d(n), momento, nombre, motivo }));
  });

  // ---------------------------------------------------------------- Proyectos
  await intentar("proyectos", async () => {
    const p = await A("Proyectos", "proyectos.crear_proyectos");
    areas.proyectos = p.area;
    const area = p.area as string;
    for (const [nombre, etapa] of [["Huerto en casa", "Construcción"], ["Libro de recetas", "Diseño"], ["Cuaderno de viaje", "Pruebas"], ["Podcast del barrio", "Lanzado"]] as const) await intentar("proyecto", () => accion(page, "proyectos.nuevo_proyecto", { area, nombre, etapa, motivo }));
    const tareas: [string, string, number][] = [["Huerto en casa", "Comprar macetas", -2], ["Huerto en casa", "Preparar la tierra", 3], ["Huerto en casa", "Sembrar jitomate", 9], ["Libro de recetas", "Elegir las fotos", 6], ["Libro de recetas", "Escribir la introducción", 14], ["Cuaderno de viaje", "Probar la libreta", 4], ["Podcast del barrio", "Guion del episodio 3", 5]];
    for (const [proyecto, tarea, n] of tareas) await intentar("tarea", () => accion(page, "proyectos.anadir_tarea_proyecto", { area, proyecto, tarea, vence: d(n), motivo }));
    for (const [proyecto, hito, n] of [["Huerto en casa", "Primera cosecha", 60], ["Libro de recetas", "Entregar a imprenta", 45], ["Cuaderno de viaje", "Versión de prueba", 20], ["Podcast del barrio", "Episodio 3", 10]] as const) await intentar("hito", () => accion(page, "proyectos.anadir_hito", { area, proyecto, hito, fecha: d(n), motivo }));
    const c = p.colecciones as Record<string, string>;
    await intentar("ideas", () => crear(c.ideas!, [["Newsletter semanal", "Mucho"], ["App de hábitos", "Algo"], ["Zine de fotografía", "Mucho"], ["Taller de bordado", "Poco"]].map(([idea, interes]) => ({ idea, interes }))));
  });

  // ---------------------------------------------------------------- Por comprar y regalos
  await intentar("deseados", async () => {
    const w = await A("Por comprar", "deseados.crear_deseados");
    areas.deseados = w.area;
    const area = w.area as string;
    for (const [cosa, precio, prioridad] of [["Audífonos con cancelación", "2899.00", "Alta"], ["Mochila de viaje", "1299.00", "Media"], ["Teclado mecánico", "1890.00", "Alta"], ["Silla de oficina", "4200.00", "Media"], ["Lámpara de lectura", "680.00", "Baja"], ["Monitor 27 pulgadas", "5400.00", "Alta"]] as const) {
      await intentar("deseo", () => accion(page, "deseados.desear", { area, cosa, precio, prioridad, motivo }));
    }
    await intentar("apartar", () => accion(page, "deseados.apartar", { area, deseado: "Monitor 27 pulgadas", ahorrado: "1800.00", motivo }));
    await intentar("precio", () => accion(page, "deseados.anotar_precio", { area, deseado: "Teclado mecánico", precio: "1690.00", tienda: "Tienda en línea", motivo }));
    const alta = async (p: object) => (await accion(page, "nucleo.guardar_persona_de_regalos", p)).persona;
    await intentar("regalos", async () => {
      const elena = await alta({ nombre: "Elena", relacion: "Tu hermana", gusta: "Las plantas, el té y el color azul", evitar: "Perfumes", fechas: [{ tipo: "cumple", mes: Number(d(30).slice(5, 7)), dia: Number(d(30).slice(8)), anio: 1997 }, { tipo: "navidad" }] });
      const tomas = await alta({ nombre: "Tomás", relacion: "Tu papá", fechas: [{ tipo: "cumple", mes: 2, dia: 14, anio: 1966 }, { tipo: "navidad" }] });
      await alta({ nombre: "Inés", relacion: "Tu abuela", fechas: [{ tipo: "cumple", mes: 4, dia: 2, anio: 1941 }, { tipo: "navidad" }] });
      for (const [persona, nombre, precio] of [[elena.id, "Planta de interior", "450"], [elena.id, "Set de té", "620"], [tomas.id, "Cartera de piel", "900"]] as const) await intentar("idea de regalo", () => accion(page, "nucleo.guardar_idea_de_regalo", { persona, nombre, precio }));
      await intentar("presupuesto de regalos", () => accion(page, "nucleo.fijar_presupuesto_de_regalos", { persona: elena.id, anio, monto: "1500" }));
    });
  });

  // ---------------------------------------------------------------- Impuestos
  await intentar("impuestos", async () => {
    const i = await A("Impuestos", "impuestos.crear_impuestos");
    areas.impuestos = i.area;
    const area = i.area as string;
    await intentar("perfil", () => accion(page, "impuestos.definir_perfil", { area, desde_ejercicio: anio - 1, regimenes: ["Sueldos y salarios"], presenta_anual: true, motivo }));
    await intentar("fuente", () => accion(page, "impuestos.asignar_fuente", { area, tipo: "nomina", regimen: "Sueldos y salarios", motivo }));
    await intentar("tipo de deducción", () => accion(page, "impuestos.definir_tipo_de_deduccion", { area, nombre: "Gastos personales", entra_al_tope: true, motivo }));
    for (const [concepto, monto, n] of [["Dentista y consultas", "3200.00", -200], ["Lentes", "2400.00", -150], ["Colegiatura", "5000.00", -120], ["Seguro de gastos médicos", "6800.00", -90], ["Consulta", "1250.00", -40]] as const) {
      await intentar("deducción", () => accion(page, "impuestos.registrar_deduccion", { area, concepto, monto, fecha: d(n), entra_al_tope: true, motivo }));
    }
  });

  // ---------------------------------------------------------------- Recetario
  await intentar("recetario", async () => {
    const r = await accion(page, "recetario.agregar_recetario", { espacio });
    areas.recetario = r.area;
    const recetas: [string, string, [number, string, string][], string[]][] = [
      ["Chilaquiles verdes", "desayuno", [[500, "g", "Tortillas"], [4, "pieza", "Huevos"], [2, "pieza", "Chile serrano"]], ["Hierve y licúa la salsa.", "Fríe las tortillas y báñalas."]],
      ["Pollo con arroz", "comida", [[2, "taza", "Arroz"], [500, "g", "Pollo"], [1, "pieza", "Cebolla"]], ["Dora el pollo.", "Agrega el arroz y el caldo.", "Cocina tapado 20 minutos."]],
      ["Sopa de verduras", "cena", [[3, "pieza", "Zanahorias"], [2, "pieza", "Calabacitas"], [1, "litro", "Caldo"]], ["Corta las verduras.", "Hierve todo 25 minutos."]],
      ["Avena con fruta", "desayuno", [[1, "taza", "Avena"], [2, "taza", "Leche"], [1, "pieza", "Plátano"]], ["Cocina la avena con la leche.", "Sirve con fruta."]],
      ["Pasta con verduras", "comida", [[250, "g", "Pasta"], [2, "pieza", "Jitomates"], [1, "pieza", "Calabacita"]], ["Cuece la pasta.", "Saltea las verduras y mezcla."]],
    ];
    for (const [nombre, tipo_comida, ing, pasos] of recetas) {
      await intentar("receta", () => accion(page, "recetario.subir_receta", { nombre, tipo_comida, porciones: 4, minutos_coccion: 25, ingredientes: ing.map(([cantidad, unidad, n]) => ({ cantidad, unidad, nombre: n })), pasos }));
    }
  });

  // ---------------------------------------------------------------- Auto
  await intentar("auto", async () => {
    const a = await A("Auto", "auto.crear_auto");
    areas.auto = a.area;
    const area = a.area as string;
    const def = (x: object) => accion(page, "auto.definir_auto", { area, moneda: "MXN", motivo, ...x });
    await def({ nombre: "Norvia Alba", marca: "Norvia", variante: "Confort 2.0", anio: 2021, tipo: "Sedán", motor: "Gasolina", color: "Azul", tanque_l: 50, desde: "2021-03-01", placa: { numero: "NDO-20-21", franja: "VALLE", fondo: "Blanco", color_franja: "Vino", posicion: "Arriba" } });
    await def({ nombre: "Lumea Brisa", marca: "Lumea", variante: "Largo alcance", anio: 2025, tipo: "Hatchback", motor: "Eléctrico", color: "Naranja", bateria_kwh: 60, consumo_ref: 15, tarifa_luz: "3.00", desde: "2025-02-01", placa: { numero: "NDO-40-25", franja: "COSTA", fondo: "Blanco", color_franja: "Amarillo", posicion: "Abajo" } });
    for (let i = 0; i < 8; i++) await intentar("carga", () => accion(page, "auto.anotar_carga", { area, auto: "Norvia Alba", energia: "Gasolina", fecha: d(-100 + i * 13), cantidad: 30, costo: `${700 + i * 10}.00`, km: 28000 + i * 450, lleno: true, motivo }));
    for (let i = 0; i < 5; i++) await intentar("carga", () => accion(page, "auto.anotar_carga", { area, auto: "Lumea Brisa", energia: "Carga en casa", fecha: d(-80 + i * 17), cantidad: 33, km: 6000 + i * 520, bateria_ini: 20, bateria_fin: 80, motivo }));
    await intentar("gasto del auto", () => accion(page, "auto.anotar_gasto_auto", { area, auto: "Norvia Alba", que: "Lavado", costo: "120.00", fecha: d(-10), motivo }));
    await intentar("trámite", () => accion(page, "auto.definir_tramite", { area, auto: "Norvia Alba", tipo: "Verificación", vence: d(20), quien: "Centro de verificación", motivo }));
    await intentar("trámite 2", () => accion(page, "auto.definir_tramite", { area, auto: "Lumea Brisa", tipo: "Seguro", vence: d(70), costo: "9800.00", motivo }));
    await intentar("servicio", () => accion(page, "auto.definir_servicio", { area, auto: "Norvia Alba", que: "Aceite y filtros", cada_km: 10000, ultimo_km: 28000, ultimo_fecha: d(-120), motivo }));
  });

  // ---------------------------------------------------------------- Mascotas
  await intentar("mascotas", async () => {
    const a = await A("Mascotas", "mascotas.crear_mascotas");
    areas.mascotas = a.area;
    const area = a.area as string;
    const def = (x: object) => accion(page, "mascotas.definir_mascota", { area, motivo, ...x });
    await def({ nombre: "Luna", especie: "Perro", raza: "Labrador", nacimiento: "2023-04-12", color: "Arena", sexo: "Hembra" });
    await def({ nombre: "Misu", especie: "Gato", edad_meses: 60, color: "Gris" });
    await def({ nombre: "Kiwi", especie: "Ave", edad_meses: 18, color: "Naranja" });
    for (const [m, k, dias] of [["Luna", 24.0, -120], ["Luna", 24.6, -60], ["Luna", 25.2, -5], ["Misu", 4.4, -30]] as const) await intentar("peso", () => accion(page, "mascotas.anotar_peso", { area, mascota: m, kilos: k, fecha: d(dias), motivo }));
    await intentar("cuidado", () => accion(page, "mascotas.anotar_cuidado", { area, mascota: "Luna", que: "Vacuna", nombre: "Rabia", fecha: d(-355), siguiente: d(3), costo: "350.00", quien: "Clínica Patitas", motivo }));
    await intentar("cuidado 2", () => accion(page, "mascotas.anotar_cuidado", { area, mascota: "Luna", que: "Baño", fecha: d(-20), cada_dias: 30, costo: "200.00", motivo }));
    await intentar("cuidado 3", () => accion(page, "mascotas.anotar_cuidado", { area, mascota: "Misu", que: "Desparasitación", fecha: d(-100), siguiente: d(-4), motivo }));
    await intentar("alimento", () => accion(page, "mascotas.abrir_alimento", { area, mascota: "Luna", nombre: "Croquetas", costal_kg: 15, gramos_dia: 250, abierto: d(-25), costo: "900.00", motivo }));
    await intentar("alimento 2", () => accion(page, "mascotas.abrir_alimento", { area, mascota: "Misu", nombre: "Croquetas de gato", costal_kg: 3, gramos_dia: 60, abierto: d(-44), motivo }));
  });

  // ---------------------------------------------------------------- Documentos y notas
  for (const doc of [
    { tipo: "licencia", vence: d(120), expedido: d(-1000), ultimos: "2040", detalle: "Automovilista" },
    { tipo: "pasaporte", vence: d(500), detalle: "Libreta de 10 años" },
    { tipo: "ine", vence: d(900), ultimos: "3050", detalle: "Para votar y trámites" },
    { tipo: "otro", nombre: "Póliza de la casa", vence: d(40), detalle: "Seguros de ejemplo", ultimos: "7080" },
  ]) await intentar("documento", () => accion(page, "nucleo.guardar_documento", doc));
  await intentar("nota", async () => {
    const notas = (await accion<{ areas: { coleccion: string }[] }>(page, "nucleo.leer_notas", { area: areas.casa })).areas[0]!.coleccion;
    await crear(notas, [{ clase: "pendiente", texto: "Llamar al plomero por la fuga del baño." }, { clase: "observacion", texto: "El súper de la esquina cierra a las 9." }]);
  });

  return { hoy, usuario, areas, fallos };
}
