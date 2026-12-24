import assert from "node:assert/strict";
import { test } from "node:test";
import { avanceDeMateria, colorDeLomo, cuandoDice, horasTexto, porcentaje, ritmoDeLibro, trasLeer } from "../src/calculos.ts";
import { type Datos, desdeFilas } from "../src/leer.ts";
import { calcularResumen } from "../src/resumen.ts";
import { candidatoDeIsbn, candidatosDeTitulo, isbnNormal } from "../src/openlibrary.ts";

const HOY = "2026-12-23";

test("el ritmo estima con lo leído en cuatro semanas y dice por qué no cuando no alcanza", () => {
  const libro = { paginas: 300, leidas: 100 };
  const poco = ritmoDeLibro(libro, [{ fecha: "2026-12-22", paginas: 20 }, { fecha: "2026-12-23", paginas: 20 }], HOY);
  assert.equal(poco.termina, null);
  assert.match(poco.razon!, /3 días de lectura/);
  const lecturas = [{ fecha: "2026-12-01", paginas: 56 }, { fecha: "2026-12-10", paginas: 56 }, { fecha: "2026-12-22", paginas: 56 }, { fecha: "2026-10-01", paginas: 900 }];
  const r = ritmoDeLibro(libro, lecturas, HOY);
  assert.equal(r.por_dia, 6);
  assert.equal(r.dias, 34);
  assert.equal(r.termina, "2027-01-26");
  assert.equal(r.frase, "A este ritmo lo acabas el 26 de enero");
  assert.match(ritmoDeLibro({ paginas: 10, leidas: 10 }, lecturas, HOY).razon!, /terminaste/);
});

test("leer no pasa del final: marca Leyendo, y Leído con su fecha al llegar a la última página", () => {
  const l = { paginas: 100, leidas: 90, estado: "Leyendo", empezado: "2026-12-01", terminado: null };
  assert.deepEqual(trasLeer(l, 20, HOY), { leidas: 100, contadas: 10, estado: "Leído", empezado: "2026-12-01", terminado: HOY });
  assert.deepEqual(trasLeer({ ...l, leidas: 0, estado: "Por leer", empezado: null }, 20, HOY), { leidas: 20, contadas: 20, estado: "Leyendo", empezado: HOY, terminado: null });
});

test("el lomo: color elegido o siempre el mismo por título; porcentaje sin pasarse", () => {
  assert.equal(colorDeLomo("X", "Azul"), "Azul");
  assert.equal(colorDeLomo("Pedro Páramo", null), colorDeLomo("pedro páramo", null));
  assert.equal(colorDeLomo("Pedro Páramo", "Rojo"), colorDeLomo("Pedro Páramo", null));
  assert.equal(porcentaje(50, 144), 34);
  assert.equal(porcentaje(500, 144), 100);
});

test("el avance de una materia sale de sus lecciones y, sin ellas, de lo que se escribió", () => {
  assert.deepEqual(avanceDeMateria([{ hecha: true }, { hecha: false }, { hecha: false }], 90), { hechas: 1, total: 3, porcentaje: 33, desde_lecciones: true });
  assert.deepEqual(avanceDeMateria([], 40), { hechas: 0, total: 0, porcentaje: 40, desde_lecciones: false });
  assert.equal(avanceDeMateria([], null).porcentaje, null);
});

test("textos de tiempo", () => {
  assert.deepEqual([horasTexto(45), horasTexto(120), horasTexto(95)], ["45 min", "2 h", "1 h 35 min"]);
  assert.deepEqual([cuandoDice(0, HOY), cuandoDice(1, "2026-12-24"), cuandoDice(-3, "2026-12-20"), cuandoDice(20, "2027-01-12")], ["hoy", "mañana", "desde hace 3 días", "el 12 de enero"]);
});

test("el resumen calcula con lo anotado y no inventa: sin lecturas no hay ritmo", () => {
  const ids = { materias: "m", entregas: "e", apuntes: "a", sesiones: "s", libros: "l", lecturas: "r", frases: "f", lecciones: "c" };
  const fila = (n: string, id: string, data: Record<string, unknown>) => ({ id, collection_id: ids[n as keyof typeof ids], version: 1, data });
  const datos: Datos = desdeFilas("area", ids, [
    fila("libros", "L1", { titulo: "Pedro Páramo", autor: "Juan Rulfo", paginas: 144, leidas: 44, estado: "Leyendo" }),
    fila("libros", "L2", { titulo: "Dune", paginas: 600, leidas: 600, estado: "Leído", terminado: "2026-03-02" }),
    fila("lecturas", "R1", { libro: "L1", fecha: "2026-12-22", paginas: 44 }),
    fila("frases", "F1", { libro: "L1", texto: "Vine a Comala", pagina: 7, fecha: "2026-12-22" }),
    fila("materias", "M1", { materia: "Cálculo", avance: 10 }),
    fila("lecciones", "C1", { materia: "M1", titulo: "Límites", hecha: true }),
    fila("lecciones", "C2", { materia: "M1", titulo: "Derivadas", hecha: false }),
    fila("entregas", "E1", { entrega: "Parcial", materia: "M1", fecha: "2026-12-25", tipo: "Examen", hecha: false }),
    fila("entregas", "E2", { entrega: "Tarea vieja", materia: "M1", fecha: "2026-12-01", tipo: "Tarea", hecha: true }),
    fila("sesiones", "S1", { fecha: "2026-12-22", materia: "M1", minutos: 90 }),
  ]);
  const r = calcularResumen(datos, HOY);
  assert.deepEqual(r.libros.map((l) => [l.titulo, l.porcentaje, l.estado]), [["Pedro Páramo", 30, "Leyendo"], ["Dune", 100, "Leído"]]);
  assert.equal(r.libros[0]!.ritmo!.termina, null);
  assert.equal(r.libros[1]!.ritmo, null);
  assert.deepEqual(r.lectura, { leyendo_n: 1, paginas_semana: 44, paginas_anio: 44, terminados_anio: 1 });
  assert.deepEqual([r.materias[0]!.avance, r.materias[0]!.siguiente?.titulo, r.materias[0]!.minutos_semana], [50, "Derivadas", 90]);
  assert.deepEqual(r.entregas.map((e) => [e.entrega, e.dias, e.cuando]), [["Parcial", 2, "el viernes"]]);
  assert.deepEqual([r.estudio.semana_texto, r.estudio.dias_semana, r.frases_n], ["1 h 30 min", 1, 1]);
});

test("ISBN: con o sin guiones, con su dígito de control", () => {
  assert.equal(isbnNormal("978-0-14-044913-6"), "9780140449136");
  assert.equal(isbnNormal("0-306-40615-2"), "0306406152");
  assert.equal(isbnNormal("0-306-40615-3"), null);
  assert.equal(isbnNormal("Pedro Páramo"), null);
  assert.equal(isbnNormal("080442957X"), "080442957X");
});

test("lo que responde Open Library se lee sin inventar: páginas ausentes quedan null", () => {
  const c = candidatoDeIsbn("9780140449136", { "ISBN:9780140449136": { title: "The Odyssey", authors: [{ name: "Homer" }], number_of_pages: 541, key: "/books/OL1M", publish_date: "June 1, 2003" } });
  assert.deepEqual(c, { titulo: "The Odyssey", autor: "Homer", isbn: "9780140449136", paginas: 541, olid: "/books/OL1M", anio: 2003 });
  assert.equal(candidatoDeIsbn("9780140449136", {}), null);
  const t = candidatosDeTitulo({ docs: [{ title: "Pedro Páramo", author_name: ["Juan Rulfo"], isbn: ["x", "9786073104517"], key: "/works/OL2W" }, { author_name: ["sin título"] }, "basura"] });
  assert.equal(t.length, 1);
  assert.equal(t[0]!.paginas, null);
  assert.equal(t[0]!.autor, "Juan Rulfo");
  assert.deepEqual(candidatosDeTitulo(null), []);
});
