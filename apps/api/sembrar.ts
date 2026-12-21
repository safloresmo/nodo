// Solo para desarrollo: deja una cuenta de demostración con datos inventados en una instancia ya levantada.
// Habla únicamente por HTTP, como cualquier cliente: NODO_URL=http://localhost:3000 node sembrar.ts
// Se puede repetir: lo que ya existe no se vuelve a crear.

const base = (process.env.NODO_URL ?? "http://localhost:3000").replace(/\/$/, "");
const invitacion = process.env.NODO_INVITACION ?? "desarrollo";
const cuenta = { email: "demo@ejemplo.test", username: "demo", name: "Demo", password: "una-clave-larga-de-prueba" };

let cookie = "";
const cabeceras = (extra: Record<string, string> = {}) => ({ "content-type": "application/json", origin: base, ...(cookie ? { cookie } : {}), ...extra });

async function auth(ruta: string, cuerpo: unknown, extra: Record<string, string> = {}): Promise<Response> {
  const res = await fetch(`${base}/api/auth/${ruta}`, { method: "POST", headers: cabeceras(extra), body: JSON.stringify(cuerpo) });
  const nuevas = res.headers.getSetCookie().map((c) => c.split(";")[0]!);
  if (res.ok && nuevas.length) cookie = nuevas.join("; ");
  return res;
}

async function accion<T = any>(id: string, entrada: unknown = {}): Promise<T> {
  const res = await fetch(`${base}/api/v1/acciones/${id}`, { method: "POST", headers: cabeceras(), body: JSON.stringify(entrada) });
  const cuerpo = await res.json();
  if (!res.ok) throw new Error(`${id}: ${cuerpo.mensaje ?? res.status} ${JSON.stringify(cuerpo.detalle ?? "")}`);
  return cuerpo as T;
}

// registro con el código de invitación; si la cuenta ya existe, se inicia sesión
const alta = await auth("sign-up/email", cuenta, { "x-nodo-invitacion": invitacion });
if (!alta.ok) {
  const entrada = await auth("sign-in/email", { email: cuenta.email, password: cuenta.password });
  if (!entrada.ok) throw new Error(`no se pudo registrar ni iniciar sesión: ${alta.status} ${await alta.text()}`);
  console.log("la cuenta de demostración ya existía: se usa tal cual");
}

const MOTIVO = "datos de demostración";
const { espacios } = await accion("nucleo.listar_espacios");
const espacio: string = espacios.find((e: any) => e.tipo === "personal").espacio;

async function area(nombre: string, modulo: string): Promise<string> {
  const { areas } = await accion("nucleo.listar_areas");
  const hecha = areas.find((a: any) => a.nombre === nombre && a.espacio === espacio);
  if (hecha) return hecha.area;
  return (await accion("nucleo.crear_area", { espacio, nombre, modulo, motivo: MOTIVO })).area;
}

async function coleccion(areaId: string, clave: string, nombre: string, campos: unknown): Promise<string> {
  const { areas } = await accion("nucleo.listar_areas");
  const hecha = areas.find((a: any) => a.area === areaId).colecciones.find((c: any) => c.clave === clave);
  if (hecha) return hecha.coleccion;
  return (await accion("nucleo.crear_coleccion", { area: areaId, clave, nombre, campos, motivo: MOTIVO })).coleccion;
}

async function tablero(areaId: string, nombre: string, definicion: unknown): Promise<void> {
  const { tableros } = await accion("nucleo.listar_tableros", { area: areaId });
  if (tableros.some((t: any) => t.nombre === nombre)) return;
  await accion("nucleo.crear_tablero", { area: areaId, nombre, definicion, motivo: MOTIVO });
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
const haceDias = (n: number) => iso(new Date(Date.now() - n * 86_400_000));
const hoy = iso(new Date());
const inicioDeMes = `${hoy.slice(0, 7)}-01`;

// Finanzas
const finanzas = await area("Finanzas", "finanzas");
const movimientos = await coleccion(finanzas, "movimientos", "Movimientos", {
  concepto: { tipo: "texto", etiqueta: "Concepto", requerido: true },
  monto: { tipo: "dinero", etiqueta: "Monto", moneda: "MXN", requerido: true },
  fecha: { tipo: "fecha", etiqueta: "Fecha", requerido: true },
  categoria: { tipo: "texto", etiqueta: "Categoría", opciones: ["Comida", "Transporte", "Ocio", "Casa", "Salud"], requerido: true },
});

// [días atrás, concepto, categoría, pesos]
const gastos: [number, string, string, string][] = [
  [0, "Tacos", "Comida", "120.00"],
  [0, "Cine", "Ocio", "260.00"],
  [1, "Súper", "Comida", "800.00"],
  [2, "Gasolina", "Transporte", "420.00"],
  [2, "Farmacia", "Salud", "186.00"],
  [3, "Café", "Comida", "65.00"],
  [3, "Suscripción de música", "Ocio", "129.00"],
  [4, "Internet", "Casa", "549.00"],
  [5, "Taxi", "Transporte", "98.00"],
  [5, "Concierto", "Ocio", "650.00"],
  [6, "Súper", "Comida", "650.00"],
  [8, "Gasolina", "Transporte", "400.00"],
  [9, "Ferretería", "Casa", "230.00"],
  [10, "Comida con amigos", "Comida", "385.00"],
  [12, "Videojuego", "Ocio", "499.00"],
  [13, "Consulta", "Salud", "700.00"],
  [15, "Súper", "Comida", "900.00"],
  [16, "Transporte público", "Transporte", "150.00"],
  [18, "Luz", "Casa", "420.00"],
  [20, "Desayuno", "Comida", "140.00"],
  [22, "Libros", "Ocio", "360.00"],
  [24, "Súper", "Comida", "770.00"],
  [27, "Gasolina", "Transporte", "410.00"],
  [30, "Agua", "Casa", "180.00"],
  [33, "Cena", "Comida", "320.00"],
];
for (const [i, [dias, concepto, categoria, monto]] of gastos.entries()) {
  await accion("nucleo.crear_registro", {
    coleccion: movimientos,
    datos: { concepto, monto, fecha: haceDias(dias), categoria },
    unidad: "pesos",
    huella: `demo|movimientos|${i}`,
    motivo: MOTIVO,
  });
}

const delMes = [{ campo: "fecha", op: "desde", valor: inicioDeMes }];
await tablero(finanzas, "Hoy", {
  bloques: [
    {
      id: "resumen",
      tipo: "tira",
      ancho: 12,
      opciones: {
        cifras: [
          { titulo: "Gastado en el mes", coleccion: movimientos, operacion: "suma", campo: "monto", filtro: delMes },
          { titulo: "Movimientos del mes", coleccion: movimientos, operacion: "cuenta", filtro: delMes },
          { titulo: "Promedio por movimiento", coleccion: movimientos, operacion: "promedio", campo: "monto", filtro: delMes },
        ],
      },
    },
    { id: "ultimos", tipo: "lista", ancho: 7, opciones: { titulo: "Últimos movimientos", coleccion: movimientos, campos: ["concepto", "fecha", "categoria", "monto"], orden: { campo: "fecha", sentido: "desc" }, limite: 8 } },
    { id: "categorias", tipo: "barras", ancho: 5, opciones: { titulo: "Gasto por categoría", coleccion: movimientos, agrupar_por: { campo: "categoria" }, operacion: "suma", campo_valor: "monto" } },
    { id: "semanas", tipo: "linea", ancho: 7, opciones: { titulo: "Gasto por semana", coleccion: movimientos, campo_fecha: "fecha", campo_valor: "monto", operacion: "suma", agrupar: "semana", meta: 250000 } },
    { id: "ocio", tipo: "progreso", ancho: 5, opciones: { titulo: "Ocio del mes", coleccion: movimientos, operacion: "suma", campo: "monto", meta: 80000, filtro: [...delMes, { campo: "categoria", op: "igual", valor: "Ocio" }] } },
    { id: "calendario", tipo: "calendario", ancho: 12, opciones: { titulo: "Cuándo gastaste", coleccion: movimientos, campo_fecha: "fecha", campo_titulo: "concepto", vista: "mes" } },
  ],
  orden_movil: ["resumen", "ocio", "ultimos", "categorias", "semanas", "calendario"],
});

// Casa
const casa = await area("Casa", "casa");
const super_ = await coleccion(casa, "super", "Súper", {
  cosa: { tipo: "texto", etiqueta: "Cosa", requerido: true },
  comprado: { tipo: "booleano", etiqueta: "Comprado" },
});
const compras: [string, boolean][] = [["Huevo", true], ["Tortillas", false], ["Jabón para trastes", false], ["Café", false], ["Papel de baño", false], ["Jitomate", true], ["Limones", false], ["Pilas AA", false]];
for (const [i, [cosa, comprado]] of compras.entries()) {
  await accion("nucleo.crear_registro", { coleccion: super_, datos: { cosa, comprado }, huella: `demo|super|${i}`, motivo: MOTIVO });
}
await tablero(casa, "Hoy", {
  bloques: [
    { id: "lista-super", tipo: "lista", ancho: 5, opciones: { titulo: "Lista del súper", coleccion: super_, campos: ["cosa", "comprado"], limite: 20 } },
    { id: "fichas-super", tipo: "fichas", ancho: 7, opciones: { titulo: "Por comprar", coleccion: super_, campo_titulo: "cosa", campos: ["comprado"], filtro: [{ campo: "comprado", op: "igual", valor: false }], limite: 12 } },
  ],
});

console.log(`listo: ${cuenta.email} / ${cuenta.username} / ${cuenta.password}`);
