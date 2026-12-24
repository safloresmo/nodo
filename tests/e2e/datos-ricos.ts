// Datos inventados con volumen real para ver los tableros llenos: cinco meses de Finanzas y las demás áreas con semanas de historia.
import type { Page } from "playwright-core";
import { accion, espacioPersonal } from "./entorno.ts";

const mulberry = (semilla: number) => () => {
  semilla = (semilla + 0x6d2b79f5) | 0;
  let t = Math.imul(semilla ^ (semilla >>> 15), 1 | semilla);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

export interface Sembrado {
  hoy: string;
  espacio: string;
  /** El id de cada área por módulo. */
  areas: Record<string, string>;
  /** Los tableros de cada área por módulo: nombre y id. */
  tableros: Record<string, { tablero: string; nombre: string }[]>;
}

// el «hoy» local, como el del perfil que toma la zona del navegador: con UTC, de noche los datos caían un día adelante
export async function sembrarTodo(page: Page, hoy = new Intl.DateTimeFormat("en-CA").format(new Date())): Promise<Sembrado> {
  const rnd = mulberry(7);
  const entre = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
  const uno = <T>(xs: T[]) => xs[Math.floor(rnd() * xs.length)]!;
  const d = (n: number) => new Date(Date.parse(`${hoy}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
  const espacio = await espacioPersonal(page);
  const crear = async (coleccion: string, filas: Record<string, unknown>[], unidad: "pesos" | "centavos" = "pesos") => {
    const hechos: string[] = [];
    for (let i = 0; i < filas.length; i += 200) {
      // «crear_registros» admite 20 llamadas por minuto: si se agotan, se espera a la siguiente ventana
      const pedir = (): Promise<{ registros: { registro: string }[] }> =>
        accion<{ registros: { registro: string }[] }>(page, "nucleo.crear_registros", { coleccion, registros: filas.slice(i, i + 200).map((datos) => ({ datos })), motivo: "datos de muestra", unidad }).catch(async (e: Error) => {
          if (!/429/.test(e.message)) throw e;
          await new Promise((r) => setTimeout(r, 10_000));
          return pedir();
        });
      const r = await pedir();
      hechos.push(...r.registros.map((x) => x.registro));
    }
    return hechos;
  };
  const areas: Sembrado["areas"] = {};
  const tableros: Sembrado["tableros"] = {};

  // ---------------------------------------------------------------- Finanzas
  const f = await accion(page, "finanzas.crear_finanzas", { espacio, nombre: "Finanzas", motivo: "datos de muestra" });
  areas.finanzas = f.area;
  const c = f.colecciones as Record<string, string>;
  const [efectivo, nomina, ahorro, , retiro, azul, oro, auto] = (await crear(c.cuentas!, [
    { nombre: "Efectivo", clase: "efectivo", moneda: "MXN" },
    { nombre: "Nómina", clase: "corriente", moneda: "MXN", banco: "BBVA" },
    { nombre: "Ahorro", clase: "ahorro", moneda: "MXN", banco: "Nu", rendimiento: 13 },
    { nombre: "Inversión GBM", clase: "inversion", moneda: "MXN" },
    { nombre: "Afore", clase: "retiro", moneda: "MXN" },
    { nombre: "Tarjeta Azul", clase: "credito", moneda: "MXN", limite: 40000, dia_corte: 20, dia_pago: 8, tasa: 42 },
    { nombre: "Tarjeta Oro", clase: "credito", moneda: "MXN", limite: 25000, dia_corte: 5, dia_pago: 25, tasa: 38 },
    { nombre: "Préstamo del auto", clase: "prestamo", moneda: "MXN", principal: 90000, pago_minimo: 3200, tasa: 14, dia_pago: 5 },
  ])) as [string, string, string, string, string, string, string, string];
  const cats = await crear(c.categorias!, [
    { nombre: "Casa", tipo: "gasto", tope_mensual: 9000 },
    { nombre: "Comida", tipo: "gasto", tope_mensual: 6000 },
    { nombre: "Transporte", tipo: "gasto", tope_mensual: 2500 },
    { nombre: "Ocio", tipo: "gasto", tope_mensual: 2000 },
    { nombre: "Salud", tipo: "gasto", tope_mensual: 1500 },
    { nombre: "Servicios", tipo: "gasto", tope_mensual: 2500 },
    { nombre: "Ropa", tipo: "gasto", tope_mensual: 1500 },
    { nombre: "Nómina", tipo: "ingreso" },
  ]);
  const [casa, comida, transporte, ocio, salud, servicios, ropa, nominaCat] = cats as [string, string, string, string, string, string, string, string];
  const movs: Record<string, unknown>[] = [];
  const mov = (fecha: string, cuenta: string, importe: number, concepto: string, clase: string, categoria?: string) =>
    movs.push({ fecha, cuenta, importe: importe.toFixed(2), moneda: "MXN", concepto, clase, ...(categoria ? { categoria } : {}), origen: "manual" });
  mov(d(-165), nomina, 42000, "Saldo inicial", "saldo_inicial");
  mov(d(-165), efectivo, 1500, "Saldo inicial", "saldo_inicial");
  mov(d(-165), ahorro, 36000, "Saldo inicial", "saldo_inicial");
  for (let dia = -150; dia <= 0; dia++) {
    const f2 = d(dia);
    const mesDia = Number(f2.slice(8));
    if (mesDia === 1 || mesDia === 16 || (mesDia === 15 && false)) mov(f2, nomina, 14500 + entre(-300, 300), "Nómina", "ingreso", nominaCat);
    if (mesDia === 3) mov(f2, nomina, -7500, "Renta", "gasto", casa);
    if (mesDia === 10) mov(f2, nomina, -599, "Internet", "gasto", servicios);
    if (mesDia === 12) mov(f2, nomina, -(480 + entre(0, 160)), "Luz", "gasto", servicios);
    if (mesDia === 7) mov(f2, nomina, -450, "Gimnasio", "gasto", salud);
    if (mesDia === 9) mov(f2, azul, -129, "Música", "gasto", ocio);
    if (mesDia === 21 && dia < -20) mov(f2, ahorro, 100 + entre(0, 90), "Rendimientos", "ingreso", nominaCat);
    const hoyDia = dia === 0 ? 1 : 0;
    const n = rnd() < 0.72 ? (rnd() < 0.3 ? 2 : 1) : hoyDia;
    for (let k = 0; k < n; k++) {
      const quien = rnd();
      const medio = rnd() < 0.5 ? nomina : rnd() < 0.5 ? efectivo : rnd() < 0.5 ? azul : oro;
      if (quien < 0.42) mov(f2, medio, -(60 + entre(0, 320)), uno(["Súper semanal", "Tacos", "Cena con amigos", "Café", "Comida corrida", "Panadería"]), "gasto", comida);
      else if (quien < 0.58) mov(f2, medio, -(40 + entre(0, 700)), uno(["Gasolina", "Uber", "Estacionamiento", "Metro"]), "gasto", transporte);
      else if (quien < 0.74) mov(f2, medio, -(80 + entre(0, 500)), uno(["Cine", "Libro", "Juego", "Concierto"]), "gasto", ocio);
      else if (quien < 0.86) mov(f2, medio, -(120 + entre(0, 900)), uno(["Ferretería", "Artículos de limpieza", "Plantas"]), "gasto", casa);
      else if (quien < 0.94) mov(f2, medio, -(150 + entre(0, 400)), uno(["Farmacia", "Consulta"]), "gasto", salud);
      else mov(f2, medio, -(300 + entre(0, 900)), "Ropa", "gasto", ropa);
    }
  }
  mov(d(-8), efectivo, 900, "Retiro de cajero", "ingreso", nominaCat);
  await crear(c.movimientos!, movs);
  const tras = (de: string, a: string, monto: string, fecha: string) => accion(page, "finanzas.registrar_traspaso", { area: f.area, de, a, monto, fecha, motivo: "datos de muestra" });
  for (const n of [-110, -80, -50, -20]) await tras("Nómina", "Inversión GBM", "3500.00", d(n));
  for (const n of [-100, -40]) await tras("Nómina", "Afore", "2000.00", d(n));
  for (const [n, v] of [[-100, "3400.00"], [-70, "7200.00"], [-40, "10100.00"], [-15, "13600.00"]] as const) await accion(page, "finanzas.capturar_valor", { area: f.area, cuenta: "Inversión GBM", valor: v, fecha: d(n), motivo: "datos de muestra" });
  for (const [n, v] of [[-90, "2050.00"], [-10, "4300.00"]] as const) await accion(page, "finanzas.capturar_valor", { area: f.area, cuenta: "Afore", valor: v, fecha: d(n), motivo: "datos de muestra" });
  await accion(page, "finanzas.registrar_compra_a_meses", { area: f.area, tarjeta: "Tarjeta Azul", monto: "4800.00", meses: 6, concepto: "Laptop a 6 meses", categoria: "Casa", fecha: d(-12), motivo: "datos de muestra" });
  await crear(c.movimientos!, [
    { fecha: d(-26), cuenta: azul, importe: "-6200.00", moneda: "MXN", concepto: "Muebles", clase: "gasto", categoria: casa, origen: "manual" },
    { fecha: d(-18), cuenta: oro, importe: "-3100.00", moneda: "MXN", concepto: "Viaje a Puebla", clase: "gasto", categoria: ocio, origen: "manual" },
    { fecha: d(-70), cuenta: auto, importe: "-52000.00", moneda: "MXN", concepto: "Saldo inicial", clase: "saldo_inicial" },
  ]);
  void retiro;
  await accion(page, "nucleo.cambiar_registro", { registro: oro, version: 1, patch: { paga_con: nomina }, motivo: "datos de muestra" }).catch(() => null);
  await crear(c.recurrentes!, [
    { nombre: "Renta", monto: 7500, moneda: "MXN", frecuencia: "mensual", dia: 3, siguiente_fecha: d(21), cuenta: nomina, categoria: casa, estado: "activo" },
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
  ])) as [string, string, string];
  await crear(c.aportes!, [
    { meta: metas[0], fecha: d(-90), monto: 8000, moneda: "MXN" }, { meta: metas[0], fecha: d(-45), monto: 8000, moneda: "MXN" }, { meta: metas[0], fecha: d(-10), monto: 8000, moneda: "MXN" },
    { meta: metas[1], fecha: d(-30), monto: 4500, moneda: "MXN" }, { meta: metas[2], fecha: d(-60), monto: 8000, moneda: "MXN" },
  ]);
  await crear(c.por_confirmar!, [
    { concepto: "Gasolinera Norte", fecha: d(0), monto: 700, moneda: "MXN", terminacion: "4412" },
    { concepto: "Tienda de la esquina", fecha: d(0), monto: 86, moneda: "MXN", terminacion: "4412" },
  ]);
  tableros.finanzas = (await accion<{ tableros: { tablero: string; nombre: string }[] }>(page, "nucleo.listar_tableros", { area: f.area })).tableros;

  // ---------------------------------------------------------------- áreas de plantilla
  const desde = async (plantilla: string, nombre: string) => {
    const r = await accion(page, "nucleo.crear_area_desde_plantilla", { espacio, plantilla, nombre, ejemplos: false, motivo: "datos de muestra" });
    areas[plantilla] = r.area;
    tableros[plantilla] = r.tableros;
    return r.colecciones as Record<string, string>;
  };

  const casaC = await desde("casa", "Casa");
  await crear(casaC.super!, [["Leche", "2 litros", "Súper", false], ["Tortillas", "1 kilo", "Tianguis", false], ["Jabón para trastes", "1", "Súper", true], ["Jitomate", "1 kilo", "Tianguis", false], ["Aspirinas", "1 caja", "Farmacia", false], ["Café", "500 g", "Súper", false], ["Papel de baño", "12 rollos", "Súper", false], ["Pan", "6 piezas", "Mercado", false], ["Huevo", "1 docena", "Mercado", true]].map(([cosa, cantidad, lugar, comprado]) => ({ cosa, cantidad, lugar, comprado })));
  await crear(casaC.quehaceres!, [["Sacar la basura", "Tú", "Diario", 0, false], ["Regar las plantas", "Tú", "Semanal", 1, false], ["Lavar el baño", "Luis", "Semanal", 3, false], ["Cambiar sábanas", "Ana", "Quincenal", 6, false], ["Lavar la ropa", "Ana", "Semanal", 2, false], ["Trapear", "Luis", "Semanal", 4, false], ["Limpiar el refri", "Tú", "Mensual", 9, false], ["Sacar el reciclaje", "Luis", "Semanal", -2, false], ["Lavar trastes", "Luis", "Diario", -1, true]].map(([tarea, responsable, frecuencia, n, hecho]) => ({ tarea, responsable, frecuencia, proxima: d(n as number), hecho })));
  await crear(casaC.vencimientos!, [["Servicio del boiler", 5, "Mantenimiento", 800], ["Seguro de la casa", 20, "Seguro", 3500], ["Predial", 12, "Trámite", 1900], ["Garantía de la licuadora", 38, "Garantía", 0], ["Gas estacionario", 8, "Servicio", 650], ["Fumigación", 27, "Servicio", 700]].map(([concepto, n, tipo, costo]) => ({ concepto, fecha: d(n as number), tipo, costo, hecho: false })));
  await crear(casaC.despensa!, [["Arroz", 2, 1, "Alacena", 90], ["Frijol", 1, 2, "Alacena", 120], ["Leche", 3, 2, "Refri", 6], ["Huevo", 12, 6, "Refri", 14], ["Pollo", 2, 1, "Congelador", 60], ["Detergente", 1, 1, "Limpieza", 200], ["Shampoo", 2, 1, "Baño", 300], ["Atún", 4, 2, "Alacena", 400], ["Yogur", 2, 1, "Refri", -4]].map(([producto, cantidad, minimo, lugar, n]) => ({ producto, cantidad, minimo, lugar, caduca: d(n as number) })));

  const notasCasa = (await accion<{ areas: { coleccion: string }[] }>(page, "nucleo.leer_notas", { area: areas.casa })).areas[0]!.coleccion;
  await crear(notasCasa, [{ clase: "pendiente", texto: "Llamar al plomero por la fuga del baño." }]);

  // Salud es un módulo: su propia acción crea el área y sus cinco tableros
  const saludNueva = await accion(page, "salud.crear_salud", { espacio, nombre: "Salud", motivo: "datos de muestra" });
  areas.salud = saludNueva.area;
  tableros.salud = (await accion<{ tableros: { tablero: string; nombre: string }[] }>(page, "nucleo.listar_tableros", { area: saludNueva.area })).tableros;
  const saludC = saludNueva.colecciones as Record<string, string>;
  await crear(saludC.pesajes!, Array.from({ length: 12 }, (_, i) => ({ fecha: d(-77 + i * 7), kilos: Number((80 - i * 0.25 + (rnd() - 0.5) * 0.4).toFixed(1)), cintura: Number((90 - i * 0.3).toFixed(1)), ...(i % 3 === 0 ? { grasa: Number((25 - i * 0.2).toFixed(1)) } : {}) })));
  const tiposEntreno = ["Fuerza", "Cardio", "Movilidad", "Deporte", "Caminata"];
  await crear(saludC.entrenos!, Array.from({ length: 46 }, (_, i) => ({ fecha: d(-100 + Math.floor((i * 100) / 46) + (i % 3)), actividad: uno(["Pierna y espalda", "Caminata larga", "Carrera suave", "Pecho y hombro", "Yoga", "Futbol con amigos"]), tipo: uno(tiposEntreno), minutos: entre(25, 75), esfuerzo: entre(3, 9) })).filter((e) => e.fecha <= hoy));
  await crear(saludC.habitos!, Array.from({ length: 80 }, (_, i) => ({ dia: d(-80 + i), agua: rnd() < 0.75, sueno: rnd() < 0.55, movimiento: rnd() < 0.5, comida: rnd() < 0.65 })));
  await crear(saludC.agenda!, [["Consulta de revisión", 4, "Cita médica"], ["Vitamina D", 1, "Medicamento"], ["Análisis de sangre", 9, "Estudio"], ["Vacuna de la gripa", 15, "Vacuna"], ["Dentista", 22, "Cita médica"], ["Vitamina D", 8, "Medicamento"]].map(([que, n, tipo]) => ({ fecha: d(n as number), que, tipo, hecho: false })));

  const trabajoC = await desde("trabajo", "Trabajo");
  const proys = await crear(trabajoC.proyectos!, [["Rediseño del sitio", "Equipo web", "En curso", 30], ["Informe trimestral", "Dirección", "Planeado", 14], ["App móvil", "Cliente Norte", "En curso", 60], ["Migración de datos", "TI", "En pausa", 45]].map(([nombre, cliente, estado, n]) => ({ nombre, cliente, estado, entrega: d(n as number) })));
  await crear(trabajoC.tareas!, Array.from({ length: 16 }, (_, i) => ({ tarea: ["Diseñar portada", "Revisar copy", "Armar gráficas", "Probar flujo de pago", "Reunión de alcance", "Escribir pruebas", "Migrar tablas", "Revisar accesibilidad", "Preparar demo", "Actualizar roadmap", "Cerrar facturas", "Ordenar entregables", "Corregir bugs", "Documentar API", "Capacitar equipo", "Retro del sprint"][i], proyecto: proys[i % proys.length], estado: ["Por hacer", "En curso", "En revisión", "Hecha"][i % 4], prioridad: uno(["Alta", "Media", "Baja"]), vence: d(entre(-2, 28)) })));
  await crear(trabajoC.reuniones!, [["Daily del equipo", 0], ["Revisión con cliente", 1], ["Planeación", 2], ["Retro", 4]].map(([tema, n]) => ({ tema, fecha: d(n as number), con: "Equipo", lugar: "Meet" })));
  await crear(trabajoC.pendientes!, [["Enviar propuesta", 1], ["Pagar licencia", 3], ["Responder correos del cliente", 0], ["Agendar demo", 5]].map(([pendiente, n]) => ({ pendiente, para: d(n as number), hecho: false })));

  const proyC = await desde("proyectos", "Proyectos");
  const pp = await crear(proyC.proyectos!, [["App de recetas", "Construcción", 45, "Terminar la búsqueda"], ["Sitio del club de lectura", "Diseño", 15, "Elegir tipografías"], ["Bot del grupo", "Pruebas", 80, "Probar con más gente"], ["Curso de cerámica", "Idea", 5, "Buscar talleres"], ["Podcast", "Lanzado", 100, "Publicar episodio 3"]].map(([nombre, etapa, avance, siguiente]) => ({ nombre, etapa, avance, siguiente })));
  await crear(proyC.tareas!, Array.from({ length: 9 }, (_, i) => ({ tarea: ["Pantalla de búsqueda", "Logo", "Comprar dominio", "Probar el bot", "Guion del episodio", "Cotizar horno", "Wireframes", "Publicar beta", "Documentar"][i], proyecto: pp[i % pp.length], hecha: i % 4 === 3, vence: d(entre(-3, 25)) })));
  await crear(proyC.ideas!, [["Newsletter semanal", "Mucho"], ["App de hábitos", "Algo"], ["Zine de fotografía", "Mucho"], ["Canal de cocina", "Poco"], ["Taller de bordado", "Algo"]].map(([idea, interes]) => ({ idea, interes })));
  await crear(proyC.bitacora!, Array.from({ length: 34 }, (_, i) => ({ fecha: d(-90 + Math.floor(i * 2.6)), proyecto: pp[i % pp.length], entrada: uno(["Avancé el prototipo", "Corregí un bug", "Escribí el guion", "Probé con usuarios"]), horas: Number((1 + rnd() * 4).toFixed(1)) })).filter((e) => e.fecha <= hoy));

  // Estudio es un módulo: su propia acción crea el área y sus tableros
  const estudioNueva = await accion(page, "estudio.crear_estudio", { espacio, nombre: "Estudio", motivo: "datos de muestra" });
  areas.estudio = estudioNueva.area;
  tableros.estudio = (await accion<{ tableros: { tablero: string; nombre: string }[] }>(page, "nucleo.listar_tableros", { area: estudioNueva.area })).tableros;
  const estC = estudioNueva.colecciones as Record<string, string>;
  const mat = await crear(estC.materias!, [["Cálculo", "Prof. Ramírez", 40, 85], ["Historia de México", "Prof. Soto", 60, 92], ["Programación", "Plataforma", 75, 96], ["Inglés", "Academia", 55, 88], ["Estadística", "Prof. Luna", 25, 78]].map(([materia, profesor, avance, calificacion]) => ({ materia, profesor, avance, calificacion })));
  await crear(estC.entregas!, Array.from({ length: 8 }, (_, i) => ({ entrega: ["Tarea de derivadas", "Examen parcial", "Ensayo de la Reforma", "Proyecto final", "Lectura del capítulo 4", "Quiz", "Práctica de laboratorio", "Examen de inglés"][i], materia: mat[i % mat.length], fecha: d(entre(1, 24)), tipo: ["Tarea", "Examen", "Proyecto", "Proyecto", "Lectura", "Tarea", "Tarea", "Examen"][i], hecha: false })));
  await crear(estC.apuntes!, [["Límites y continuidad", 0], ["La Reforma", 3], ["Funciones en Python", 5], ["Present perfect", 8]].map(([titulo, n], i) => ({ titulo, materia: mat[i % mat.length], fecha: d(-(n as number)), resumen: "Resumen corto de la clase" })));
  await crear(estC.sesiones!, Array.from({ length: 44 }, (_, i) => ({ fecha: d(-95 + Math.floor(i * 2.2)), materia: mat[i % mat.length], minutos: entre(25, 120), tema: "Repaso" })).filter((e) => e.fecha <= hoy));

  // Viajes es un módulo: su propia acción crea el área y sus dos tableros
  const viajesNueva = await accion(page, "viajes.crear_viajes", { espacio, nombre: "Viajes", motivo: "datos de muestra" });
  areas.viajes = viajesNueva.area;
  tableros.viajes = (await accion<{ tableros: { tablero: string; nombre: string }[] }>(page, "nucleo.listar_tableros", { area: viajesNueva.area })).tableros;
  const motivoViajes = "datos de muestra";
  for (const [destino, a, b, estado, tipo_destino] of [["Oaxaca", 20, 25, "Planeando", "Pueblo"], ["Playa del Carmen", 70, 76, "Soñado", "Playa"], ["Guadalajara", -40, -37, "Hecho", "Ciudad"]] as const)
    await accion(page, "viajes.definir_viaje", { area: viajesNueva.area, destino, salida: d(a), regreso: d(b), estado, tipo_destino, moneda: "MXN", presupuesto: "12000.00", motivo: motivoViajes });
  for (const [que, n, hora] of [["Llegada y cena", 20, "20:00"], ["Hierve el Agua", 21, "09:00"], ["Mercado 20 de Noviembre", 22, "11:00"], ["Monte Albán", 23, "10:00"], ["Mezcalería", 23, "19:00"], ["Regreso", 25, "17:00"]] as const)
    await accion(page, "viajes.anotar_itinerario", { area: viajesNueva.area, viaje: "Oaxaca", dia: d(n), hora, que, lugar: "Centro", motivo: motivoViajes });
  await accion(page, "viajes.anadir_equipaje", { area: viajesNueva.area, viaje: "Oaxaca", sugerida: true, motivo: motivoViajes });
  await accion(page, "viajes.marcar_equipaje", { area: viajesNueva.area, viaje: "Oaxaca", cosas: ["Cargador del teléfono", "Medicinas personales"], motivo: motivoViajes });
  for (const [concepto, categoria, monto] of [["Vuelo redondo", "Transporte", "3950.00"], ["Tour Hierve el Agua", "Actividades", "1200.00"], ["Comidas", "Comida", "450.00"]] as const)
    await accion(page, "viajes.anotar_gasto", { area: viajesNueva.area, viaje: "Oaxaca", concepto, categoria, monto, fecha: d(-1), motivo: motivoViajes });

  const desC = await desde("deseados", "Por comprar");
  await crear(desC.deseados!, [["Audífonos con cancelación", 2899, 3499, "Tienda en línea", "Alta", false], ["Mochila de viaje", 1299, 0, "Tienda local", "Media", false], ["Libro de cocina", 450, 0, "Librería", "Baja", true], ["Teclado mecánico", 1890, 2400, "Tienda en línea", "Alta", false], ["Silla de oficina", 4200, 0, "Mueblería", "Media", false], ["Lámpara de lectura", 680, 0, "Tienda local", "Baja", false], ["Monitor 27 pulgadas", 5400, 6200, "Tienda en línea", "Alta", false]].map(([cosa, precio, normal, tienda, prioridad, comprado]) => ({ cosa, precio, ...(normal ? { normal } : {}), tienda, prioridad, comprado, revisado: d(-3) })));

  return { hoy, espacio, areas, tableros };
}
