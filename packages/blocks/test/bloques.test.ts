import assert from "node:assert/strict";
import { test } from "node:test";
import { DomainError, type Schema } from "@nodo/core";
import { BLOCK_TYPES, catalog, checkBlockAgainstSchemas, collectionsOf, mismoTablero, revisarTablero, revisarTableroConEsquemas, validateDashboard } from "../src/index.ts";

const invalido = (re: RegExp) => (e: unknown) => e instanceof DomainError && e.code === "invalido" && re.test(e.message);
const C = "00000000-0000-7000-8000-000000000001";
const esquema: Schema = { campos: { cosa: { tipo: "texto" }, comprado: { tipo: "booleano" }, monto: { tipo: "dinero" }, fecha: { tipo: "fecha" }, nota: { tipo: "texto" } } };
const tablero = (...bloques: object[]) => ({ bloques });
const lista = { id: "super", tipo: "lista", opciones: { coleccion: C, campos: ["cosa"] } };

test("el catálogo trae los doce bloques y cada ejemplo es válido y cuadra con su esquema", () => {
  const cat = catalog();
  assert.deepEqual(cat.map((b) => b.tipo), [...BLOCK_TYPES]);
  for (const b of cat) {
    assert.ok(b.descripcion.length > 10 && (b.opciones as { type?: string }).type === "object", b.tipo);
    const campos = { ...esquema.campos, categoria: { tipo: "texto" as const }, kilos: { tipo: "numero" as const }, foto: { tipo: "imagen" as const }, precio: { tipo: "dinero" as const }, estado: { tipo: "texto" as const }, enlace: { tipo: "enlace" as const } };
    const def = validateDashboard(tablero({ id: b.tipo, tipo: b.tipo, opciones: b.ejemplo }));
    checkBlockAgainstSchemas(def.bloques[0]!, { campos });
  }
});

test("validateDashboard normaliza: ancho 6 y límite 10 por defecto", () => {
  const def = validateDashboard(tablero(lista));
  assert.equal(def.bloques[0]!.ancho, 6);
  assert.equal(def.bloques[0]!.opciones.limite, 10);
});

test("validateDashboard dice el bloque y el campo que falla", () => {
  const malos: [object, RegExp][] = [
    [{ ...lista, tipo: "pastel" }, /«super».*pastel/],
    [{ ...lista, ancho: 2 }, /ancho/],
    [{ ...lista, id: "Mal Id" }, /slug/],
    [{ ...lista, opciones: { coleccion: C, campos: [] } }, /«super», campos/],
    [{ ...lista, opciones: { coleccion: C, campos: ["a"], limite: 80 } }, /limite/],
    [{ ...lista, opciones: { coleccion: C, campos: ["a"], raro: 1 } }, /«super»/],
    [{ id: "n", tipo: "cifra", opciones: { coleccion: C, operacion: "suma" } }, /«n», campo: .*necesita/],
    [{ id: "p", tipo: "progreso", opciones: { coleccion: C, operacion: "cuenta" } }, /«p», meta/],
    [{ id: "t", tipo: "tira", opciones: { cifras: [{ coleccion: C, operacion: "cuenta" }] } }, /«t», cifras/],
    [{ id: "b", tipo: "barras", opciones: { coleccion: C, agrupar_por: { campo: "x" }, operacion: "suma" } }, /campo_valor/],
  ];
  for (const [b, re] of malos) assert.throws(() => validateDashboard(tablero(b)), invalido(re), JSON.stringify(b));
  assert.throws(() => validateDashboard(tablero(lista, lista)), invalido(/repetido/));
  assert.throws(() => validateDashboard({ bloques: Array.from({ length: 41 }, (_, i) => ({ ...lista, id: `b${i}` })) }), invalido(/bloques/));
});

test("orden_movil solo nombra bloques que existen y sin repetir", () => {
  assert.deepEqual(validateDashboard({ ...tablero(lista), orden_movil: ["super"] }).orden_movil, ["super"]);
  assert.throws(() => validateDashboard({ ...tablero(lista), orden_movil: ["otro"] }), invalido(/no existe/));
  assert.throws(() => validateDashboard({ ...tablero(lista), orden_movil: ["super", "super"] }), invalido(/repite/));
});

test("filtro admite hasta 5 condiciones", () => {
  const f = (n: number) => ({ ...lista, opciones: { ...lista.opciones, filtro: Array.from({ length: n }, () => ({ campo: "cosa", op: "igual", valor: "x" })) } });
  validateDashboard(tablero(f(5)));
  assert.throws(() => validateDashboard(tablero(f(6))), invalido(/filtro/));
});

test("checkBlockAgainstSchemas: campos que no existen o de un tipo que no sirve", () => {
  const revisa = (b: object) => checkBlockAgainstSchemas(validateDashboard(tablero(b)).bloques[0]!, esquema);
  revisa(lista);
  assert.throws(() => revisa({ ...lista, opciones: { coleccion: C, campos: ["nada"] } }), invalido(/«super».*«nada».*no existe/));
  assert.throws(() => revisa({ id: "c", tipo: "cifra", opciones: { coleccion: C, operacion: "suma", campo: "cosa" } }), invalido(/«c».*texto/));
  assert.throws(() => revisa({ id: "l", tipo: "linea", opciones: { coleccion: C, campo_fecha: "cosa", campo_valor: "monto", operacion: "suma", agrupar: "mes" } }), invalido(/campo_fecha.*texto/));
  assert.throws(() => revisa({ id: "b", tipo: "barras", opciones: { coleccion: C, agrupar_por: { campo: "monto" }, operacion: "cuenta" } }), invalido(/agrupar_por/));
  assert.throws(() => revisa({ ...lista, opciones: { ...lista.opciones, filtro: [{ campo: "cosa", op: "desde", valor: "a" }] } }), invalido(/filtro/));
});

test("una tira revisa cada cifra con la colección que le toca", () => {
  const C2 = "00000000-0000-7000-8000-000000000002";
  const b = validateDashboard(tablero({ id: "t", tipo: "tira", opciones: { cifras: [{ coleccion: C, operacion: "cuenta" }, { coleccion: C2, operacion: "suma", campo: "monto" }] } })).bloques[0]!;
  assert.deepEqual(collectionsOf(b), [C, C2]);
  checkBlockAgainstSchemas(b, (id) => (id === C ? esquema : { campos: { monto: { tipo: "dinero" } } }));
  assert.throws(() => checkBlockAgainstSchemas(b, (id) => (id === C ? esquema : undefined)), invalido(/cifra 2.*no existe/));
});

test("cifra, tira y lista aceptan «resumen» en lugar de «coleccion», una de las dos", () => {
  const ok = validateDashboard({ bloques: [{ id: "a", tipo: "cifra", opciones: { resumen: { clave: "disponible" } } }, { id: "b", tipo: "lista", opciones: { resumen: { clave: "saldos" }, campos: ["nombre"] } }, { id: "c", tipo: "tira", opciones: { cifras: [{ resumen: { clave: "deuda" } }, { resumen: { clave: "neto" } }] } }] });
  assert.equal(ok.bloques.length, 3);
  const mal = (b: object) => assert.throws(() => validateDashboard({ bloques: [b] }), (e: unknown) => e instanceof DomainError && e.code === "invalido");
  mal({ id: "a", tipo: "cifra", opciones: { resumen: { clave: "disponible" }, coleccion: "00000000-0000-7000-8000-000000000001" } });
  mal({ id: "a", tipo: "cifra", opciones: {} });
  mal({ id: "a", tipo: "cifra", opciones: { resumen: { clave: "disponible" }, operacion: "suma", campo: "x" } });
  mal({ id: "a", tipo: "lista", opciones: { resumen: { clave: "saldos" }, campos: ["nombre"], orden: { campo: "nombre", sentido: "asc" } } });
  mal({ id: "a", tipo: "cifra", opciones: { coleccion: "00000000-0000-7000-8000-000000000001" } });
});

test("la hoja principal admite una frase; la lista, su estilo, su fecha límite y su persona", () => {
  const ok = validateDashboard(
    tablero(
      { id: "q", tipo: "lista", opciones: { coleccion: C, campos: ["cosa", "fecha"], vence: "fecha", persona: "cosa", estilo: "urgencia" } },
      { id: "n", tipo: "cifra", opciones: { coleccion: C, operacion: "cuenta", foco: true, frase: { texto: "Toca {q.cuando}: {q.primero}", sin: "Nada pendiente", hecho: "q" } } },
    ),
  );
  assert.equal(ok.bloques[1]!.opciones.frase.sin, "Nada pendiente");
  const malos: [object, RegExp][] = [
    [{ id: "n", tipo: "cifra", opciones: { coleccion: C, operacion: "cuenta", frase: { texto: "" } } }, /«n», frase/],
    [{ id: "n", tipo: "cifra", opciones: { coleccion: C, operacion: "cuenta", frase: { texto: "x", raro: 1 } } }, /«n»/],
    [{ ...lista, opciones: { coleccion: C, campos: ["cosa"], vence: "fecha" } }, /vence.*«campos»/],
    [{ ...lista, opciones: { coleccion: C, campos: ["cosa", "fecha"], estilo: "turnos", vence: "fecha" } }, /turnos.*persona/],
    [{ ...lista, opciones: { coleccion: C, campos: ["cosa"], estilo: "urgencia" } }, /urgencia.*vence/],
    [{ ...lista, opciones: { coleccion: C, campos: ["cosa"], estilo: "torre" } }, /estilo/],
  ];
  for (const [b, re] of malos) assert.throws(() => validateDashboard(tablero(b)), invalido(re));
});

test("un bloque puede quedar plegado en el teléfono y el tablero lo conserva", () => {
  const def = validateDashboard(tablero(lista, { ...lista, id: "otro", plegado: true }));
  assert.equal(def.bloques[0]!.plegado, undefined);
  assert.equal(def.bloques[1]!.plegado, true);
  assert.throws(() => validateDashboard(tablero({ ...lista, plegado: "si" })), invalido(/plegado/));
});

test("un tablero con varios fallos los devuelve todos: cada uno con su ruta exacta, qué se esperaba y cómo corregirlo", () => {
  const malo = tablero(
    { ...lista, opciones: { coleccion: C, campos: [], raro: 1 } },
    { id: "g", tipo: "barras", opciones: { coleccion: C, operacion: "suma" } },
    { id: "z", tipo: "pastel", opciones: {} },
  );
  const { problemas } = revisarTablero(malo);
  assert.deepEqual(problemas.map((p) => p.donde), ["bloques[0].opciones.campos", "bloques[0].opciones", "bloques[1].opciones.agrupar_por", "bloques[1].opciones.campo_valor", "bloques[2].tipo"]);
  for (const p of problemas) assert.ok(p.mensaje && p.arreglo, p.donde);
  assert.match(problemas[1]!.arreglo, /quita «raro».*Las opciones de «lista» son: .*campos/);
  assert.match(problemas[4]!.arreglo, /cifra, tira, lista/);
  try {
    validateDashboard(malo);
    assert.fail("debía lanzar");
  } catch (e) {
    assert.ok(e instanceof DomainError && e.code === "invalido");
    assert.match(e.message, /^bloque «super», campos: .*\(y 4 problemas más: mira «detalle\.errores»\)$/);
    assert.equal((e.detail as { errores: unknown[] }).errores.length, 5);
  }
});

test("contra los esquemas también salen todos, y dicen qué campos sí sirven", () => {
  const def = tablero(
    { id: "a", tipo: "cifra", opciones: { coleccion: C, operacion: "suma", campo: "cosa" } },
    { id: "b", tipo: "linea", opciones: { coleccion: C, campo_fecha: "nada", campo_valor: "monto", operacion: "suma", agrupar: "mes" } },
    { id: "c", tipo: "lista", opciones: { coleccion: C, campos: ["cosa", "ninguno"], filtro: [{ campo: "tampoco", op: "igual", valor: 1 }] } },
  );
  const { problemas, tablero: ok } = revisarTableroConEsquemas(def, (id) => (id === C ? esquema : undefined));
  assert.equal(ok, null);
  assert.deepEqual(problemas.map((p) => p.donde), ["bloques[0].opciones.campo", "bloques[1].opciones.campo_fecha", "bloques[2].opciones.filtro[0].campo", "bloques[2].opciones.campos[1]"]);
  assert.match(problemas[0]!.arreglo, /^usa uno de: monto/);
  assert.match(problemas[1]!.arreglo, /^usa uno de: cosa, comprado, monto, fecha, nota/);
});

test("un tablero bien armado pasa por revisarTableroConEsquemas", () => {
  const r = revisarTableroConEsquemas(tablero(lista), (id) => (id === C ? esquema : undefined));
  assert.deepEqual(r.problemas, []);
  assert.equal(r.tablero?.bloques.length, 1);
});

test("mismoTablero ignora los valores por omisión y el orden de las claves, pero no un cambio real", () => {
  const ejemplo = (tipo: string) => catalog().find((x) => x.tipo === tipo)!.ejemplo as Record<string, unknown>;
  const plantilla = { bloques: [{ id: "metas", tipo: "progreso", ancho: 4, opciones: ejemplo("progreso") }, { id: "gasto", tipo: "composicion", ancho: 4, opciones: ejemplo("composicion") }] };
  const guardado = validateDashboard(plantilla);
  assert.notDeepEqual(guardado, plantilla);
  assert.equal(mismoTablero(plantilla, guardado), true);
  assert.equal(mismoTablero(guardado, { bloques: [...plantilla.bloques].reverse() }), false);
  assert.equal(mismoTablero(guardado, { bloques: [{ ...plantilla.bloques[0]!, opciones: { ...plantilla.bloques[0]!.opciones, titulo: "Otro" } }, plantilla.bloques[1]!] }), false);
  assert.equal(mismoTablero(guardado, { bloques: [plantilla.bloques[0]!] }), false);
  assert.equal(mismoTablero({ bloques: "roto" }, { bloques: "roto" }), true);
  // ver una gráfica en columnas en vez de filas no cuenta como editar el tablero
  const barras = { bloques: [{ id: "b", tipo: "barras", ancho: 6, opciones: { ...ejemplo("barras"), forma: "filas" } }] };
  assert.equal(mismoTablero(barras, { bloques: [{ ...barras.bloques[0]!, opciones: { ...barras.bloques[0]!.opciones, forma: "columnas" } }] }), true);
});

test("galería: pide un campo de imagen, un título y como mucho dos datos; el enlace y el texto alternativo son opcionales", () => {
  const campos = { ...esquema.campos, foto: { tipo: "imagen" as const }, url: { tipo: "enlace" as const }, precio: { tipo: "dinero" as const }, estado: { tipo: "texto" as const }, extra: { tipo: "texto" as const } };
  const revisa = (o: object) => checkBlockAgainstSchemas(validateDashboard(tablero({ id: "g", tipo: "galeria", opciones: { coleccion: C, ...o } })).bloques[0]!, { campos });
  revisa({ campo_imagen: "foto", campo_titulo: "cosa" });
  revisa({ campo_imagen: "foto", campo_titulo: "cosa", campos: ["precio", "estado"], campo_enlace: "url", campo_alt: "nota", limite: 48 });
  for (const [o, re] of [
    [{ campo_titulo: "cosa" }, /«g», campo_imagen/],
    [{ campo_imagen: "foto" }, /«g», campo_titulo/],
    [{ campo_imagen: "foto", campo_titulo: "cosa", campos: ["precio", "estado", "extra"] }, /«g», campos/],
    [{ campo_imagen: "foto", campo_titulo: "cosa", limite: 49 }, /«g», limite/],
    [{ campo_imagen: "foto", campo_titulo: "cosa", raro: 1 }, /«g»/],
  ] as [object, RegExp][]) assert.throws(() => validateDashboard(tablero({ id: "g", tipo: "galeria", opciones: { coleccion: C, ...o } })), invalido(re), JSON.stringify(o));
  // la foto tiene que ser de un campo de imagen, el enlace de uno de enlace
  assert.throws(() => revisa({ campo_imagen: "cosa", campo_titulo: "cosa" }), invalido(/campo_imagen.*es de tipo texto y la foto pide imagen/));
  assert.throws(() => revisa({ campo_imagen: "foto", campo_titulo: "cosa", campo_enlace: "cosa" }), invalido(/campo_enlace.*pide enlace/));
  assert.throws(() => revisa({ campo_imagen: "nada", campo_titulo: "cosa" }), invalido(/no existe en la colección/));
});
