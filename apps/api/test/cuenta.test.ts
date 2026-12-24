import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { promisify } from "node:util";
import { type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones as accionesFinanzas } from "@nodo/finanzas";
import { acciones, exportarDatos } from "@nodo/nucleo";
import { createRegistry } from "@nodo/plugin-sdk";
import { type Cola, almacenEnDisco, crearTrabajos } from "@nodo/worker";
import { leerZip } from "@nodo/worker/testing";
import type { Hono } from "hono";
import type pg from "pg";
import { createApp } from "../src/app.ts";
import { type Auth, INVITATION_HEADER, authPool, createAuth, migrateAuth } from "../src/auth.ts";

// De punta a punta, con la API de verdad, la cola y el disco: exportar los datos propios, borrar la cuenta con su plazo
// y el acceso de soporte. Lo de la base sola vive en packages/db/test/cuenta.test.ts.

const ORIGEN = "http://localhost:3000";
const INVITACION = "codigo-de-prueba";
const CLAVE = "una-clave-larga-de-prueba";
const registry = createRegistry([...acciones, ...accionesFinanzas]);
const correr = promisify(execFile);

let base: Base;
let appDb: Pool;
let authDb: pg.Pool;
let auth: Auth;
let app: Hono;
let cola: Cola;
let carpeta: string;
const almacen = () => almacenEnDisco(carpeta);
const cookies: Record<string, string> = {};
const ids: Record<string, any> = {};

async function pedir(path: string, { body, cookie, headers }: { body?: unknown; cookie?: string; headers?: Record<string, string> } = {}) {
  const res = await app.request(ORIGEN + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { origin: ORIGEN, ...(body === undefined ? {} : { "content-type": "application/json" }), ...(cookie ? { cookie } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const galletas = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const bytes = Buffer.from(await res.arrayBuffer());
  let json: any = null;
  try {
    json = JSON.parse(bytes.toString("utf8"));
  } catch {}
  return { status: res.status, json, cookie: galletas, bytes, headers: res.headers };
}
const registrar = async (nombre: string) => {
  const r = await pedir("/api/auth/sign-up/email", { body: { email: `${nombre}@ejemplo.test`, password: CLAVE, name: nombre[0]!.toUpperCase() + nombre.slice(1), username: nombre }, headers: { [INVITATION_HEADER]: INVITACION } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  cookies[nombre] = r.cookie;
};
const entrar = async (nombre: string) => {
  const r = await pedir("/api/auth/sign-in/email", { body: { email: `${nombre}@ejemplo.test`, password: CLAVE } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  cookies[nombre] = r.cookie;
};
const accion = (quien: string, id: string, body: unknown = {}) => pedir(`/api/v1/acciones/${id}`, { body, cookie: cookies[quien] });
const ok = async (quien: string, id: string, body: unknown = {}) => {
  const r = await accion(quien, id, body);
  assert.equal(r.status, 200, `${id}: ${JSON.stringify(r.json)}`);
  return r.json;
};
const sql = async <T = any>(texto: string, params: unknown[] = []): Promise<T[]> => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, params)).rows;
  } finally {
    await admin.end();
  }
};
const trabajos = async () => {
  await cola.programar();
  return cola.procesar();
};
const bajar = (quien: string, exportacion: string) => pedir(`/api/v1/exportaciones/${exportacion}/descargar`, { body: {}, cookie: cookies[quien] });
/** Pide la exportación, corre el trabajo y devuelve su id. */
async function exportar(quien: string): Promise<string> {
  const { exportacion } = await ok(quien, "nucleo.exportar_mis_datos");
  await trabajos();
  return exportacion;
}
const textoDe = (zip: Map<string, Buffer>) => [...zip].map(([n, b]) => `${n}\n${b.toString("utf8")}`).join("\n");
const csv = (b: Buffer): string[][] =>
  b
    .toString("utf8")
    .replace(/^﻿/, "")
    .trim()
    .split("\r\n")
    .map((l) => l.split(","));

before(async () => {
  carpeta = await mkdtemp(join(tmpdir(), "nodo-exportaciones-"));
  base = await startDatabase();
  await migrateAuth(base.adminUrl);
  appDb = createPool(base.appUrl, 8);
  authDb = authPool(base.authUrl);
  auth = createAuth({ authDb, appDb, baseURL: ORIGEN, secret: randomBytes(32).toString("hex"), invitation: INVITACION, rateLimit: false });
  app = createApp({ pool: appDb, auth, registry, origin: ORIGEN, maxPerMinute: 10_000, exportaciones: almacen() });
  cola = crearTrabajos({
    pool: appDb,
    vapid: null,
    exportaciones: { pool: appDb, almacen: almacen(), exportador: exportarDatos, identidad: async (id) => ({ correo: (await authDb.query('select email from "user" where id::text = $1', [id])).rows[0]?.email ?? null }) },
  });
  for (const n of ["ana", "beto", "dani", "eli"]) await registrar(n);
  await sql("update profiles set is_operator = true where username = 'dani'");
  for (const n of ["ana", "beto", "dani", "eli"]) ids[n] = (await sql("select user_id from profiles where username = $1", [n]))[0].user_id;
  const personal = async (n: string) => (await ok(n, "nucleo.listar_espacios")).espacios[0].espacio as string;
  ids.personalAna = await personal("ana");
  ids.personalBeto = await personal("beto");

  // Ana: un área libre con relación, dinero y un texto que parece fórmula; y su Finanzas con 3 cuentas y 10 movimientos
  const diario = await ok("ana", "nucleo.armar_area", {
    espacio: ids.personalAna,
    nombre: "Lecturas",
    con_registros: true,
    motivo: "preparo la prueba",
    definicion: {
      colecciones: {
        libros: { nombre: "Libros", campos: { titulo: { tipo: "texto", etiqueta: "Título", requerido: true }, precio: { tipo: "dinero", etiqueta: "Precio", moneda: "MXN" }, leido: { tipo: "booleano", etiqueta: "Leído" } } },
        lecturas: { nombre: "Lecturas", campos: { libro: { tipo: "relacion", etiqueta: "Libro", coleccion: "libros" }, fecha: { tipo: "fecha", etiqueta: "Fecha" }, nota: { tipo: "texto", etiqueta: "Nota" }, etiquetas: { tipo: "lista", etiqueta: "Etiquetas" } } },
      },
      tableros: [{ nombre: "Inicio", bloques: [{ id: "n", tipo: "cifra", opciones: { coleccion: "libros", operacion: "cuenta", titulo: "Libros" } }] }],
      registros: {
        libros: [{ titulo: "Pedro Páramo, \"edición\"", precio: 12350, leido: true }, { titulo: "=SUMA(1;2)", precio: 9900, leido: false }],
        lecturas: [{ libro: "@libros:0", fecha: "2026-01-02", nota: "Con coma, y\nsalto", etiquetas: ["mx", "clásico"] }],
      },
    },
  });
  ids.areaLecturas = diario.area;
  ids.cLibros = diario.colecciones.libros;
  ids.cLecturas = diario.colecciones.lecturas;
  await ok("ana", "nucleo.crear_registro", { coleccion: (await sql("select id from collections where area_id = $1 and key = 'notas'", [diario.area]))[0].id, datos: { clase: "observacion", texto: "Nota de Ana" }, motivo: "nota" });
  // la cuenta nace con su Finanzas: se usa esa
  const propia = (await ok("ana", "nucleo.listar_areas")).areas.find((a: any) => a.modulo === "finanzas");
  const fin = { area: propia.area, colecciones: Object.fromEntries(propia.colecciones.map((c: any) => [c.clave, c.coleccion])) };
  ids.areaFinanzas = fin.area;
  for (const datos of [{ nombre: "Nómina", clase: "corriente", moneda: "MXN" }, { nombre: "Efectivo", clase: "corriente", moneda: "MXN" }, { nombre: "Azul", clase: "credito", moneda: "MXN", dia_corte: 5, dia_pago: 25 }]) await ok("ana", "nucleo.crear_registro", { coleccion: fin.colecciones.cuentas, datos, motivo: "cuenta" });
  await ok("ana", "finanzas.saldo_inicial", { area: ids.areaFinanzas, cuenta: "Nómina", saldo: "5000.00", motivo: "arranque" });
  for (let i = 1; i <= 10; i++) await ok("ana", "finanzas.registrar_movimiento", { area: ids.areaFinanzas, cuenta: "Nómina", monto: `${i}.50`, concepto: `Café ${i}`, motivo: "preparo la prueba" });
  ids.cMovimientos = fin.colecciones.movimientos;

  // Beto: su espacio Casa (Ana es miembro con leer en Compras) y algo privado que Ana no debe recibir
  ids.casa = (await ok("beto", "nucleo.crear_espacio", { nombre: "Casa" })).espacio;
  ids.compras = (await ok("beto", "nucleo.crear_area", { espacio: ids.casa, nombre: "Compras", motivo: "preparo la prueba" })).area;
  const colCompras = (await ok("beto", "nucleo.crear_coleccion", { area: ids.compras, clave: "super", nombre: "Súper", campos: { cosa: { tipo: "texto", requerido: true } }, motivo: "preparo la prueba" })).coleccion;
  await ok("beto", "nucleo.crear_registro", { coleccion: colCompras, datos: { cosa: "leche" }, motivo: "compras" });
  ids.cCompras = colCompras;
  await sql("insert into memberships (workspace_id, user_id, role) values ($1, $2, 'member')", [ids.casa, ids.ana]);
  await sql("insert into area_grants (area_id, workspace_id, user_id, level) values ($1, $2, $3, 'read')", [ids.compras, ids.casa, ids.ana]);
  const privada = await ok("beto", "nucleo.crear_area", { espacio: ids.personalBeto, nombre: "Privado de Beto", motivo: "preparo la prueba" });
  const colPrivada = (await ok("beto", "nucleo.crear_coleccion", { area: privada.area, clave: "diario", nombre: "Diario", campos: { texto: { tipo: "texto" } }, motivo: "preparo la prueba" })).coleccion;
  await ok("beto", "nucleo.crear_registro", { coleccion: colPrivada, datos: { texto: "SECRETO-DE-BETO" }, motivo: "privado" });
  // una nota de Ana dentro de Casa no hace falta: Ana solo lee ahí

  // llaves, una conexión con secreto y un dispositivo de Ana
  ids.token = (await ok("ana", "nucleo.crear_llave", { nombre: "atajo", areas: [{ area: ids.areaLecturas, nivel: "leer" }] })).token;
  await sql("insert into connections (user_id, connector_id, name, sync_every, secret_enc, secret_version, last_four) values ($1, 'hevy', 'Mi Hevy', 30, '\\x4345524f5f534543524554', 'v1', 'ZQXW')", [ids.ana]);
  await sql("insert into push_subscriptions (user_id, endpoint, p256dh, auth, etiqueta) values ($1, 'https://push.ejemplo/ana-secreto', $2, $3, 'iPhone')", [ids.ana, "p".repeat(87), "a".repeat(22)]);
  await sql("insert into documents (user_id, kind, name, last_digits, expires_on) values ($1, 'licencia', 'Licencia de Ana', '2040', '2027-01-10'), ($2, 'ine', 'INE de Beto', null, '2029-12-31')", [ids.ana, ids.beto]);
  await sql("with p as (insert into gift_people (user_id, name) values ($1, 'Elena de Ana'), ($2, 'Rosa de Beto') returning id, user_id) insert into gift_ideas (user_id, recipient_id, name) select user_id, id, case when user_id = $1 then 'Tetera de Ana' else 'Bufanda de Beto' end from p", [ids.ana, ids.beto]);
  await sql("insert into mood_days (user_id, area_id, day, mood, note) values ($1, $2, '2026-12-21', 4, 'NOTA-DE-ANA'), ($3, $4, '2026-12-21', 2, 'NOTA-DE-BETO')", [ids.ana, ids.areaLecturas, ids.beto, ids.compras]);
  await sql("insert into day_plans (user_id, day, items, note, planned_at) values ($1, '2026-12-21', '[{\"id\":\"m-1\",\"texto\":\"Plan de Ana\",\"area_nombre\":\"Casa\"}]', 'Línea de Ana', now()), ($2, '2026-12-21', '[{\"id\":\"m-2\",\"texto\":\"Plan de Beto\"}]', null, now())", [ids.ana, ids.beto]);
});
after(async () => {
  await appDb?.end();
  await authDb?.end();
  await base?.stop();
  await rm(carpeta, { recursive: true, force: true });
});

test("exportar: el zip trae las áreas propias y las ajenas que ella lee, cada colección en JSON y CSV, y el libro", async () => {
  const exportacion = await exportar("ana");
  const lista = (await ok("ana", "nucleo.ver_mis_exportaciones")).exportaciones;
  assert.equal(lista[0].estado, "lista");
  assert.ok(lista[0].bytes > 1000);
  assert.equal(lista[0].sha256.length, 64);
  assert.ok(new Date(lista[0].caduca).getTime() - Date.now() <= 24 * 3_600_000 + 5000, "caduca en 24 horas");

  const res = await bajar("ana", exportacion);
  assert.equal(res.status, 200, res.bytes.toString().slice(0, 300));
  assert.equal(res.headers.get("content-type"), "application/zip");
  assert.match(res.headers.get("content-disposition")!, /attachment; filename="nodo-datos-\d{4}-\d{2}-\d{2}\.zip"/);
  assert.equal(res.headers.get("cache-control"), "no-store");
  const { createHash } = await import("node:crypto");
  assert.equal(createHash("sha256").update(res.bytes).digest("hex"), lista[0].sha256, "la huella que se muestra es la del archivo que se baja");
  await writeFile(join(carpeta, "bajado.zip"), res.bytes);
  assert.match((await correr("unzip", ["-t", join(carpeta, "bajado.zip")])).stdout, /No errors detected/, "lo abre un programa ajeno");
  await rm(join(carpeta, "bajado.zip"));

  const zip = leerZip(res.bytes);
  const nombres = [...zip.keys()];
  for (const f of ["LEEME.md", "indice.json", "perfil.json", "preferencias.json", "dispositivos.json", "llaves.json", "conexiones.json", "espacios.json", "dia_a_dia.json", "documentos.json", "regalos.json", "animo.json"]) assert.ok(zip.has(f), f);
  const indice = JSON.parse(zip.get("indice.json")!.toString());
  const areas = indice.contenido.filter((x: any) => x.area);
  assert.deepEqual(areas.map((a: any) => a.nombre).sort(), ["Compras", "Finanzas", "Lecturas"], "las dos propias y la de Beto que ella lee; nada más");
  const por = (n: string) => areas.find((a: any) => a.nombre === n);

  // cada colección, en JSON y en CSV
  for (const a of areas) for (const c of a.colecciones) for (const ext of ["json", "csv"]) assert.ok(zip.has(`${a.ruta}/colecciones/${c.clave}.${ext}`), `${a.nombre}/${c.clave}.${ext}`);
  assert.ok(zip.has(`${por("Lecturas").ruta}/colecciones/notas.json`), "las notas del área también");
  const mov = por("Finanzas").colecciones.find((c: any) => c.clave === "movimientos");
  assert.ok(mov.registros >= 10);
  const filas = csv(zip.get(`${por("Finanzas").ruta}/colecciones/movimientos.csv`)!);
  const cabecera = filas[0]!;
  assert.deepEqual(cabecera.slice(0, 5), ["id", "creado", "cambiado", "archivado", "creado por"]);
  const importe = cabecera.findIndex((t) => t.startsWith("Importe"));
  assert.ok(importe > 0, `encabezado de importe en ${cabecera.join("|")}`);
  const cafes = filas.slice(1).filter((f) => f.some((c) => /^Café \d+$/.test(c)));
  assert.equal(cafes.length, 10, "los 10 movimientos");
  assert.ok(cafes.every((f) => /^-?\d+\.\d{2}$/.test(f[importe]!)), `el dinero va en pesos con dos decimales: ${JSON.stringify([cabecera, cafes[0]])}`);
  const json = JSON.parse(zip.get(`${por("Finanzas").ruta}/colecciones/movimientos.json`)!.toString());
  assert.equal(json.coleccion.modulo, "finanzas", "lleva su estructura propia");
  assert.ok(json.registros.some((r: any) => Number.isInteger(r.datos.importe)), "en el JSON, centavos");

  // un texto con coma, comillas y salto, y otro que parece una fórmula
  const libros = zip.get(`${por("Lecturas").ruta}/colecciones/libros.csv`)!.toString("utf8");
  assert.ok(libros.startsWith("﻿id,creado,cambiado,archivado,creado por,Título,Precio (MXN),Leído\r\n"));
  assert.ok(libros.includes('"Pedro Páramo, ""edición"""'));
  assert.ok(libros.includes("'=SUMA(1;2)"), "una fórmula no llega como fórmula");
  assert.ok(libros.includes(",123.50,sí\r\n"));
  const lecturas = zip.get(`${por("Lecturas").ruta}/colecciones/lecturas.csv`)!.toString("utf8");
  assert.ok(lecturas.includes('"Con coma, y\nsalto"') && lecturas.includes("mx; clásico"));

  // el libro del área propia y el de la ajena, y los tableros
  assert.ok(zip.get(`${por("Lecturas").ruta}/libro.jsonl`)!.toString().trim().split("\n").length >= 5);
  assert.ok(zip.get(`${por("Compras").ruta}/libro.jsonl`)!.toString().includes('"quien":{"usuario":"beto"'));
  assert.equal(JSON.parse(zip.get(`${por("Lecturas").ruta}/tableros.json`)!.toString()).tableros.length, 1);

  // espacios y con quién se comparten: lo que ella ya ve
  const espacios = JSON.parse(zip.get("espacios.json")!.toString()).espacios;
  const casa = espacios.find((e: any) => e.nombre === "Casa");
  assert.deepEqual(casa.miembros.map((m: any) => m.usuario).sort(), ["ana", "beto"]);
  assert.equal(casa.tu_rol, "member");
  // el perfil trae el correo, que solo sabe el servicio de acceso
  assert.equal(JSON.parse(zip.get("perfil.json")!.toString()).correo, "ana@ejemplo.test");
  assert.ok(nombres.some((n) => n.endsWith("libro_del_espacio.jsonl")));
  assert.ok(zip.get("LEEME.md")!.toString().includes("armar_area"));
});

test("exportar: nada de secretos ni de lo privado de otras personas", async () => {
  const zip = leerZip((await bajar("ana", await exportar("ana"))).bytes);
  const todo = textoDe(zip);
  for (const prohibido of [ids.token, "token_hash", "secret_enc", "CERO_SECRETO", "ZQXW", "https://push.ejemplo/ana-secreto", "p".repeat(40), "SECRETO-DE-BETO", "Privado de Beto", CLAVE, "password"]) assert.ok(!todo.includes(prohibido), `no debe traer «${prohibido.slice(0, 30)}»`);
  const llaves = JSON.parse(zip.get("llaves.json")!.toString()).llaves;
  assert.equal(llaves[0].nombre, "atajo");
  assert.deepEqual(Object.keys(llaves[0]).sort(), ["areas", "caduca", "clase", "conexiones_permitidas", "crea_areas_en", "creada", "id", "nombre", "prefijo", "revocada", "ultimo_uso"]);
  const conexiones = JSON.parse(zip.get("conexiones.json")!.toString()).conexiones;
  assert.equal(conexiones[0].nombre, "Mi Hevy");
  assert.ok(!("secreto" in conexiones[0]) && !("last_four" in conexiones[0]));
  assert.deepEqual(JSON.parse(zip.get("dispositivos.json")!.toString()).dispositivos.map((d: any) => Object.keys(d).sort()), [["agregado", "etiqueta", "id", "rechazos", "ultimo_aviso"]]);
  const regalos = JSON.parse(zip.get("regalos.json")!.toString()).personas;
  assert.deepEqual(regalos.map((p: any) => [p.nombre, p.ideas.map((i: any) => i.nombre)]), [["Elena de Ana", ["Tetera de Ana"]]], "solo sus regalos");
  const docs = JSON.parse(zip.get("documentos.json")!.toString()).documentos;
  assert.deepEqual(docs.map((d: any) => [d.nombre, d.ultimos_digitos, d.vence]), [["Licencia de Ana", "2040", "2027-01-10"]], "solo sus documentos");
  const animo = JSON.parse(zip.get("animo.json")!.toString());
  assert.deepEqual(animo.dias.map((x: any) => [x.dia, x.animo, x.nota]), [["2026-12-21", 4, "NOTA-DE-ANA"]], "solo lo que ella anotó");
  const dias = JSON.parse(zip.get("dia_a_dia.json")!.toString()).planes;
  assert.deepEqual(dias.map((d: any) => [d.dia, d.linea, d.cosas.map((c: any) => c.texto)]), [["2026-12-21", "Línea de Ana", ["Plan de Ana"]]], "solo el plan propio");
  // Beto no recibe lo de Ana, ni siquiera lo que ella comparte con él
  const deBeto = textoDe(leerZip((await bajar("beto", await exportar("beto"))).bytes));
  assert.ok(deBeto.includes("SECRETO-DE-BETO") && !deBeto.includes("Pedro Páramo") && !deBeto.includes("Café 1"));
  assert.ok(deBeto.includes("NOTA-DE-BETO") && !deBeto.includes("NOTA-DE-ANA"), "cada quien se lleva solo lo que anotó de cómo se sentía");
  assert.ok(deBeto.includes("Plan de Beto") && !deBeto.includes("Plan de Ana") && !deBeto.includes("Línea de Ana"));
});

test("exportar: recetas, fotos y enlaces propios, y nada de lo de otras personas", async () => {
  const foto = (texto: string) => ({ bytes: Buffer.from(`FOTO-${texto}`), huella: createHash("sha256").update(`FOTO-${texto}`).digest("hex") });
  const fotos = { perfil: foto("perfil"), regalo: foto("regalo"), receta: foto("receta"), registro: foto("registro"), de_beto: foto("beto") };
  for (const f of Object.values(fotos)) await sql("insert into imagenes (huella, tipo, ancho, alto, tamano, datos) values ($1, 'image/png', 1, 1, $2, $3)", [f.huella, f.bytes.length, f.bytes]);
  await sql("insert into recetario_miembros (user_id) values ($1), ($2)", [ids.ana, ids.beto]);
  await sql("insert into fotos_de_perfil (user_id, tipo, huella, datos) values ($1, 'image/jpeg', $2, $3)", [ids.ana, fotos.perfil.huella, fotos.perfil.bytes]);
  const persona = (await sql("select id from gift_people where user_id = $1", [ids.ana]))[0].id;
  await sql("insert into gift_photos (ref_id, user_id, huella) values ($1, $2, $3)", [persona, ids.ana, fotos.regalo.huella]);
  const sopa = (await sql("insert into recetas (autor_id, nombre, tipo_comida, foto_huella, ingredientes, pasos, fuente_nombre, fuente_url, fuente_licencia) values ($1, 'Sopa de Ana', 'comida', $2, $3, $4, 'Libro de la abuela', 'https://ejemplo.com/sopa', 'CC BY 4.0') returning id", [ids.ana, fotos.receta.huella, JSON.stringify([{ nombre: "cebolla", cantidad: 2, unidad: "pieza" }]), JSON.stringify(["Pica la cebolla."])]))[0].id;
  const pozole = (await sql("insert into recetas (autor_id, nombre, tipo_comida, foto_huella) values ($1, 'Pozole de Beto', 'comida', $2) returning id", [ids.beto, fotos.de_beto.huella]))[0].id;
  await sql("insert into recetas_favoritas (user_id, receta_id) values ($1, $2)", [ids.ana, pozole]);
  await sql("insert into recetas_precios (user_id, clave, nombre, centavos, cantidad, base) values ($1, 'cebolla', 'Cebolla', 4000, 1000, 'g'), ($2, 'cebolla', 'PRECIO-DE-BETO', 9900, 1000, 'g')", [ids.ana, ids.beto]);
  await sql("insert into recetas_sin_contar (user_id, receta_id, clave) values ($1, $2, 'sal')", [ids.ana, sopa]);
  // una colección con foto: la imagen ya está en la base, así que va en el archivo
  const conFoto = await ok("ana", "nucleo.armar_area", { espacio: ids.personalAna, nombre: "Con fotos", con_registros: true, motivo: "preparo la prueba", definicion: { colecciones: { piezas: { nombre: "Piezas", campos: { titulo: { tipo: "texto" }, foto: { tipo: "imagen" } } } }, registros: { piezas: [{ titulo: "Jarrón", foto: "https://cdn.ejemplo.com/jarron.png" }] } } });
  const pieza = (await sql("select id from records where collection_id = $1", [conFoto.colecciones.piezas]))[0].id;
  await sql("insert into imagenes_de_registro (registro_id, campo, user_id, url, huella, estado) values ($1, 'foto', $2, 'https://cdn.ejemplo.com/jarron.png', $3, 'lista') on conflict (registro_id, campo) do update set huella = excluded.huella, estado = 'lista'", [pieza, ids.ana, fotos.registro.huella]);
  // un aviso, un enlace público y un widget, cada uno con su llave de servicio (el texto de la llave no se guarda)
  const llave = async (kind: string, nombre: string) => (await sql("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, $2, $3, $4, 'nodo_x_aaaa') returning id", [ids.ana, nombre, kind, kind === "webhook" ? null : createHash("sha256").update(nombre).digest("hex")]))[0].id;
  await sql("insert into webhook_endpoints (workspace_id, area_id, user_id, key_id, nombre, url, eventos) values ($1, $2, $3, $4, 'Aviso a mi hoja', 'https://ejemplo.com/hoja', '{creado}')", [ids.personalAna, ids.areaLecturas, ids.ana, await llave("webhook", "hook-ana")]);
  await sql("insert into widgets (workspace_id, area_id, owner_id, nombre, key_id, clase) values ($1, $2, $3, 'Mi súper', $4, 'super')", [ids.personalAna, ids.areaLecturas, ids.ana, await llave("widget", "widget-ana")]);
  await sql("insert into mood_settings (user_id, area_id, reminder) values ($1, $2, true)", [ids.ana, ids.areaLecturas]);

  // directo, sin pasar por la cola, para no gastar las 3 exportaciones diarias que cuentan otras pruebas
  const exportarAqui = async (tope?: number) => {
    const archivos = new Map<string, Buffer>();
    const salida = { archivo: async (ruta: string, producir: (w: (t: string | Uint8Array) => Promise<void>) => Promise<void>) => { const trozos: Buffer[] = []; await producir(async (t) => void trozos.push(Buffer.from(t))); archivos.set(ruta, Buffer.concat(trozos)); } };
    await withActor(appDb, { userId: ids.ana }, (tx) => exportarDatos(tx, salida, null, new Date(), tope));
    return archivos;
  };
  const zip = await exportarAqui();
  const leer = (n: string) => JSON.parse(zip.get(n)!.toString());
  const recetas = leer("recetas.json");
  assert.equal(recetas.propias.length, 1);
  const propia = recetas.propias[0];
  assert.deepEqual([propia.nombre, propia.ingredientes, propia.pasos, propia.fuente], ["Sopa de Ana", [{ nombre: "cebolla", cantidad: 2, unidad: "pieza" }], ["Pica la cebolla."], { nombre: "Libro de la abuela", url: "https://ejemplo.com/sopa", licencia: "CC BY 4.0" }]);
  assert.deepEqual(recetas.favoritas.map((f: any) => [f.nombre, f.autor]), [["Pozole de Beto", "Beto"]], "nombre y autor visible, no la receta ajena entera");
  assert.deepEqual(recetas.precios.map((p: any) => [p.ingrediente, p.centavos, p.cantidad, p.base]), [["Cebolla", 4000, 1000, "g"]]);
  assert.deepEqual(recetas.sin_contar.map((s: any) => [s.receta, s.ingrediente]), [[sopa, "sal"]]);
  // las fotos, con los bytes que ya estaban en la base
  const bytesDe = (ruta: string) => zip.get(ruta)?.toString();
  const area = leer("indice.json").contenido.find((x: any) => x.nombre === "Con fotos");
  assert.equal(bytesDe("foto_de_perfil.jpg"), "FOTO-perfil");
  assert.equal(leer("perfil.json").foto_de_perfil.archivo, "foto_de_perfil.jpg");
  assert.equal(bytesDe(`regalos/${persona}.png`), "FOTO-regalo");
  assert.equal(leer("regalos.json").personas.find((p: any) => p.id === persona).foto, `regalos/${persona}.png`);
  assert.equal(bytesDe(propia.foto), "FOTO-receta");
  assert.equal(bytesDe(`${area.ruta}/imagenes/${pieza}-foto.png`), "FOTO-registro");
  const enlaces = leer("enlaces.json");
  assert.deepEqual([enlaces.avisos.map((w: any) => [w.nombre, w.url, w.eventos]), enlaces.widgets.map((w: any) => [w.nombre, w.clase])], [[["Aviso a mi hoja", "https://ejemplo.com/hoja", ["creado"]]], [["Mi súper", "super"]]]);
  assert.deepEqual(leer("animo.json").recordatorios.map((r: any) => r.recordar), [true]);
  const todo = textoDe(zip);
  for (const ajeno of ["PRECIO-DE-BETO", "FOTO-beto", "secret_enc", "token_hash"]) assert.ok(!todo.includes(ajeno), `no debe traer «${ajeno}»`);
  assert.ok(zip.get("LEEME.md")!.toString().includes("recetas.json"));

  // con poco espacio para fotos, las que no caben se dicen y el resto de la descarga sigue completa
  const archivos = await exportarAqui(5);
  const omitidas: string[] = JSON.parse(archivos.get("indice.json")!.toString()).fotos_omitidas;
  assert.ok(omitidas.includes("foto_de_perfil.jpg") && omitidas.length >= 4, JSON.stringify(omitidas));
  assert.ok(![...archivos.keys()].some((k) => k.endsWith(".png") && archivos.get(k)!.length > 5), "ninguna foto pasa del tope");
  assert.ok(archivos.get("LEEME.md")!.toString().includes("no cupieron"));
  assert.ok(archivos.has("recetas.json") && archivos.has("regalos.json"));
});

test("exportar: el archivo se guarda cifrado, se baja una sola vez, solo su dueña con sesión reciente, y no con una llave", async () => {
  const exportacion = await exportar("ana");
  const nombre = (await readdir(carpeta)).find((f) => f.startsWith(exportacion))!;
  assert.ok(nombre.endsWith(".nex"));
  const crudo = await readFile(join(carpeta, nombre));
  assert.ok(!crudo.includes("PK\x03\x04") && !crudo.includes("Pedro") && !crudo.includes("Lecturas"), "en disco no se lee nada");
  assert.equal((await stat(join(carpeta, nombre))).mode & 0o077, 0, "solo el usuario del servidor lo abre");

  assert.equal((await bajar("beto", exportacion)).status, 404, "otra persona no la ve ni sabe que existe");
  assert.equal((await pedir(`/api/v1/exportaciones/${exportacion}/descargar`, { body: {} })).status, 401, "sin sesión");
  assert.equal((await pedir(`/api/v1/exportaciones/${exportacion}/descargar`, { body: {}, headers: { authorization: `Bearer ${ids.token}` } })).status, 403, "con llave, ni aparece");
  assert.equal((await bajar("ana", "no-es-un-id")).status, 404);
  // un formulario de otro sitio con la sesión de Ana no pasa: la descarga también va detrás del filtro contra CSRF, y no gasta la exportación
  const deOtroSitio = await app.request(`${ORIGEN}/api/v1/exportaciones/${exportacion}/descargar`, { method: "POST", headers: { origin: "https://otro.test", "content-type": "application/x-www-form-urlencoded", cookie: cookies.ana! }, body: "x=1" });
  assert.equal(deOtroSitio.status, 403);
  assert.equal((await deOtroSitio.json()).mensaje, "petición rechazada");
  // la sesión de hace dos horas no baja nada: hay que volver a entrar
  await sql(`update auth.session set "createdAt" = now() - interval '2 hours' where "userId" = $1`, [ids.ana]);
  const vieja = await bajar("ana", exportacion);
  assert.equal(vieja.status, 403);
  assert.equal(vieja.json.detalle.reautenticar, true);
  assert.equal((await pedir(`/api/v1/exportaciones/${exportacion}/descargar`, { body: {}, cookie: cookies.ana, headers: { "x-nodo-sondeo": "1" } })).status, 403, "el sondeo también exige sesión reciente");
  await entrar("ana");
  assert.equal((await pedir(`/api/v1/exportaciones/${exportacion}/descargar`, { body: {}, cookie: cookies.ana, headers: { "x-nodo-sondeo": "1" } })).status, 204, "el sondeo no gasta la descarga");
  const bien = await bajar("ana", exportacion);
  assert.equal(bien.status, 200);
  assert.ok(leerZip(bien.bytes).has("LEEME.md"));
  // de un solo uso: ni la misma sesión ni otra la vuelven a bajar, y el archivo y su clave ya no existen
  assert.equal((await bajar("ana", exportacion)).status, 404);
  await new Promise((r) => setTimeout(r, 50));
  assert.ok(!(await readdir(carpeta)).some((f) => f.startsWith(exportacion)), "se borró del disco al terminar");
  assert.equal((await sql("select file_key from export_files where id = $1", [exportacion]))[0].file_key, null);
  assert.deepEqual((await sql("select action from ledger where target_id = $1 order by id", [exportacion])).map((r) => r.action), ["export_request", "export_download"], "queda constancia en el libro");
  // tres por día: la cuarta espera
  const cuarta = await accion("ana", "nucleo.exportar_mis_datos");
  assert.equal(cuarta.status, 429, JSON.stringify(cuarta.json));
});

test("exportar: caduca a las 24 horas y un trabajo la borra del disco; con poco espacio o un archivo enorme falla sin dejar nada", async () => {
  await sql("update export_files set requested_at = now() - interval '3 days'");
  const exportacion = await exportar("ana");
  assert.ok((await readdir(carpeta)).some((f) => f.startsWith(exportacion)));
  await sql("update export_files set expires_at = now() - interval '1 minute' where id = $1", [exportacion]);
  assert.equal((await bajar("ana", exportacion)).status, 404, "vencida, no se entrega aunque el archivo siga ahí");
  await sql("update jobs set run_at = now() - interval '1 minute' where kind = 'limpiar_exportacion'");
  await trabajos();
  assert.ok(!(await readdir(carpeta)).some((f) => f.startsWith(exportacion)));
  assert.equal((await sql("select state, file_key from export_files where id = $1", [exportacion]))[0].state, "expired");
  assert.equal((await ok("ana", "nucleo.ver_mis_exportaciones")).exportaciones.find((e: any) => e.exportacion === exportacion).estado, "caducada");

  // un archivo huérfano de hace horas se barre; uno reciente no
  await writeFile(join(carpeta, "7c9e6679-7425-40de-944b-e07fc1f90ae7.nex.parcial"), "a medias");
  await writeFile(join(carpeta, "9b2f6679-7425-40de-944b-e07fc1f90ae7.nex.parcial"), "reciente");
  await utimes(join(carpeta, "7c9e6679-7425-40de-944b-e07fc1f90ae7.nex.parcial"), new Date(Date.now() - 3 * 3_600_000), new Date(Date.now() - 3 * 3_600_000));
  await sql("update export_files set requested_at = now() - interval '3 days'");
  const otra = await ok("ana", "nucleo.exportar_mis_datos");
  const conTopeChico = crearTrabajos({ pool: appDb, vapid: null, exportaciones: { pool: appDb, almacen: almacen(), exportador: exportarDatos, topeDeArchivo: 3000, topeTotal: 10_000_000 } });
  await conTopeChico.procesar();
  const fallida = (await ok("ana", "nucleo.ver_mis_exportaciones")).exportaciones.find((e: any) => e.exportacion === otra.exportacion);
  assert.equal(fallida.estado, "fallida");
  assert.match(fallida.error, /pasa de/);
  assert.ok(!(await readdir(carpeta)).some((f) => f.startsWith(otra.exportacion)), "ni un parcial");
  assert.equal((await bajar("ana", otra.exportacion)).status, 404);

  await sql("update export_files set requested_at = now() - interval '3 days'");
  const sinEspacio = await ok("ana", "nucleo.exportar_mis_datos");
  const lleno = crearTrabajos({ pool: appDb, vapid: null, exportaciones: { pool: appDb, almacen: almacen(), exportador: exportarDatos, topeDeArchivo: 1000, topeTotal: 500 } });
  await lleno.procesar();
  assert.match((await ok("ana", "nucleo.ver_mis_exportaciones")).exportaciones.find((e: any) => e.exportacion === sinEspacio.exportacion).error, /no hay espacio/);
  const quedan = await readdir(carpeta);
  assert.ok(!quedan.includes("7c9e6679-7425-40de-944b-e07fc1f90ae7.nex.parcial"), "el huérfano viejo se barrió");
  assert.ok(quedan.includes("9b2f6679-7425-40de-944b-e07fc1f90ae7.nex.parcial"), "el reciente podría estar escribiéndose: se queda");
  await rm(join(carpeta, "9b2f6679-7425-40de-944b-e07fc1f90ae7.nex.parcial"), { force: true });
});

test("ida y vuelta: lo exportado de un área vuelve a armarse con «armar_area» y una carga de registros", async () => {
  await sql("update export_files set requested_at = now() - interval '3 days'");
  const zip = leerZip((await bajar("ana", await exportar("ana"))).bytes);
  const indice = JSON.parse(zip.get("indice.json")!.toString());
  const area = indice.contenido.find((x: any) => x.nombre === "Lecturas");
  assert.deepEqual(area.orden_de_carga.filter((k: string) => k !== "notas"), ["libros", "lecturas"], "primero a lo que otras apuntan");
  const definicion = JSON.parse(zip.get(`${area.ruta}/definicion.json`)!.toString());
  assert.deepEqual(definicion.avisos, []);

  const nueva = await ok("ana", "nucleo.armar_area", { espacio: ids.personalAna, nombre: "Lecturas copia", definicion: definicion.definicion, motivo: "vuelvo a cargarla" });
  const nuevosIds = new Map<string, string>(); // id viejo → id nuevo
  for (const clave of area.orden_de_carga.filter((k: string) => k !== "notas")) {
    const coleccion = JSON.parse(zip.get(`${area.ruta}/colecciones/${clave}.json`)!.toString());
    const registros = coleccion.registros.filter((r: any) => !r.archivado);
    const campos = coleccion.coleccion.esquema.campos;
    const cargados = await ok("ana", "nucleo.crear_registros", {
      coleccion: nueva.colecciones[clave],
      registros: registros.map((r: any) => ({ datos: Object.fromEntries(Object.entries(r.datos).map(([k, v]) => [k, campos[k]?.tipo === "relacion" && typeof v === "string" ? nuevosIds.get(v) : v])) })),
      unidad: "centavos",
      motivo: "vuelvo a cargarla",
    });
    registros.forEach((r: any, i: number) => nuevosIds.set(r.id, cargados.registros[i].registro));
  }
  const leer = async (coleccion: string) => (await ok("ana", "nucleo.leer_registros", { coleccion, limite: 100 })).registros.map((r: any) => r.datos).sort((a: any, b: any) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  const original = await leer(ids.cLibros);
  assert.deepEqual(await leer(nueva.colecciones.libros), original, "los libros, con su dinero en centavos, igual");
  const viejo = (await leer(ids.cLecturas))[0];
  const copia = (await leer(nueva.colecciones.lecturas))[0];
  assert.deepEqual({ ...copia, libro: undefined }, { ...viejo, libro: undefined });
  assert.equal(copia.libro, nuevosIds.get(viejo.libro), "la relación apunta al libro nuevo");
  assert.equal((await sql("select count(*)::int as n from dashboards where area_id = $1", [nueva.area]))[0].n, 1, "y su tablero");
});

test("soporte: sin consentimiento no hay nada; con él, solo lectura, contada y visible para quien concedió, y se revoca a media sesión", async () => {
  assert.equal((await accion("eli", "nucleo.abrir_soporte", { espacio: ids.casa, motivo: "curiosidad" })).status, 403, "quien no es operador no abre nada");
  assert.equal((await pedir("/api/v1/acciones/nucleo.abrir_soporte", { body: { espacio: ids.casa, motivo: "con llave" }, headers: { authorization: `Bearer ${ids.token}` } })).status, 403);
  const sin = await accion("dani", "nucleo.abrir_soporte", { espacio: ids.casa, motivo: "sin permiso de nadie" });
  assert.equal(sin.status, 403, "la operadora, sin concesión, recibe lo mismo que cualquier cuenta");
  assert.match(sin.json.mensaje, /no ha concedido/);
  assert.equal((await accion("dani", "nucleo.leer_registros", { coleccion: ids.cCompras })).status, 404, "y no ve nada");
  // quien no es dueña del espacio no concede (Ana es miembro de Casa)
  assert.equal((await accion("ana", "nucleo.conceder_soporte", { espacio: ids.casa })).status, 403);
  assert.equal((await accion("beto", "nucleo.conceder_soporte", { espacio: ids.casa, horas: 200 })).status, 400, "hasta 7 días");

  const dada = await ok("beto", "nucleo.conceder_soporte", { espacio: ids.casa, nota: "no me deja ver mi lista" });
  assert.ok(new Date(dada.vence).getTime() - Date.now() > 23 * 3_600_000, "24 horas por omisión");
  const visibleParaOperadora = (await ok("dani", "nucleo.listar_soporte")).concesiones;
  assert.deepEqual(visibleParaOperadora.map((c: any) => [c.espacio, c.concedida_por, c.nota, c.vigente]), [["Casa", "Beto", "no me deja ver mi lista", true]]);
  const sesion = await ok("dani", "nucleo.abrir_soporte", { espacio: ids.casa, motivo: "recuperar la lista de compras", horas: 1 });
  const leidos = await ok("dani", "nucleo.leer_registros", { coleccion: ids.cCompras });
  assert.deepEqual(leidos.registros.map((r: any) => r.datos.cosa), ["leche"]);
  const escribe = await accion("dani", "nucleo.crear_registro", { coleccion: ids.cCompras, datos: { cosa: "intruso" }, motivo: "no debería" });
  assert.equal(escribe.status, 403);
  assert.equal((await accion("dani", "nucleo.archivar_area", { area: ids.compras, version: 1, motivo: "no" })).status, 403);
  assert.equal((await sql("select count(*)::int as n from records where collection_id = $1", [ids.cCompras]))[0].n, 1);
  assert.equal((await accion("dani", "nucleo.leer_registros", { coleccion: ids.cLibros })).status, 404, "otro espacio: nada");

  // Beto ve la concesión, la sesión, el motivo y qué hizo la operadora
  const vistoPorBeto = await ok("beto", "nucleo.listar_soporte");
  assert.equal(vistoPorBeto.concesiones.length, 1);
  assert.equal(vistoPorBeto.sesiones.length, 1);
  assert.equal(vistoPorBeto.sesiones[0].motivo, "recuperar la lista de compras");
  assert.equal(vistoPorBeto.sesiones[0].operador, "Dani");
  assert.equal(vistoPorBeto.sesiones[0].vigente, true);
  assert.ok(vistoPorBeto.sesiones[0].acciones.some((a: any) => a.accion === "nucleo.leer_registros" && a.veces === 1));
  assert.deepEqual((await sql("select action from ledger where workspace_id = $1 and action like 'support_%' order by id", [ids.casa])).map((r) => r.action), ["support_grant", "support_open"]);
  assert.deepEqual((await ok("ana", "nucleo.listar_soporte")).sesiones, [], "Ana es miembro, no dueña: no lo ve");

  // revocar a media sesión: el acceso se va en la misma petición
  assert.equal((await ok("ana", "nucleo.revocar_soporte", { concesion: dada.concesion })).revocada, false, "no es suya");
  assert.equal((await ok("beto", "nucleo.revocar_soporte", { concesion: dada.concesion })).revocada, true);
  assert.equal((await accion("dani", "nucleo.leer_registros", { coleccion: ids.cCompras })).status, 404);
  assert.equal((await accion("dani", "nucleo.abrir_soporte", { espacio: ids.casa, motivo: "otra vez" })).status, 403);
  const final = await ok("beto", "nucleo.listar_soporte");
  assert.equal(final.concesiones[0].vigente, false);
  assert.equal(final.sesiones[0].vigente, false);
  assert.equal(final.sesiones[0].cerrada_por, "dueno");
  // y una sesión que cierra la operadora o la dueña sigue funcionando por su acción
  await ok("beto", "nucleo.conceder_soporte", { espacio: ids.casa, horas: 1 });
  const otra = await ok("dani", "nucleo.abrir_soporte", { espacio: ids.casa, motivo: "segunda", horas: 1 });
  assert.equal((await ok("beto", "nucleo.cerrar_soporte", { sesion: otra.sesion })).cerrada, true);
  assert.equal((await accion("dani", "nucleo.leer_registros", { coleccion: ids.cCompras })).status, 404);
  void sesion;
});

test("borrar la cuenta: hay que decidir lo compartido, escribir la frase y tener sesión reciente; queda desactivada y se puede cancelar", async () => {
  ids.club = (await ok("ana", "nucleo.crear_espacio", { nombre: "Club" })).espacio;
  await sql("insert into memberships (workspace_id, user_id, role) values ($1, $2, 'member')", [ids.club, ids.eli]);
  const revision = await ok("ana", "nucleo.revisar_borrado_de_cuenta");
  assert.equal(revision.frase, "borrar la cuenta de ana");
  assert.equal(revision.dias_de_gracia, 30);
  assert.equal(revision.puede_pedirlo, true);
  assert.deepEqual(revision.hay_que_decidir.map((e: any) => [e.nombre, e.miembros.map((m: any) => m.nombre_de_usuario)]), [["Club", ["eli"]]]);
  assert.equal(revision.se_borra_con_todo[0].nombre, "Personal");
  assert.ok(revision.se_borra_con_todo[0].areas >= 2 && revision.se_borra_con_todo[0].registros >= 15);
  assert.equal((await ok("dani", "nucleo.revisar_borrado_de_cuenta")).puede_pedirlo, false, "la única operadora no puede");

  const frase = revision.frase;
  const con = (cuerpo: object, quien = "ana") => accion(quien, "nucleo.borrar_cuenta", cuerpo);
  const sinPlan = await con({ frase });
  assert.equal(sinPlan.status, 400);
  assert.match(sinPlan.json.mensaje, /Club/);
  assert.equal((await con({ frase: "borrar mi cuenta", espacios: [{ espacio: ids.club, accion: "eliminar" }] })).status, 400, "la frase tal cual");
  assert.equal((await con({ frase, espacios: [{ espacio: ids.club, accion: "transferir" }] })).status, 400, "transferir pide a quién");
  assert.equal((await con({ frase, espacios: [{ espacio: ids.club, accion: "transferir", a: ids.beto }] })).status, 400, "a alguien que no es miembro, no");
  assert.equal((await con({ frase: "borrar la cuenta de ana", espacios: [] }, "beto")).status, 400, "la frase es la de cada cuenta");
  await sql(`update auth.session set "createdAt" = now() - interval '2 hours' where "userId" = $1`, [ids.ana]);
  const vieja = await con({ frase, espacios: [{ espacio: ids.club, accion: "transferir", a: ids.eli }] });
  assert.equal(vieja.status, 403);
  assert.equal(vieja.json.detalle.reautenticar, true);
  assert.equal((await sql("select count(*)::int as n from profiles where deletion_requested_at is not null"))[0].n, 0, "nada de lo anterior dejó rastro");
  await entrar("ana");

  const pedido = await con({ frase: "  Borrar  la cuenta de ANA ", espacios: [{ espacio: ids.club, accion: "transferir", a: ids.eli }] });
  assert.equal(pedido.status, 200, JSON.stringify(pedido.json));
  const dias = (new Date(pedido.json.se_borra_el).getTime() - Date.now()) / 86_400_000;
  assert.ok(dias > 29.9 && dias <= 30);
  assert.equal((await sql("select owner_id from workspaces where id = $1", [ids.club]))[0].owner_id, ids.eli, "la propiedad pasó en el acto");

  // desactivada: la sesión murió, las llaves no entran y, al volver a entrar, solo hay estado, exportar y cancelar
  assert.equal((await accion("ana", "nucleo.quien_soy")).status, 401, "se cerró la sesión");
  assert.equal((await pedir("/api/v1/acciones/nucleo.quien_soy", { body: {}, headers: { authorization: `Bearer ${ids.token}` } })).status, 401, "la llave ya no entra");
  await entrar("ana");
  assert.equal((await accion("ana", "nucleo.quien_soy")).status, 200);
  const bloqueada = await accion("ana", "nucleo.listar_areas");
  assert.equal(bloqueada.status, 403);
  assert.equal(bloqueada.json.detalle.cuenta, "en_borrado");
  assert.equal((await accion("ana", "nucleo.crear_espacio", { nombre: "Nuevo" })).status, 403);
  const estado = await ok("ana", "nucleo.estado_de_cuenta");
  assert.equal(estado.estado, "borrado_solicitado");
  assert.equal(estado.espacios_que_se_eliminan.length, 0);
  // en el plazo todavía puede llevarse sus datos
  const exportacion = await exportar("ana");
  assert.equal((await bajar("ana", exportacion)).status, 200);
  await sql("update export_files set requested_at = now() - interval '3 days'");
  // y cancelar: todo vuelve a servir (lo transferido no se revierte)
  assert.equal((await ok("ana", "nucleo.cancelar_borrado_de_cuenta")).cancelado, true);
  assert.equal((await accion("ana", "nucleo.listar_areas")).status, 200);
  assert.equal((await pedir("/api/v1/acciones/nucleo.quien_soy", { body: {}, headers: { authorization: `Bearer ${ids.token}` } })).status, 200, "la llave vuelve");
  assert.equal((await ok("ana", "nucleo.cancelar_borrado_de_cuenta")).cancelado, false);
});

test("borrar la cuenta: pasado el plazo un trabajo la borra de verdad, con su Finanzas y sus archivos, y deja lo ajeno sin su nombre", async () => {
  await ok("ana", "nucleo.borrar_cuenta", { frase: "borrar la cuenta de ana", espacios: [] });
  await entrar("ana");
  const exportacion = await exportar("ana"); // un archivo de exportación en disco que debe irse con ella
  assert.ok((await readdir(carpeta)).some((f) => f.startsWith(exportacion)));
  assert.equal((await sql("select count(*)::int as n from jobs where kind = 'borrar_cuenta'"))[0].n, 0);

  // antes del plazo no pasa nada
  await trabajos();
  assert.equal((await sql("select count(*)::int as n from profiles where user_id = $1", [ids.ana]))[0].n, 1);
  // el plazo se cumple
  await sql("update profiles set deletion_requested_at = now() - interval '31 days', deletion_purge_at = now() - interval '1 minute' where user_id = $1", [ids.ana]);
  const { fallidos } = await trabajos();
  assert.equal(fallidos, 0);
  assert.equal((await sql("select count(*)::int as n from profiles where user_id = $1", [ids.ana]))[0].n, 0);
  assert.equal((await sql('select count(*)::int as n from auth."user" where id = $1', [ids.ana]))[0].n, 0);
  for (const t of ["session", "account", "passkey", '"oauthAccessToken"', '"oauthRefreshToken"', '"oauthConsent"', '"oauthClient"']) assert.equal((await sql(`select count(*)::int as n from auth.${t} where "userId" = $1`, [ids.ana]))[0].n, 0, t);
  assert.equal((await sql("select count(*)::int as n from auth.verification where identifier ilike 'ana@%'"))[0].n, 0);
  assert.deepEqual((await readdir(carpeta)).filter((f) => f.includes(".nex")), [], "ni un archivo de exportación de ella");
  assert.equal((await sql("select count(*)::int as n from agent_keys where user_id = $1", [ids.ana]))[0].n, 0);
  assert.equal((await sql("select count(*)::int as n from connections")).at(0)!.n, 0);
  assert.equal((await sql("select count(*)::int as n from records where collection_id = any($1)", [[ids.cLibros, ids.cLecturas, ids.cMovimientos]]))[0].n, 0, "su personal y su Finanzas se fueron");
  assert.equal((await sql("select count(*)::int as n from workspaces where id = $1", [ids.personalAna]))[0].n, 0);
  assert.deepEqual((await sql("select kind from purges order by kind")).map((r) => r.kind), ["espacio", "persona"]);

  // en Casa (de Beto, donde Ana era miembro) todo sigue, y su paso lo dice el libro sin su nombre
  assert.deepEqual((await ok("beto", "nucleo.leer_registros", { coleccion: ids.cCompras })).registros.map((r: any) => r.datos.cosa), ["leche"]);
  assert.equal((await sql("select count(*)::int as n from ledger where workspace_id = $1 and action = 'delete_account'", [ids.casa]))[0].n, 1);
  const libro = (await ok("beto", "nucleo.ver_libro", { area: ids.compras, limite: 50 })).renglones;
  assert.ok(libro.every((r: any) => r.autor.persona !== "Ana"));
  // y ya no entra
  const intento = await pedir("/api/auth/sign-in/email", { body: { email: "ana@ejemplo.test", password: CLAVE } });
  assert.notEqual(intento.status, 200);
});

test("cuenta: con el segundo factor encendido, entrar con contraseña pide el código; cambiar contraseña y cerrar sesiones ya existen", async () => {
  const { createOTP } = await import("@better-auth/utils/otp");
  const { base32 } = await import("@better-auth/utils/base32");
  await registrar("fer");
  const habilitar = await pedir("/api/auth/two-factor/enable", { body: { password: CLAVE }, cookie: cookies.fer });
  assert.equal(habilitar.status, 200, JSON.stringify(habilitar.json));
  const secreto = new TextDecoder().decode(base32.decode(new URL(habilitar.json.totpURI).searchParams.get("secret")!));
  const codigo = () => createOTP(secreto, { digits: 6, period: 30 }).totp();
  // hasta confirmar un código el segundo factor no vale
  const confirmado = await pedir("/api/auth/two-factor/verify-totp", { body: { code: await codigo() }, cookie: cookies.fer });
  assert.equal(confirmado.status, 200, JSON.stringify(confirmado.json));
  await pedir("/api/auth/sign-out", { body: {}, cookie: cookies.fer });
  const entrada = await pedir("/api/auth/sign-in/email", { body: { email: "fer@ejemplo.test", password: CLAVE } });
  assert.equal(entrada.json.twoFactorRedirect, true, "pide el código");
  assert.equal((await accion("fer", "nucleo.quien_soy")).status, 401, "sin código no hay sesión");
  const dentro = await pedir("/api/auth/two-factor/verify-totp", { body: { code: await codigo() }, cookie: entrada.cookie });
  assert.equal(dentro.status, 200, JSON.stringify(dentro.json));
  cookies.fer = dentro.cookie || entrada.cookie;
  assert.equal((await accion("fer", "nucleo.quien_soy")).status, 200);
  // lo demás de la cuenta lo da la librería: sesiones y contraseña
  assert.equal((await pedir("/api/auth/list-sessions", { cookie: cookies.fer })).status, 200);
  const cambio = await pedir("/api/auth/change-password", { body: { currentPassword: CLAVE, newPassword: "otra-clave-larga-de-prueba", revokeOtherSessions: true }, cookie: cookies.fer });
  assert.equal(cambio.status, 200, JSON.stringify(cambio.json));
});

test("cuenta: desactivar el segundo factor la valida el servidor: sin contraseña o con una mala no se apaga", async () => {
  await registrar("gus");
  assert.equal((await pedir("/api/auth/two-factor/enable", { body: { password: CLAVE }, cookie: cookies.gus })).status, 200);
  assert.equal((await pedir("/api/auth/two-factor/disable", { body: {}, cookie: cookies.gus })).status, 400, "sin contraseña");
  assert.equal((await pedir("/api/auth/two-factor/disable", { body: { password: "no-es-la-clave-123" }, cookie: cookies.gus })).status, 400, "contraseña mala");
  assert.equal((await pedir("/api/auth/two-factor/disable", { body: { password: CLAVE }, cookie: cookies.gus })).status, 200, "con la buena");
});
