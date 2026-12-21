import assert from "node:assert/strict";
import { test } from "node:test";
import { validateRecord } from "@nodo/core";
import { leerExportacion } from "../src/lector.ts";
import { agruparAvisos, informeDelPlan } from "../src/informe.ts";
import { type Plan, calcularTableros, datosDelPlan, huellaDe, moduloDe, planDeImportacion, sumaDeControl } from "../src/plan.ts";
import { crearYoInventado } from "./fixtures/yo-inventado.ts";

const exportacion = () => leerExportacion(crearYoInventado(), { hoy: "2026-12-13" });
const plan: Plan = planDeImportacion(exportacion());
const area = (id: string) => plan.areas.find((a) => a.ref === id)!;
const col = (a: string, clave: string) => area(a).colecciones.find((c) => c.clave === clave)!;
const avisos = (codigo: string) => plan.avisos.filter((a) => a.codigo === codigo);

test("cada área de «yo» es un área nueva, con el módulo de su plantilla si coincide", () => {
  assert.deepEqual(plan.areas.map((a) => [a.ref, a.modulo]), [["salud", "salud"], ["casa", "casa"], ["proyectos", "proyectos"], ["lectura", "libre"]]);
  assert.equal(moduloDe("Diseño personal"), "libre");
  assert.equal(moduloDe("  Estudio "), "estudio");
});

test("los tipos de campo pasan a los de Nodo y lo que no cabe se conserva con aviso", () => {
  const c = col("salud", "entrenos").esquema.campos;
  assert.deepEqual(Object.keys(c), ["fecha", "tipo", "minutos", "gasto", "con_guion", "reservado", "fotos", "foto", "liga", "hecho", "etiquetas", "viejo"]);
  assert.deepEqual([c.fecha!.tipo, c.minutos!.tipo, c.gasto!.tipo, c.fotos!.tipo, c.foto!.tipo, c.liga!.tipo, c.hecho!.tipo, c.etiquetas!.tipo], ["fecha", "entero", "dinero", "texto", "enlace", "enlace", "booleano", "lista"]);
  assert.equal(c.gasto!.moneda, "MXN");
  assert.equal(c.minutos!.etiqueta, "Minutos (min)");
  assert.deepEqual(c.tipo!.opciones, ["Fuerza", "Cardio"]);
  // un dato fuera del esquema queda en un campo oculto
  assert.equal(c.viejo!.oculto, true);
  assert.equal(avisos("campo_privado")[0]!.donde, "salud.entrenos.reservado");
  assert.equal(avisos("tipo_aproximado").length, 2);
});

test("la moneda que Nodo no maneja pasa a centavos enteros con la moneda en la etiqueta", () => {
  assert.equal(col("casa", "viajes_gasto").esquema.campos.monto!.tipo, "entero");
  assert.match(col("casa", "viajes_gasto").esquema.campos.monto!.etiqueta!, /centavos EUR/);
  assert.equal(col("casa", "dolares").esquema.campos.monto!.tipo, "entero");
  // con pesos y dólares en moneda_en sigue siendo dinero y apunta a su campo
  const g = col("casa", "gastos").esquema.campos;
  assert.equal(g.monto!.tipo, "dinero");
  assert.equal(g.monto!.moneda_en, "moneda");
  assert.equal(avisos("lista_con_formato").length, 2);
});

test("los registros se traducen, se validan con el validador de Nodo y los archivados siguen archivados", () => {
  const e = col("salud", "entrenos");
  const primero = e.registros[0]!;
  assert.equal(primero.datos.fotos, "https://ejemplo.test/a.jpg\nhttps://ejemplo.test/b.jpg");
  assert.equal(primero.datos.gasto, 15050);
  assert.equal(primero.datos.con_guion, "a");
  assert.equal(primero.datos.viejo, 3);
  assert.equal(validateRecord(e.esquema, primero.datos, { create: true, unit: "centavos" }).ok, true);
  const p = col("salud", "pesajes");
  assert.deepEqual([p.registros.length, p.registros.filter((r) => r.archivado).length], [4, 1]);
  // el registro sin fecha entra: la fecha dejó de ser requerida (con aviso) en vez de perder el registro
  assert.equal(p.esquema.campos.fecha!.requerido, undefined);
  assert.equal(avisos("campo_aflojado")[0]!.donde, "salud.pesajes.fecha");
  assert.equal(plan.areas.flatMap((a) => a.colecciones).flatMap((c) => c.rechazados).length, 0);
  assert.equal(col("proyectos", "mi_lista").archivadaEnYo, true);
});

test("las notas llegan a la colección «notas» del área, con su clase", () => {
  const n = col("salud", "notas");
  assert.equal(n.existente, true);
  // corregida: la «regla» de un archivo ajeno ya no entra como regla (solo una persona las escribe); entra como propuesta y se avisa
  assert.deepEqual(n.registros.map((r) => r.datos.clase), ["propuesta", "observacion"]);
  assert.equal(avisos("clase_de_nota_cambiada").length, 1);
  assert.equal(avisos("regla_importada_como_propuesta").length, 1);
});

test("un registro que Nodo no acepta se cuenta por campo, sin su valor", () => {
  const e = exportacion();
  e.areas[0]!.colecciones[0]!.registros.push({ id: "malo", datos: { fecha: "2026-02-31", peso: 70 }, archivado: false, huella: null });
  const p = planDeImportacion(e);
  assert.deepEqual(p.areas[0]!.colecciones[0]!.rechazados, [{ campo: "fecha", n: 1 }]);
  assert.deepEqual(p.avisos.filter((a) => a.codigo === "registros_rechazados").map((a) => [a.donde, a.detalle]), [["salud.pesajes.fecha", "1"]]);
});

test("los bloques pasan al catálogo de Nodo y lo que no tiene equivalente se avisa", () => {
  const tipos = area("salud").tableros[0]!.bloques.map((b) => `${b.tipo}:${b.id}`);
  assert.deepEqual(tipos, ["cifra:b1", "tira:b2", "comparacion:b3a", "cifra:b3b", "lista:b4", "barras:b5", "barras:b6", "linea:b7", "progreso:b8", "calendario:b9", "fichas:b10", "lista:b16"]);
  const b = (id: string) => area("salud").tableros[0]!.bloques.find((x) => x.id === id)!.opciones;
  assert.deepEqual(b("b5").agrupar_por, { campo_fecha: "fecha", periodo: "mes" });
  assert.deepEqual(b("b4").filtro, [{ campo: "tipo", op: "igual", valor: "Fuerza" }]);
  assert.deepEqual(b("b4").orden, { campo: "fecha", sentido: "desc" });
  assert.deepEqual(b("b16").filtro, [{ campo: "fecha", op: "desde", valor: "hoy" }]);
  assert.equal(b("b8").campo_valor, "minutos");
  const descartados = avisos("bloque_descartado").map((a) => a.detalle);
  for (const quiero of ["cifras: sin_equivalente", "texto: sin_datos_que_mostrar", "controles: sin_datos_que_mostrar", "salud: sin_equivalente", "cifra: cifra_calculada cuenta_atras"]) assert.ok(descartados.includes(quiero), quiero);
  // el mapa de lugares de «yo» llega como lista de lugares con sus coordenadas; no es el «mapa» de Nodo
  const casa = area("casa").tableros[0]!.bloques;
  assert.deepEqual([casa[0]!.tipo, casa[0]!.opciones.campos], ["lista", ["nombre", "lat", "lng"]]);
  assert.equal(casa.length, 3);
  assert.equal(area("casa").tablerosFuera.archivados, 1);
  assert.equal(area("casa").tablerosFuera.vacios, 1);
});

test("un bloque puede leer otra área ya importada, y una que no se importa lo descarta", () => {
  const otra = area("casa").tableros[0]!.bloques.find((b) => b.id === "m4")!;
  assert.equal(otra.opciones.coleccion, "@salud/pesajes");
  assert.ok(avisos("bloque_descartado").some((a) => a.donde === "casa/tablero 1/m5"));
});

test("los tableros de la importación validan y cada bloque se calcula sin error con los datos del plan", () => {
  const r = calcularTableros(plan.areas.flatMap((a) => a.tableros.map((t) => ({ donde: `${a.ref}/${t.ref}`, bloques: t.bloques }))), datosDelPlan(plan), "2026-12-13");
  assert.deepEqual(r.errores, []);
  assert.equal(r.bloques, 15);
});

test("la suma de control no depende del orden ni de los ids, y cambia si cambia un dato o un estado", () => {
  const filas = col("salud", "pesajes").registros.map((r) => ({ datos: r.datos, archivado: r.archivado }));
  assert.equal(sumaDeControl(filas), sumaDeControl([...filas].reverse()));
  assert.notEqual(sumaDeControl(filas), sumaDeControl(filas.map((f, i) => (i === 0 ? { ...f, archivado: true } : f))));
  assert.notEqual(sumaDeControl(filas), sumaDeControl(filas.map((f, i) => (i === 0 ? { ...f, datos: { ...f.datos, peso: 1 } } : f))));
});

test("la huella es yo|registros|<id>, o la original si se pide y viene de una fuente externa", () => {
  assert.equal(huellaDe("r9", "withings|2026-01-01", {}), "yo|registros|r9");
  assert.equal(huellaDe("r9", "withings|2026-01-01", { huellasOriginales: true }), "withings|2026-01-01");
  assert.equal(huellaDe("r9", "pago|x", { huellasOriginales: true }), "yo|registros|r9");
  assert.equal(huellaDe("r9", null, { huellasOriginales: true }), "yo|registros|r9");
});

test("el informe del plan es anónimo: no trae ningún valor de los datos", () => {
  const texto = informeDelPlan(plan).join("\n");
  for (const valor of ["inventada", "ana", "leche", "casa uno", "ejemplo.test", "una regla"]) assert.ok(!new RegExp(`\\b${valor}\\b`, "i").test(texto.replace(/área casa|casa\./g, "")), valor);
  assert.match(texto, /área salud → salud: 4 colecciones, 9\+1 registros/);
  assert.ok(agruparAvisos(plan.avisos).length > 10);
});

test("un tablero que lee más colecciones de las que Nodo admite se reparte en varios, y cada parte cabe", () => {
  const e = exportacion();
  const colecciones = Array.from({ length: 15 }, (_, i) => ({ id: `c${i}`, nombre: `lista${i}`, esquema: { campos: { nombre: { tipo: "texto" } } }, archivada: false, registros: [{ id: `r${i}`, datos: { nombre: "uno" }, archivado: false, huella: null }] }));
  e.areas.push({ id: "ancha", nombre: "Ancha", cerrada: false, colecciones, libro: [], fotos: 0, tableros: [{ id: "t1", nombre: "Todo", archivado: false, definicion: { titulo: "Todo", bloques: colecciones.map((c, i) => ({ id: `b${i}`, tipo: "lista", coleccion: c.nombre, campos: ["nombre"] })) } }] });
  const p = planDeImportacion(e);
  const a = p.areas.find((x) => x.ref === "ancha")!;
  assert.deepEqual(a.tableros.map((t) => [t.nombre, t.bloques.length]), [["Todo", 12], ["Todo (2)", 3]]);
  assert.deepEqual(p.avisos.filter((x) => x.codigo === "tablero_repartido").map((x) => [x.donde, x.detalle]), [["ancha/tablero 1", "2"]]);
  const r = calcularTableros(a.tableros.map((t) => ({ donde: `ancha/${t.ref}`, bloques: t.bloques })), datosDelPlan(p), "2026-12-13");
  assert.deepEqual(r.errores, []);
  assert.equal(r.bloques, 15);
});
