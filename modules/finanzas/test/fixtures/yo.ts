import type { ExportacionYo, FilaYo } from "../../src/migracion.ts";

// Una exportación inventada de «yo» con la forma de la real: cuentas con el saldo fijado a mano (una en dólares, una
// archivada en cero); tarjetas cuya deuda se llama igual o distinto, y una por solicitar sin deuda; un préstamo vivo y uno
// archivado; traspasos con «destino» (uno que dice «entrada» y otro entre monedas); pagos de tarjeta con la categoría
// «pago_deuda» y la deuda en «destino» o solo en el concepto; un traspaso a la misma cuenta; un movimiento archivado; categorías de fábrica, fuera del catálogo y con sinónimos;
// pagos pendientes, pagados y archivados; avisos, notas y una colección sin lógica. Dinero en centavos.

const f = (id: string, datos: Record<string, unknown>, archivado = false, huella: string | null = null): FilaYo => ({ id, datos, archivado, huella });
const mov = (id: string, fecha: string, concepto: string, monto: number, sentido: string, cuenta: string, extra: Record<string, unknown> = {}, archivado = false) =>
  f(id, { concepto, fecha, monto, moneda: "MXN", sentido, categoria: "gasto", cuenta, medio: "debito", traspaso: false, origen: null, aviso: null, destino: null, ...extra }, archivado, `mov|${id}`);

export const yo: ExportacionYo = {
  fecha: "2026-12-13",
  colecciones: {
    categorias: [f("cat1", { clave: "comida", nombre: "Comida", grupo: "Necesidades", tipo: null, necesidad: null, orden: null, oculta: null }), f("cat2", { clave: "música", nombre: "Música", grupo: "Gustos" })],
    cuentas: [
      f("c1", { nombre: "Nómina", banco: "Banco Uno", tipo: "corriente", saldo: 1000000, moneda: "MXN", saldo_al: "2026-11-30", tasa: null }),
      f("c2", { nombre: "Efectivo", banco: null, tipo: "efectivo", saldo: 50000, moneda: "MXN" }),
      f("c3", { nombre: "Ahorro", banco: "Banco Dos", tipo: "ahorro", saldo: 200000, moneda: "MXN", tasa: 10.5, retencion: 0.9, base_dias: 360, tope: 2500000, tasa_excedente: 7, capitaliza: "diario", terminaciones: "1111, 2222" }),
      f("c4", { nombre: "Retiro viejo", tipo: "retiro", saldo: 0, moneda: "MXN" }, true),
      f("c5", { nombre: "Dólares", tipo: "corriente", saldo: 10000, moneda: "USD" }),
    ],
    tarjetas: [
      f("t1", { nombre: "Azul", banco: "Banco Uno", estado: "activa", saldo: 999, limite: 5000000, deuda: "Azul", dia_pago: 25, dia_corte: 5, terminaciones: "4242", red: "Visa" }),
      f("t2", { nombre: "Verde", banco: "Banco Tres", estado: "activa", limite: 1000000, deuda: "Verde Crédito", dia_pago: null, dia_corte: null }),
      f("t3", { nombre: "Nueva", banco: "Banco Cuatro", estado: "por_solicitar", saldo: null, limite: null, deuda: null }),
    ],
    deudas: [
      f("d1", { nombre: "Azul", acreedor: "Banco Uno", principal: 300000, restante: 300000, pago_minimo: 20000, moneda: "MXN", dia_pago: 25, dia_corte: 5, tasa: 45.5 }),
      f("d2", { nombre: "Préstamo auto", acreedor: "Financiera", principal: 2000000, restante: 1200000, pago_minimo: 80000, moneda: "MXN", dia_pago: 10, dia_corte: null, tasa: 12.5 }),
      f("d3", { nombre: "Verde Crédito", acreedor: "Banco Tres", principal: 50000, restante: 50000, moneda: "MXN", dia_pago: 20, dia_corte: 1 }),
      f("d4", { nombre: "Viejo préstamo", acreedor: "Alguien", principal: 10000, restante: 0, moneda: "MXN" }, true),
    ],
    movimientos: [
      mov("m1", "2026-11-10", "Súper", 80000, "salida", "Nómina", { categoria: "comida" }),
      mov("m2", "2026-11-12", "Sueldo", 2000000, "entrada", "Nómina", { categoria: "ingreso", procedencia: "ganado", bruto: 2500000, retencion: 500000, uuid: "0e4c2f6a-1b2c-4d5e-8f90-a1b2c3d4e5f6" }),
      mov("m3", "2026-11-15", "Efectivo del cajero", 150000, "salida", "Nómina", { categoria: "traspaso", traspaso: true, destino: "Efectivo" }),
      mov("m4", "2026-11-20", "Tacos", 25000, "salida", "Efectivo", { categoria: "Comida", medio: "efectivo" }),
      mov("m5", "2026-11-21", "Cargo duplicado", 99900, "salida", "Nómina", {}, true),
      mov("m6", "2026-11-25", "Pago de Azul", 100000, "salida", "Nómina", { categoria: "pago_deuda", destino: "Azul" }),
      mov("m7", "2026-11-26", "Gasolina", 60000, "salida", "Azul", { categoria: "transporte", medio: "credito" }),
      mov("m8", "2026-11-01", "Depósito", 150000, "entrada", "Ahorro", { categoria: "otros" }),
      mov("m9", "2026-11-28", "Intereses", 1234, "entrada", "Ahorro", { categoria: "rendimientos", procedencia: "rendimiento" }),
      mov("m10", "2026-11-29", "Regreso al ahorro", 30000, "entrada", "Efectivo", { categoria: "transferencia_interna", traspaso: true, destino: "Ahorro" }),
      mov("m11", "2026-11-30", "Pago de Verde", 20000, "salida", "Nómina", { categoria: "pago_deuda", destino: "Verde Crédito" }),
      mov("m12", "2026-12-01", "Compra de dólares (llegan US$100.00, TC 17.20)", 172000, "salida", "Nómina", { categoria: "traspaso", traspaso: true, destino: "Dólares" }),
      mov("m13", "2026-12-02", "Reventa", 5000, "entrada", "Efectivo", { categoria: "reventa" }),
      mov("m14", "2026-12-03", "Tienda", 4500, "salida", "Azul", { categoria: "comida", medio: "credito", origen: "telefono", aviso: "x9" }),
      mov("m15", "2026-12-04", "Fantasma", 100, "salida", "No existe"),
      mov("m16", "2026-12-05", "Compra en línea", 12000, "salida", "Verde", { categoria: "compra", medio: "credito", origen: "correo de la tienda" }),
      // capturados a mano en «yo»: un pago sin «destino» que nombra la tarjeta en el concepto y un traspaso a la misma cuenta
      f("m17", { concepto: "Pago tarjeta Verde", fecha: "2026-12-06", monto: 10000, moneda: "MXN", sentido: "salida", categoria: "pago_deuda", cuenta: "Nómina", medio: "debito", traspaso: false }),
      f("m18", { concepto: "Depósito de otra cuenta", fecha: "2026-12-07", monto: 7000, moneda: "MXN", sentido: "entrada", categoria: "transferencia_interna", cuenta: "Ahorro", medio: "debito", traspaso: true, destino: "Ahorro" }),
    ],
    pagos_deuda: [
      f("p1", { deuda: "Azul", fecha: "2026-12-25", monto: 100000, moneda: "MXN", etiqueta: "Azul · diciembre", nota: "", estado: "pendiente" }),
      f("p2", { deuda: "Azul", fecha: "2027-01-25", monto: 50000, moneda: "MXN", etiqueta: "Azul · Compra 2/3", nota: "", estado: "pendiente" }),
      f("p3", { deuda: "Azul", fecha: "2026-11-25", monto: 100000, moneda: "MXN", etiqueta: "Azul · noviembre", nota: "", estado: "pagado" }),
      f("p4", { deuda: "Verde Crédito", fecha: "2026-12-20", monto: 30000, moneda: "MXN", etiqueta: "Verde · diciembre", nota: "", estado: "pendiente" }),
      f("p5", { deuda: "Azul", fecha: "2026-12-25", monto: 7000, moneda: "MXN", etiqueta: "Azul · repetido", nota: "", estado: "pendiente" }, true),
    ],
    metas: [f("g1", { nombre: "Viaje", guardado: 120000, objetivo: 5000000, moneda: "MXN", limite: null, cuenta: null })],
    recurrentes: [f("r1", { nombre: "Luz", monto: 60000, moneda: "MXN", frecuencia: "mensual", dia: 15, siguiente_fecha: "2026-12-15", cuenta: "Azul", medio: "credito", terminacion: null, categoria: "casa", tipo: "gasto", destino: null, estado: "activa", como_cancelar: "En la app del proveedor" }, false, "rec|r1")],
    por_confirmar: [
      f("x1", { concepto: "Tiendita La Esquina", fecha: "2026-12-12", monto: 4500, moneda: "MXN", nota: "Pago con el teléfono." }, false, "pago|abc"),
      f("x2", { concepto: "Cargo raro", fecha: "2026-12-11", monto: null, moneda: "MXN", nota: "Llegó sin monto." }),
      f("x9", { concepto: "Tienda", fecha: "2026-12-03", monto: 4500, moneda: "MXN", nota: "Acomodado." }, true, "pago|def"),
    ],
    notas: [f("n1", { texto: "Revisar el cargo de la luz", clase: "pendiente" }), f("n2", { texto: "Ya no se usa", clase: "observacion" }, true)],
    cobros: [f("k1", { nombre: "Hosting", tipo: "dominio", fecha: "2027-01-10", monto: 20000, moneda: "MXN", detalle: "Anual", destacado: null, estado: "pendiente" }), f("k2", { nombre: "Viejo", tipo: "suscripcion", fecha: "2026-01-10", monto: 9900, moneda: "MXN", detalle: "", destacado: null, estado: "pagado" }, true)],
    billetes: [],
  },
  esquemas: {
    cobros: { campos: { nombre: { tipo: "texto", requerido: true }, tipo: { tipo: "texto" }, fecha: { tipo: "fecha" }, monto: { tipo: "dinero", moneda_en: "moneda" }, moneda: { tipo: "texto" }, detalle: { tipo: "texto" }, destacado: { tipo: "booleano" }, estado: { tipo: "texto" } } },
    billetes: { campos: { valor: { tipo: "dinero", moneda: "MXN" }, cantidad: { tipo: "entero" } } },
  },
  libro: [
    { id: "1", registro: null, cuando: "2026-10-01T12:00:00Z", autor: "yo", accion: "crear", tipo: "coleccion", antes: null, despues: { nombre: "movimientos" }, motivo: "alta del área" },
    { id: "2", registro: "m1", cuando: "2026-11-10T12:00:00Z", autor: "yo", accion: "crear", tipo: "registro", antes: null, despues: { monto: 80000 }, motivo: "gasto" },
    { id: "3", registro: "m5", cuando: "2026-11-21T12:00:00Z", autor: "atajo", accion: "archivar", tipo: "registro", antes: { monto: 99900 }, despues: null, motivo: "estaba repetido" },
    { id: "4", registro: "g1", cuando: "2026-11-30T12:00:00Z", autor: "yo", accion: "cambiar", tipo: "registro", antes: { guardado: 100000 }, despues: { guardado: 120000 }, motivo: "aporte" },
    { id: "5", registro: "p3", cuando: "2026-11-25T12:00:00Z", autor: "yo", accion: "cambiar", tipo: "registro", antes: { estado: "pendiente" }, despues: { estado: "pagado" }, motivo: "pagado" },
  ],
};
