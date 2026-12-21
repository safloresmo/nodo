import { DatabaseSync } from "node:sqlite";

// Una exportación INVENTADA con el esquema real de «yo» (migraciones 0001, 0002, 0010, 0035, 0038 y las tablas
// que el lector nunca debe tocar). Ningún dato es real: todo lo inventa esta prueba.

const DDL = `
CREATE TABLE areas (id TEXT PRIMARY KEY, nombre TEXT NOT NULL, cerrada INTEGER NOT NULL DEFAULT 0, creada TEXT NOT NULL DEFAULT '2026-01-01T00:00:00Z', de TEXT);
CREATE TABLE colecciones (id TEXT PRIMARY KEY, area TEXT NOT NULL, nombre TEXT NOT NULL, esquema TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1, archivado INTEGER NOT NULL DEFAULT 0, UNIQUE (area, nombre));
CREATE TABLE tableros (id TEXT PRIMARY KEY, area TEXT NOT NULL, nombre TEXT NOT NULL, definicion TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1, archivado INTEGER NOT NULL DEFAULT 0, UNIQUE (area, nombre));
CREATE TABLE registros (id TEXT PRIMARY KEY, coleccion TEXT NOT NULL, area TEXT NOT NULL, datos TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1, archivado INTEGER NOT NULL DEFAULT 0, huella TEXT);
CREATE TABLE libro (id INTEGER PRIMARY KEY, cuando TEXT NOT NULL, quien TEXT NOT NULL, area TEXT NOT NULL, tipo TEXT NOT NULL, objeto TEXT NOT NULL, accion TEXT NOT NULL, antes TEXT, despues TEXT, motivo TEXT NOT NULL, deshace INTEGER, lote TEXT, huella TEXT);
CREATE TABLE fotos (fecha TEXT NOT NULL, area TEXT NOT NULL, datos TEXT NOT NULL, PRIMARY KEY (area, fecha));
CREATE TABLE llaves (id INTEGER PRIMARY KEY, nombre TEXT, hash TEXT);
CREATE TABLE permisos (llave INTEGER, area TEXT);
CREATE TABLE personas (id TEXT PRIMARY KEY, nombre TEXT);
CREATE TABLE withings (id INTEGER PRIMARY KEY, token TEXT);
CREATE TABLE fatsecret (id INTEGER PRIMARY KEY, token TEXT);
CREATE TABLE suscripciones (id INTEGER PRIMARY KEY, endpoint TEXT);
CREATE TABLE enlaces (id TEXT PRIMARY KEY, clave TEXT);
CREATE TABLE chat (id INTEGER PRIMARY KEY, token TEXT);
CREATE TABLE gustos (id INTEGER PRIMARY KEY, dato TEXT);
CREATE TABLE fiscales (id INTEGER PRIMARY KEY, dato TEXT);
CREATE TABLE avisos_enviados (id INTEGER PRIMARY KEY, dato TEXT);
CREATE TABLE permisos_personas (id INTEGER PRIMARY KEY, dato TEXT);
CREATE TABLE divisas (id INTEGER PRIMARY KEY CHECK (id = 1), fecha TEXT, tasas TEXT, fuente TEXT, actualizado TEXT);
`;

const T = { tipo: "texto" };
const campos = (c: Record<string, unknown>) => JSON.stringify({ campos: c });

export function crearYoInventado(): DatabaseSync {
  let n = 0;
  const db = new DatabaseSync(":memory:");
  db.exec(DDL);
  const area = (id: string, nombre: string, o: { de?: string; cerrada?: boolean } = {}) => void db.prepare("insert into areas (id, nombre, cerrada, de) values (?, ?, ?, ?)").run(id, nombre, o.cerrada ? 1 : 0, o.de ?? null);
  const col = (a: string, nombre: string, esquema: string, archivada = false) => {
    const id = `c-${a}-${nombre}`;
    db.prepare("insert into colecciones (id, area, nombre, esquema, archivado) values (?, ?, ?, ?, ?)").run(id, a, nombre, esquema, archivada ? 1 : 0);
    return id;
  };
  const reg = (a: string, c: string, datos: unknown, o: { archivado?: boolean; huella?: string } = {}) => {
    const id = `r${++n}`;
    db.prepare("insert into registros (id, coleccion, area, datos, archivado, huella) values (?, ?, ?, ?, ?, ?)").run(id, `c-${a}-${c}`, a, JSON.stringify(datos), o.archivado ? 1 : 0, o.huella ?? null);
    return id;
  };
  const tablero = (a: string, nombre: string, definicion: unknown, archivado = false) => void db.prepare("insert into tableros (id, area, nombre, definicion, archivado) values (?, ?, ?, ?, ?)").run(`t-${a}-${nombre}`, a, nombre, JSON.stringify(definicion), archivado ? 1 : 0);
  const libro = (a: string, tipo: string, objeto: string, accion: string, despues: unknown, quien = "llave de prueba") =>
    void db.prepare("insert into libro (cuando, quien, area, tipo, objeto, accion, antes, despues, motivo) values (?, ?, ?, ?, ?, ?, null, ?, ?)").run("2026-02-03T04:05:06Z", quien, a, tipo, objeto, accion, JSON.stringify(despues), "motivo inventado");

  // Finanzas tiene su propio importador: no debe pasar por aquí
  area("finanzas", "Finanzas");
  col("finanzas", "movimientos", campos({ concepto: T }));
  reg("finanzas", "movimientos", { concepto: "inventado" });

  area("salud", "Salud");
  col("salud", "pesajes", campos({ fecha: { tipo: "fecha", requerido: true }, peso: { tipo: "numero", unidad: "kg", minimo: 20 }, nota: T }));
  col(
    "salud",
    "entrenos",
    campos({
      fecha: { tipo: "fecha", requerido: true },
      tipo: { tipo: "texto", opciones: ["Fuerza", "Cardio"] },
      minutos: { tipo: "entero", unidad: "min" },
      gasto: { tipo: "dinero", moneda: "MXN" },
      "con-guion": T,
      reservado: { tipo: "texto", privado: true },
      fotos: { tipo: "fotos" },
      foto: { tipo: "imagen" },
      liga: { tipo: "enlace" },
      hecho: { tipo: "booleano" },
      etiquetas: { tipo: "lista" },
    }),
  );
  col("salud", "metricas_diarias", campos({ fecha: { tipo: "fecha", requerido: true }, peso: { tipo: "numero" } }));
  col("salud", "notas", campos({ texto: { tipo: "texto", requerido: true }, clase: { tipo: "texto", requerido: true } }));
  const r1 = reg("salud", "pesajes", { fecha: "2026-01-01", peso: 80.5, nota: "inventada" });
  reg("salud", "pesajes", { fecha: "2026-01-08", peso: 79.9 });
  reg("salud", "pesajes", { fecha: "2025-12-25", peso: 81 }, { archivado: true });
  reg("salud", "pesajes", { peso: 78 });
  reg("salud", "entrenos", { fecha: "2026-01-02", tipo: "Fuerza", minutos: 45, gasto: 15050, "con-guion": "a", reservado: "x", fotos: ["https://ejemplo.test/a.jpg", "https://ejemplo.test/b.jpg"], foto: "https://ejemplo.test/c.jpg", liga: "https://ejemplo.test/", hecho: true, etiquetas: ["uno", "dos"], viejo: 3 });
  reg("salud", "entrenos", { fecha: "2026-01-09", tipo: "Cardio", minutos: 30, gasto: 0 });
  reg("salud", "metricas_diarias", { fecha: "2026-01-01", peso: 80.2 }, { huella: "withings|2026-01-01" });
  reg("salud", "metricas_diarias", { fecha: "2026-01-02", peso: 80.1 }, { huella: "apple-health|2026-01-02" });
  reg("salud", "notas", { texto: "una regla inventada", clase: "regla" });
  reg("salud", "notas", { texto: "otra cosa", clase: "rareza" });
  const dosCifras = [
    { coleccion: "entrenos", titulo: "Gastado", operacion: "suma", campo: "gasto" },
    { coleccion: "entrenos", titulo: "Entrenos", operacion: "cuenta" },
  ];
  tablero("salud", "hoy", {
    titulo: "Hoy",
    visible: "siempre",
    bloques: [
      { id: "b1", tipo: "cifra", coleccion: "pesajes", titulo: "Peso", operacion: "ultimo", campo: "peso", orden: "fecha", comparar: true, icono: "bascula" },
      { id: "b2", tipo: "tira", cifras: dosCifras },
      { id: "b3", tipo: "tira", cifras: [{ coleccion: "entrenos", titulo: "Mes", operacion: "suma", campo: "gasto", del_mes: "fecha" }, dosCifras[1]] },
      { id: "b4", tipo: "lista", coleccion: "entrenos", titulo: "Entrenos", campos: ["fecha", "tipo", "minutos"], orden: ["fecha", "tipo"], descendente: true, limite: 8, filtro: { campo: "tipo", igual: "Fuerza" }, anadir: "Agregar" },
      { id: "b5", tipo: "barras", coleccion: "entrenos", titulo: "Por mes", grupo: "fecha", campo: "gasto", por_mes: true },
      { id: "b6", tipo: "barras", coleccion: "entrenos", titulo: "Por tipo", grupo: "tipo" },
      { id: "b7", tipo: "linea", coleccion: "pesajes", titulo: "Peso", fecha: "fecha", campo: "peso", meta: { coleccion: "pesajes", campo: "peso" }, mejor: "baja" },
      { id: "b8", tipo: "progreso", coleccion: "entrenos", titulo: "Avance", nombre: "tipo", actual: "minutos", meta: "minutos" },
      { id: "b9", tipo: "calendario", coleccion: "entrenos", titulo: "Días", fecha: "fecha", mes: true },
      { id: "b10", tipo: "fichas", coleccion: "entrenos", titulo: "Fichas", nombre: "tipo", campos: ["fecha", "minutos"], limite: 6 },
      { id: "b11", tipo: "cifras", cuales: ["gasto"] },
      { id: "b12", tipo: "texto", texto: "un texto fijo" },
      { id: "b13", tipo: "controles", coleccion: "entrenos", afecta: ["b4"], controles: [{ como: "buscar" }] },
      { id: "b14", tipo: "salud", cual: "peso" },
      { id: "b15", tipo: "cifra", coleccion: "pesajes", operacion: "cuenta", cuenta_atras: { campo: "fecha" } },
      { id: "b16", tipo: "lista", coleccion: "pesajes", campos: ["fecha", "peso"], filtro: { campo: "nota", distinto: "x" }, desde_hoy: "fecha" },
      { id: "b17", tipo: "lista", coleccion: "nadie", campos: ["x"] },
    ],
  });
  libro("salud", "area", "salud", "crear", { nombre: "Salud" });
  libro("salud", "coleccion", "c-salud-pesajes", "crear", { nombre: "pesajes" });
  libro("salud", "registro", r1, "crear", { fecha: "2026-01-01", peso: 80.5 });
  libro("salud", "registro", "r-que-ya-no-esta", "archivar", null);
  libro("salud", "tablero", "t-salud-hoy", "crear", { titulo: "Hoy" });
  db.prepare("insert into fotos (fecha, area, datos) values ('2026-01-01', 'salud', '{}'), ('2026-01-02', 'salud', '{}')").run();

  area("casa", "Casa", { cerrada: true });
  col("casa", "miembros", campos({ nombre: { tipo: "texto", requerido: true }, mostrar: T }));
  col("casa", "gastos", campos({ concepto: { tipo: "texto", requerido: true }, monto: { tipo: "dinero", moneda_en: "moneda" }, moneda: T, ticket: { tipo: "lista", renglones: true }, reparto: { tipo: "lista", pesos: true } }));
  col("casa", "viajes_gasto", campos({ monto: { tipo: "dinero", moneda: "EUR" } }));
  col("casa", "lugares", campos({ nombre: { tipo: "texto", requerido: true }, lat: { tipo: "numero" }, lng: { tipo: "numero" } }));
  col("casa", "dolares", campos({ monto: { tipo: "dinero", moneda_en: "moneda" }, moneda: T }));
  reg("casa", "miembros", { nombre: "ana", mostrar: "Ana" });
  reg("casa", "gastos", { concepto: "leche", monto: 4550, moneda: "MXN", ticket: ["Leche:45.50:ana"], reparto: ["ana:2", "lily:1"] });
  reg("casa", "gastos", { concepto: "pan", monto: 1000, moneda: "USD" });
  reg("casa", "viajes_gasto", { monto: 12345 });
  reg("casa", "lugares", { nombre: "casa uno", lat: 19.4, lng: -99.1 });
  reg("casa", "dolares", { monto: 500, moneda: "CHF" });
  tablero("casa", "mapa", {
    titulo: "Mapa",
    bloques: [
      { id: "m1", tipo: "mapa", coleccion: "lugares", titulo: "Lugares", lat: "lat", lng: "lng", nombre: "nombre" },
      { id: "m2", tipo: "saldos", titulo: "Saldos", miembros: "miembros", gastos: "gastos" },
      { id: "m3", tipo: "quehaceres", titulo: "Quehaceres" },
      { id: "m4", tipo: "lista", coleccion: "pesajes", area: "salud", campos: ["fecha"], limite: 5 },
      { id: "m5", tipo: "lista", coleccion: "pesajes", area: "finanzas", campos: ["fecha"] },
    ],
  });
  tablero("casa", "solo-chat", { titulo: "Chat", bloques: [{ id: "c1", tipo: "chat" }] });
  tablero("casa", "viejo", { titulo: "Viejo", bloques: [{ id: "v1", tipo: "lista", coleccion: "miembros", campos: ["nombre"] }] }, true);

  area("proyectos", "Proyectos");
  col("proyectos", "mi-lista", campos({ titulo: { tipo: "texto", requerido: true }, vence: { tipo: "fecha" } }), true);
  reg("proyectos", "mi-lista", { titulo: "uno", vence: "2026-03-01" });
  reg("proyectos", "mi-lista", { titulo: "dos" }, { archivado: true });

  area("lectura", "Lectura");
  area("diario", "Diario personal", { de: "ana" });
  col("diario", "entradas", campos({ texto: T }));
  reg("diario", "entradas", { texto: "no debe pasar" });

  // los datos de las tablas prohibidas existen en la base de prueba y no deben aparecer en ninguna consulta
  db.prepare("insert into llaves (nombre, hash) values ('llave inventada', 'hash-inventado')").run();
  return db;
}
