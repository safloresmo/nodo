import assert from "node:assert/strict";
import { test } from "node:test";
import { type Source, computeBlock, validateDashboard } from "@nodo/blocks";
import { avisosDeseados } from "../src/avisos.ts";
import { colecciones } from "../src/esquema.ts";
import { type Fila, desdeFilas } from "../src/leer.ts";
import { calcularResumen, enPesos, paraBloques } from "../src/resumen.ts";
import plantilla from "../../nucleo/src/plantillas/catalogo/deseados.ts";
import { DE_PLANTILLA, tablerosDeseados } from "../src/tableros.ts";

// Los tableros y el resumen sin base: datos inventados con cifras hechas a mano, en centavos. Hoy es 2026-12-16.
const HOY = "2026-12-16";
const ids = Object.fromEntries(Object.keys(colecciones).map((k, i) => [k, `00000000-0000-7000-8000-00000000000${i + 1}`]));
const fila = (clave: string, id: string, data: Record<string, unknown>): Fila => ({ id, collection_id: ids[clave]!, version: 1, data, created_at: new Date("2026-10-01T12:00:00Z") });
const deseo = (id: string, data: Record<string, unknown>) => fila("deseados", id, { moneda: "MXN", estado: "Deseado", comprado: false, ...data });
const visto = (id: string, deseado: string, fecha: string, precio: number, tienda = "Tienda A") => fila("precios", id, { deseado, fecha, precio, moneda: "MXN", tienda });

const filas: Fila[] = [
  deseo("audifonos", { cosa: "Audífonos", precio: 289_900, normal: 349_900, prioridad: "Alta", revisado: "2026-12-13", ahorrado: 100_000, tienda: "Tienda A", para: "Mí", enlace: "https://tienda.example/audifonos" }),
  deseo("mochila", { cosa: "Mochila", precio: 129_900, prioridad: "Media", revisado: "2026-11-01", cuando: "2026-12-17", para: "Viaje" }),
  deseo("libro", { cosa: "Libro", precio: 45_000, prioridad: "Media", estado: "Apartado", ahorrado: 45_000, revisado: "2026-12-10" }),
  deseo("teclado", { cosa: "Teclado", prioridad: "Baja" }),
  deseo("lampara", { cosa: "Lámpara", precio: 60_000, prioridad: "Baja", revisado: "2026-12-14" }),
  deseo("cafetera", { cosa: "Cafetera", precio: 80_000, prioridad: "Alta", estado: "Comprado", comprado: true, precio_pagado: 75_000, comprado_el: "2026-12-05" }),
  deseo("reloj", { cosa: "Reloj", precio: 500_000, prioridad: "Alta", estado: "Descartado" }),
  deseo("monitor", { cosa: "Monitor", precio: 30_000, moneda: "USD", prioridad: "Media", revisado: "2026-12-15" }),
  visto("v1", "audifonos", "2026-11-20", 330_000),
  visto("v2", "audifonos", "2026-12-01", 310_000),
  visto("v3", "audifonos", "2026-12-13", 289_900),
  visto("v4", "mochila", "2026-10-01", 120_000),
  visto("v5", "mochila", "2026-11-01", 129_900),
  fila("presupuestos", "pr1", { desde: "2026-06-01", monto: 100_000, moneda: "MXN" }),
  fila("presupuestos", "pr2", { desde: "2026-12-01", monto: 150_000, moneda: "MXN" }),
];
const datos = desdeFilas("area", ids, filas);

test("el resumen en centavos: lo pendiente por prioridad, lo que bajó, lo que falta ahorrar y el presupuesto", () => {
  const r = calcularResumen(datos, HOY);
  assert.equal(r.moneda_principal, "MXN");
  // 289,900 + 129,900 + 45,000 + 60,000; el teclado aún sin precio
  assert.deepEqual([r.pendientes.MXN!.n, r.pendientes.MXN!.total, r.pendientes.MXN!.sin_precio], [5, 524_800, 1]);
  assert.deepEqual(r.pendientes.MXN!.por_prioridad.map((p) => [p.prioridad, p.total]), [["Alta", 289_900], ["Media", 174_900], ["Baja", 60_000]]);
  assert.deepEqual(r.pendientes.USD!.total, 30_000);
  // lo más querido primero; a igual prioridad cada moneda por separado, y en ella lo más barato (el teclado, sin precio, al final)
  assert.deepEqual(r.deseados.map((d) => d.cosa), ["Audífonos", "Libro", "Mochila", "Monitor", "Lámpara", "Teclado"]);
  const audifonos = r.deseados.find((d) => d.cosa === "Audífonos")!;
  assert.deepEqual([audifonos.descuento, audifonos.falta, audifonos.ahorrado, audifonos.precio_sin_confirmar], [17.1, 189_900, 100_000, false]);
  assert.deepEqual(r.sin_confirmar.map((s) => [s.cosa, s.dias]), [["Mochila", 45]]);
  assert.deepEqual(r.bajadas.map((b) => [b.cosa, b.antes, b.ahora, b.pct, b.minimo_historico]), [["Audífonos", 310_000, 289_900, 6.5, true]]);
  const a = r.ahorro.MXN!;
  assert.deepEqual([a.total, a.ahorrado, a.falta], [524_800, 145_000, 379_800]);
  assert.deepEqual(a.presupuesto, { mensual: 150_000, gastado_mes: 75_000, restante_mes: 75_000, meses_para_cubrir: 3, cabe_este_mes: ["Lámpara"] });
  assert.equal(r.comprados_este_mes, 1);
});

test("los montos salen en pesos exactos y el enlace llega como texto", () => {
  const r = enPesos(calcularResumen(datos, HOY)) as any;
  assert.equal(r.pendientes.MXN.total, "5248.00");
  assert.equal(r.ahorro.MXN.presupuesto.restante_mes, "750.00");
  assert.equal(r.bajadas[0].baja, "201.00");
  const audifonos = r.deseados.find((d: any) => d.cosa === "Audífonos");
  assert.deepEqual([audifonos.precio, audifonos.normal, audifonos.enlace], ["2899.00", "3499.00", "https://tienda.example/audifonos"]);
  // lo que no es dinero no se toca
  assert.equal(r.pendientes.MXN.n, 5);
});

test("los cuatro tableros son válidos y cada bloque se calcula sin error, con los doce tipos de bloque", () => {
  const resumenes = paraBloques(calcularResumen(datos, HOY), datos);
  const nombres: Record<string, string> = Object.fromEntries(datos.deseados.map((d) => [d.id, d.d.cosa]));
  const fuentes = (c: string): Source | undefined => {
    const clave = Object.keys(ids).find((k) => ids[k] === c);
    if (!clave) return undefined;
    return { esquema: { campos: colecciones[clave]!.campos, orden: Object.keys(colecciones[clave]!.campos) }, etiquetas: nombres, registros: filas.filter((f) => f.collection_id === c).map((f) => ({ id: f.id, version: f.version, datos: f.data, creado: f.created_at.toISOString() })) };
  };
  const tableros = tablerosDeseados(ids);
  assert.equal(tableros.length, 4);
  const tipos = new Set<string>();
  for (const t of tableros) {
    for (const b of validateDashboard(t.definicion).bloques) {
      tipos.add(b.tipo);
      const d = computeBlock(b, fuentes, HOY, resumenes);
      assert.equal(d.estado, "ok", `${t.nombre} / ${b.id}: ${JSON.stringify(d)}`);
    }
  }
  assert.deepEqual([...tipos].sort(), ["barras", "calendario", "cifra", "comparacion", "composicion", "galeria", "linea", "lista", "mapa", "progreso"]);
});

test("la hoja principal y las gráficas dicen lo que cuesta, lo que falta y lo que cabe", () => {
  const resumenes = paraBloques(calcularResumen(datos, HOY), datos);
  const [hoy, ahorro] = tablerosDeseados(ids);
  const bloque = (t: typeof hoy, id: string) => computeBlock(validateDashboard(t!.definicion).bloques.find((b) => b.id === id)!, () => undefined, HOY, resumenes) as any;
  assert.deepEqual(bloque(hoy, "prioridad").barras.map((b: any) => [b.etiqueta, b.valor]), [["Alta", 289_900], ["Media", 174_900], ["Baja", 60_000]]);
  assert.equal(bloque(hoy, "confirmar").filas.length, 1);
  assert.equal(bloque(ahorro, "restante").valor, 75_000);
  assert.deepEqual(bloque(ahorro, "cabe").filas.map((f: any) => [f.valores.cosa, f.valores.falta]), [["Lámpara", 60_000]]);
  // el libro ya tiene todo apartado: 45,000 de 45,000
  const progreso = bloque(ahorro, "progreso");
  assert.deepEqual(progreso.filas.find((f: any) => f.etiqueta === "Libro"), { etiqueta: "Libro", valor: 45_000, meta: 45_000 });
  assert.equal(progreso.valor, 145_000);
  assert.equal(progreso.meta, 524_800);
});

// una transacción de mentira: devuelve las colecciones y las filas de arriba
const tx = { query: async (texto: string) => ({ rows: texto.includes("from collections") ? Object.entries(ids).map(([key, id]) => ({ key, id })) : filas }) } as any;
const avisos = (hoy: string) => avisosDeseados.hoy({ tx, userId: "u", area: "area", hoy });

test("avisos: lo que bajó de precio esta semana y lo que se quiere para hoy o mañana, con su monto", async () => {
  const p = await avisos(HOY);
  assert.deepEqual(p.map((x) => [x.tipo, x.fecha, x.texto, x.monto]), [["deseado_baja", "2026-12-13", "Audífonos", "$2,899.00"], ["deseado_cuando", "2026-12-17", "Mochila", "$1,299.00"]]);
  // pasada la semana, la baja ya no es noticia
  assert.deepEqual((await avisos("2026-12-25")).filter((x) => x.tipo === "deseado_baja"), []);
});

test("la plantilla de Por comprar no repite: una lista «Por comprar», una sola gráfica de barras y el total una vez", () => {
  const bloques = plantilla.tableros![0]!.bloques;
  assert.deepEqual(bloques.map((b) => b.id), ["costaria", "caros", "todo"]);
  assert.equal(bloques.filter((b) => b.tipo === "barras").length, 1);
  assert.deepEqual(bloques.filter((b) => b.tipo === "lista").map((b) => (b.opciones as { titulo: string }).titulo), ["Por comprar"]);
  assert.equal(bloques.filter((b) => b.tipo === "composicion").length, 0);
  // y las áreas que ya la tienen sin tocar siguen reconociéndose, la de antes y la de ahora
  assert.deepEqual(DE_PLANTILLA["Por comprar"], [["costaria", "alta", "caros", "tiendas", "todo"], bloques.map((b) => b.id)]);
});
