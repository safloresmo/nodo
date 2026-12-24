import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import { acciones as accionesAuto } from "@nodo/auto";
import { acciones as accionesCasa } from "@nodo/casa";
import { type Pool, applyChange, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones as accionesFinanzas } from "@nodo/finanzas";
import { acciones } from "@nodo/nucleo";
import { createRegistry } from "@nodo/plugin-sdk";
import { acciones as accionesSalud } from "@nodo/salud";
import type { Hono } from "hono";
import type pg from "pg";
import { createApp } from "../src/app.ts";
import { calcularWidgetNodo, esMostrable } from "../src/widgets-nodo.ts";
import { INVITATION_HEADER, authPool, createAuth, migrateAuth } from "../src/auth.ts";

// Los widgets de Nodo (los siete del iPhone) contra la API levantada y Postgres real: permisos, área ajena, quien pierde el acceso
// y, sobre todo, que ningún importe ni nombre de medicina viaje en el JSON sin su casilla ni en la pantalla de bloqueo.
const ORIGEN = "http://localhost:3000";
const INVITACION = "codigo-de-prueba";
const MEDICINA = "Presionilex";
const CLASES = ["puedes", "dia", "toma", "pagos", "super", "comida", "auto"] as const;

let base: Base;
let appDb: Pool;
let authDb: pg.Pool;
let app: Hono;
let registry: ReturnType<typeof createRegistry>;
const cookie = {} as Record<"ana" | "beto", string>;
const yo = {} as Record<"ana" | "beto", string>;
const area = {} as Record<"finanzas" | "salud" | "casa" | "auto", string>;
let espacio = "";

async function pedir(path: string, o: { body?: unknown; cookie?: string; headers?: Record<string, string> } = {}) {
  const res = await app.request(ORIGEN + path, {
    method: o.body === undefined ? "GET" : "POST",
    headers: { ...(o.body === undefined ? {} : { "content-type": "application/json" }), ...(o.cookie ? { cookie: o.cookie } : {}), ...o.headers },
    body: o.body === undefined ? undefined : JSON.stringify(o.body),
  });
  const texto = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(texto);
  } catch {}
  return { status: res.status, json, texto, headers: res.headers, cookie: res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ") };
}
const como = (quien: "ana" | "beto") => async (accion: string, body: unknown = {}) => (await pedir(`/api/v1/acciones/${accion}`, { body, cookie: cookie[quien] })).json;
const ana = como("ana");
const beto = como("beto");
const dia = (n: number) => new Date(Date.parse(`${new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date())}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

const crear = async (clase: (typeof CLASES)[number], extra: Record<string, unknown> = {}, quien = ana) => {
  const modulo = { puedes: "finanzas", pagos: "finanzas", toma: "salud", super: "casa", comida: "casa", auto: "auto", dia: null }[clase];
  const w = await quien("nucleo.crear_widget_nodo", { clase, ...(modulo ? { area: area[modulo as keyof typeof area] } : {}), ...extra });
  assert.ok(w.token, `${clase}: ${JSON.stringify(w)}`);
  return w as { widget: string; token: string; direcciones: { json: string } };
};
const ver = async (w: { direcciones: { json: string } }, bloqueo = false) => pedir(w.direcciones.json + (bloqueo ? "?p=bloqueo" : ""));

before(async () => {
  base = await startDatabase();
  await migrateAuth(base.adminUrl);
  appDb = createPool(base.appUrl, 6);
  authDb = authPool(base.authUrl);
  const auth = createAuth({ authDb, appDb, baseURL: ORIGEN, secret: randomBytes(32).toString("hex"), invitation: INVITACION, rateLimit: false });
  registry = createRegistry([...acciones, ...accionesFinanzas, ...accionesSalud, ...accionesCasa, ...accionesAuto]);
  app = createApp({ pool: appDb, auth, registry, origin: ORIGEN, maxPerMinute: 100000 });
  for (const nombre of ["ana", "beto"] as const) {
    const r = await pedir("/api/auth/sign-up/email", { body: { email: `${nombre}@ejemplo.test`, password: "una-clave-larga-de-prueba", name: nombre, username: nombre }, headers: { origin: ORIGEN, [INVITATION_HEADER]: INVITACION } });
    assert.equal(r.status, 200);
    cookie[nombre] = r.cookie;
    yo[nombre] = r.json.user.id;
  }
  espacio = (await ana("nucleo.listar_espacios")).espacios[0].espacio;
  const crearCol = (coleccion: string, data: Record<string, unknown>, unit?: "centavos") => withActor(appDb, { userId: yo.ana }, (tx) => applyChange(tx, { collectionId: coleccion, change: { kind: "create", data }, reason: "preparo la prueba", ...(unit ? { unit } : {}) })).then((r) => r.recordId as string);

  // Finanzas: efectivo en el banco, el próximo ingreso en 9 días y tres cargos fijos
  const fin = await ana("finanzas.crear_finanzas", { espacio, motivo: "prueba" });
  area.finanzas = fin.area;
  const cuenta = await crearCol(fin.colecciones.cuentas, { nombre: "Banco", clase: "corriente", moneda: "MXN" }, "centavos");
  await ana("finanzas.saldo_inicial", { area: fin.area, cuenta: "Banco", saldo: "5000.00", fecha: dia(-30), motivo: "prueba" });
  await crearCol(fin.colecciones.ingresos_recurrentes, { nombre: "Quincena", clase: "sueldo", monto: 800000, moneda: "MXN", frecuencia: "mensual", siguiente_fecha: dia(9), cuenta, estado: "activo" }, "centavos");
  for (const [nombre, monto, d] of [["Música", 10000, 1], ["Luz", 50000, 3], ["Gimnasio", 40000, 5]] as const) {
    await crearCol(fin.colecciones.recurrentes, { nombre, monto, moneda: "MXN", frecuencia: "mensual", siguiente_fecha: dia(d), cuenta, estado: "activo" }, "centavos");
  }
  // Salud: una medicina de dos tomas al día
  const sal = await ana("salud.crear_salud", { espacio, motivo: "prueba" });
  area.salud = sal.area;
  await crearCol(sal.colecciones.medicinas, { nombre: MEDICINA, forma: "Cápsula", color: "Azul", trae: 28, quedan: 20, por_toma: 1, horarios: ["00:05|Madrugada", "23:55|Noche"], activa: true });
  // Casa: el súper y el menú
  const casa = await ana("casa.crear_casa", { espacio, motivo: "prueba" });
  area.casa = casa.area;
  for (const cosa of ["Pan", "Café", "Una lista de compras con un nombre larguísimo que no cabe en ningún widget del mundo"]) await ana("casa.anadir_al_super", { area: casa.area, cosa, cantidad: "2 kg", motivo: "prueba" });
  await ana("casa.poner_en_menu", { area: casa.area, fecha: dia(0), momento: "comida", nombre: "Enmoladas", motivo: "prueba" });
  await ana("casa.poner_en_menu", { area: casa.area, fecha: dia(1), momento: "comida", nombre: "Lentejas", motivo: "prueba" });
  // Auto
  const au = await ana("auto.crear_auto", { espacio, motivo: "prueba" });
  area.auto = au.area;
  await ana("auto.definir_auto", { area: au.area, nombre: "Norvia Alba", tipo: "Sedán", color: "Azul", motor: "Gasolina", motivo: "prueba" });
});

after(async () => {
  await appDb?.end();
  await authDb?.end();
  await base?.stop();
});

test("se crean los siete, se listan con su clase y casillas y nunca muestran el enlace", async () => {
  for (const clase of CLASES) {
    const w = await crear(clase, { con_importes: clase === "puedes" });
    assert.match(w.token, /^nodo_w_[A-Za-z0-9]{40}$/);
    const lista = (await ana("nucleo.listar_widgets")).widgets;
    const mio = lista.find((x: any) => x.widget === w.widget);
    assert.deepEqual([mio.clase, mio.bloque, mio.bloque_existe, mio.estado, mio.con_importes, mio.con_medicinas], [clase, null, true, "vigente", clase === "puedes", false]);
    assert.ok(!JSON.stringify(lista).includes(w.token.slice(7)));
    const r = await ver(w);
    assert.equal(r.status, 200, clase);
    assert.deepEqual([r.json.v, r.json.clase], [2, clase]);
    assert.ok(["ok", "vacio"].includes(r.json.estado), `${clase}: ${r.texto}`);
    // sin cookies, y ninguna caché compartida puede guardar un secreto
    assert.equal(r.headers.get("set-cookie"), null);
    assert.match(r.headers.get("cache-control") ?? "", /private/);
    assert.equal(r.headers.get("x-robots-tag"), "noindex");
  }
});

test("los siete traen datos de verdad con sus casillas encendidas", async () => {
  const todo = { con_importes: true, con_medicinas: true };
  const j = async (c: (typeof CLASES)[number]) => (await ver(await crear(c, todo))).json;
  const p = await j("puedes");
  assert.equal(p.estado, "ok", JSON.stringify(p));
  assert.match(p.datos.por_dia, /^\$/);
  assert.match(p.datos.total, /^\$/);
  assert.equal(p.datos.dias_al_pago, 9);
  assert.ok(p.datos.forma.length >= 2 && p.datos.forma.every((x: number) => x >= 0 && x <= 1));
  const pg = await j("pagos");
  assert.deepEqual(pg.datos.pagos.slice(0, 3).map((x: any) => x.concepto), ["Música", "Luz", "Gimnasio"]);
  assert.match(pg.datos.pagos[0].monto, /\$100/);
  assert.match(pg.datos.total_semana, /\$1,000/);
  const t = await j("toma");
  assert.equal(t.estado, "ok", JSON.stringify(t));
  assert.ok(t.datos.tomas.some((x: any) => x.nombre === MEDICINA));
  assert.ok(t.refrescar_seg >= 60 && t.refrescar_seg <= 6 * 3600);
  const s = await j("super");
  assert.equal(s.datos.n, 3);
  assert.ok(s.datos.cosas.every((x: any) => x.cosa.length <= 40), "los nombres largos se recortan");
  const c = await j("comida");
  assert.equal(c.datos.hoy.nombre, "Enmoladas");
  assert.equal(c.datos.despues[0].nombre, "Lentejas");
  const a = await j("auto");
  assert.deepEqual([a.datos.nombre, a.datos.tipo], ["Norvia Alba", "sedan"]);
  assert.match(a.datos.color, /^#[0-9A-F]{6}$/i);
  assert.equal((await j("dia")).clase, "dia");
});

test("sin sus casillas ningún importe ni nombre de medicina viaja en el JSON", async () => {
  for (const clase of CLASES) {
    const w = await crear(clase);
    const r = await ver(w);
    assert.doesNotMatch(r.texto, /\$|MXN|Presionil/, `${clase}: ${r.texto}`);
    assert.deepEqual(r.json.oculto, { importes: true, medicinas: true }, clase);
    // las cantidades de dinero tampoco van sueltas: ni la tira ni los pagos las dicen
    if (clase === "puedes") assert.deepEqual(Object.keys(r.json.datos).sort(), ["dias_al_pago", "forma", "hasta_texto", "negativo", "sin_margen"]);
    if (clase === "pagos") assert.ok(r.json.datos.pagos.every((x: any) => !("monto" in x)) && !("total_semana" in r.json.datos));
    if (clase === "toma") assert.ok(r.json.datos.tomas.every((x: any) => !("nombre" in x)));
  }
});

test("cada casilla destapa solo lo suyo", async () => {
  const soloImportes = await ver(await crear("pagos", { con_importes: true, con_medicinas: false }));
  assert.match(soloImportes.texto, /\$100/);
  assert.deepEqual(soloImportes.json.oculto, { importes: false, medicinas: true });
  const soloMedicinas = await ver(await crear("toma", { con_importes: false, con_medicinas: true }));
  assert.ok(soloMedicinas.texto.includes(MEDICINA));
  assert.deepEqual(soloMedicinas.json.oculto, { importes: true, medicinas: false });
  const dia = await ver(await crear("dia", { con_medicinas: false }));
  assert.ok(!dia.texto.includes(MEDICINA));
});

test("en la pantalla de bloqueo no hay importes ni medicinas aunque las casillas estén puestas", async () => {
  for (const clase of CLASES) {
    const w = await crear(clase, { con_importes: true, con_medicinas: true });
    const inicio = await ver(w);
    const bloqueo = await ver(w, true);
    assert.equal(bloqueo.status, 200);
    assert.doesNotMatch(bloqueo.texto, /\$|MXN|Presionil/, `${clase} bloqueo: ${bloqueo.texto}`);
    assert.deepEqual(bloqueo.json.oculto, { importes: true, medicinas: true }, clase);
    if (clase === "puedes" || clase === "pagos") assert.match(inicio.texto, /\$/, `${clase} inicio`);
    if (clase === "toma") assert.ok(inicio.texto.includes(MEDICINA));
  }
});

test("no se crea sobre un área ajena ni de otro módulo, y quien pierde el acceso deja de ver el widget", async () => {
  const ajena = await beto("nucleo.crear_widget_nodo", { clase: "super", area: area.casa });
  assert.ok(!ajena.token, JSON.stringify(ajena));
  const otro = await ana("nucleo.crear_widget_nodo", { clase: "super", area: area.finanzas });
  assert.ok(!otro.token, JSON.stringify(otro));
  const sinArea = await ana("nucleo.crear_widget_nodo", { clase: "puedes" });
  assert.ok(!sinArea.token, JSON.stringify(sinArea));

  const inv = await ana("nucleo.invitar", { espacio, rol: "miembro", areas: [{ area: area.casa, nivel: "leer" }], motivo: "Beto" });
  await beto("nucleo.aceptar_invitacion", { token: inv.token });
  const w = await crear("super", {}, beto);
  const antes = await ver(w);
  assert.equal(antes.json.estado, "ok", antes.texto);
  assert.equal(antes.json.datos.n, 3);
  await ana("nucleo.cambiar_permiso", { espacio, usuario: yo.beto, areas: [{ area: area.casa, nivel: null }], motivo: "ya no" });
  const despues = await ver(w);
  assert.equal(despues.status, 200);
  assert.deepEqual([despues.json.estado, despues.json.datos, despues.json.abrir], ["sin_acceso", null, null]);
  assert.ok(!despues.texto.includes("Pan"));
  const lista = (await beto("nucleo.listar_widgets")).widgets.find((x: any) => x.widget === w.widget);
  assert.equal(lista.area, null);
});

test("lo inexistente, lo falso y lo revocado dan el mismo 404, y el .txt y .ics no existen para un widget de Nodo", async () => {
  const w = await crear("super");
  const txt = await pedir(w.direcciones.json.replace(".json", ".txt"));
  assert.equal(txt.status, 400);
  await ana("nucleo.revocar_widget", { widget: w.widget });
  const revocado = await ver(w);
  const falso = await pedir(`/w/nodo_w_${"a".repeat(40)}.json`);
  assert.deepEqual([revocado.status, falso.status], [404, 404]);
  assert.equal(revocado.texto, falso.texto);
  assert.equal((await pedir(w.direcciones.json.replace(".json", "/foto"))).status, 404);
  assert.equal((await ana("nucleo.eliminar_widget", { widget: w.widget })).widget, w.widget);
});

test("la foto sale por el mismo enlace, solo en los widgets que la tienen, y sin foto es un 404", async () => {
  const comida = await crear("comida");
  const sin = await pedir(comida.direcciones.json.replace(".json", "/foto"));
  assert.equal(sin.status, 404);
  const super_ = await crear("super");
  assert.equal((await pedir(super_.direcciones.json.replace(".json", "/foto"))).status, 404);
  const hoyJson = (await ver(comida)).json;
  assert.equal(hoyJson.foto, false);
});

test("el límite de lecturas por minuto sigue valiendo", async () => {
  const w = await crear("auto");
  let ultimo = 200;
  for (let i = 0; i < 35; i++) ultimo = (await ver(w)).status;
  assert.equal(ultimo, 429);
});

test("la vista previa de la galería da lo mismo que el enlace, solo con sesión y con las casillas que se prueban", async () => {
  const url = (q: string) => `/api/widgets-nodo/vista?${q}`;
  assert.equal((await pedir(url(`clase=pagos&area=${area.finanzas}`))).status, 401);
  assert.equal((await pedir(url(`clase=pagos&area=${area.finanzas}`), { cookie: cookie.ana, headers: { authorization: "Bearer nodo_x" } })).status, 404);
  assert.equal((await pedir(url("clase=pagos&area=no-es-un-id"), { cookie: cookie.ana })).status, 404);
  const sin = await pedir(url(`clase=pagos&area=${area.finanzas}`), { cookie: cookie.ana });
  const con = await pedir(url(`clase=pagos&area=${area.finanzas}&importes=1`), { cookie: cookie.ana });
  const bloqueo = await pedir(url(`clase=pagos&area=${area.finanzas}&importes=1&p=bloqueo`), { cookie: cookie.ana });
  assert.doesNotMatch(sin.texto, /\$/);
  assert.match(con.texto, /\$100/);
  assert.doesNotMatch(bloqueo.texto, /\$/);
  assert.equal(sin.headers.get("cache-control"), "no-store");
  // el área de otra persona no se ve ni con su id
  const ajena = await pedir(url(`clase=super&area=${area.casa}`), { cookie: cookie.beto });
  assert.equal(ajena.json.estado === "ok", false);
});

test("«Tu día» sin importes deja fuera lo que habla de dinero aunque el texto traiga la cifra, y sin medicinas lo de medicinas", () => {
  const r = (tipo: string, texto: string, detalle?: string) => ({ tipo, texto, ...(detalle ? { detalle } : {}) });
  assert.equal(esMostrable(r("info", "Llevas $24,645.00 gastados este mes"), false, false), false);
  assert.equal(esMostrable(r("vence", "Pago de Luz", "$500.00"), false, false), false);
  assert.equal(esMostrable(r("vence", "Pago de Luz"), false, false), true);
  assert.equal(esMostrable(r("toma", `Toma ${MEDICINA}`), true, false), false);
  assert.equal(esMostrable(r("toma", `Toma ${MEDICINA}`), true, true), true);
  assert.equal(esMostrable(r("trabajo_turno", "Turno 9:00"), false, false), true);
  assert.equal(esMostrable(r("racha", "Tu racha"), true, true), false);
  assert.equal(esMostrable(r("info", "Llevas $24,645.00 gastados este mes"), true, false), true);
});

// ---- Según la hora ----------------------------------------------------------------------------------------------------------------

/** Hoy a esa hora de Ciudad de México (UTC−6, sin horario de verano). */
const a = (hora: string) => new Date(`${dia(0)}T${hora}:00-06:00`);
const segun = (hora: string, quien: "ana" | "beto" = "ana") =>
  calcularWidgetNodo(appDb, registry, { userId: yo[quien], keyId: null, nombre: "Según la hora", clase: "segun_hora", areaId: "", conImportes: false, conMedicinas: true }, "inicio", a(hora));

test("«Según la hora» elige por la hora local: medicina, comida, súper y tu día", async () => {
  const m = await segun("08:00");
  assert.deepEqual([m.clase, m.segun_hora, m.estado], ["toma", true, "ok"], JSON.stringify(m));
  assert.ok((m.datos as any).tomas.some((x: any) => x.nombre === MEDICINA));
  const c = await segun("12:00");
  assert.deepEqual([c.clase, c.estado, (c.datos as any).hoy.nombre], ["comida", "ok", "Enmoladas"]);
  const s = await segun("17:00");
  assert.deepEqual([s.clase, s.estado, (s.datos as any).n], ["super", "ok", 3]);
  for (const hora of ["22:00", "03:00", "04:59"]) assert.deepEqual([(await segun(hora)).clase, (await segun(hora)).segun_hora], ["dia", true], hora);
  assert.equal((await segun("05:00")).clase, "toma");
  assert.equal((await segun("10:59")).clase, "toma");
  assert.equal((await segun("11:00")).clase, "comida");
  assert.equal((await segun("16:00")).clase, "super");
  assert.equal((await segun("21:00")).clase, "dia");
});

test("«Según la hora» sin nada que decir sigue con la siguiente opción: pagos de la semana o tu día", async () => {
  const espacioBeto = (await beto("nucleo.listar_espacios")).espacios.find((e: any) => e.tipo === "personal" && e.rol === "dueno").espacio;
  const casa = await beto("casa.crear_casa", { espacio: espacioBeto, motivo: "prueba" });
  assert.ok(casa.area, JSON.stringify(casa));
  // súper vacío y ni medicinas ni finanzas: la tarde y la mañana caen en «dia»
  assert.deepEqual([(await segun("17:00", "beto")).clase, (await segun("08:00", "beto")).clase], ["dia", "dia"]);
  // la cuenta nace con su Finanzas: se usa esa
  const propia = (await beto("nucleo.listar_areas")).areas.find((a: any) => a.modulo === "finanzas");
  const fin = { area: propia.area, colecciones: Object.fromEntries(propia.colecciones.map((c: any) => [c.clave, c.coleccion])) };
  const crearDeBeto = (coleccion: string, data: Record<string, unknown>) => withActor(appDb, { userId: yo.beto }, (tx) => applyChange(tx, { collectionId: coleccion, change: { kind: "create", data }, reason: "preparo la prueba", unit: "centavos" })).then((r) => r.recordId as string);
  const cuenta = await crearDeBeto(fin.colecciones.cuentas, { nombre: "Banco", clase: "corriente", moneda: "MXN" });
  // un pago dentro de 30 días pero no de 7: no basta
  await crearDeBeto(fin.colecciones.recurrentes, { nombre: "Seguro", monto: 90000, moneda: "MXN", frecuencia: "mensual", siguiente_fecha: dia(20), cuenta, estado: "activo" });
  assert.equal((await segun("17:00", "beto")).clase, "dia");
  await crearDeBeto(fin.colecciones.recurrentes, { nombre: "Luz", monto: 50000, moneda: "MXN", frecuencia: "mensual", siguiente_fecha: dia(3), cuenta, estado: "activo" });
  const p = await segun("17:00", "beto");
  assert.deepEqual([p.clase, p.segun_hora, p.estado, (p.datos as any).n_semana], ["pagos", true, "ok", 1], JSON.stringify(p));
  assert.equal((await segun("12:00", "beto")).clase, "dia", "sin menú, la comida cae en «dia»");
});

test("«Según la hora» se refresca en el siguiente cambio de franja, entre 15 y 60 minutos", async () => {
  const seg = async (hora: string) => (await segun(hora)).refrescar_seg;
  assert.equal(await seg("10:50"), 900, "faltan 10 minutos: sube a 15");
  assert.equal(await seg("10:30"), 1800);
  assert.equal(await seg("08:00"), 3600, "faltan 3 horas: baja a 60 minutos");
  assert.equal(await seg("20:30"), 1800);
  assert.equal(await seg("23:00"), 3600);
  assert.equal(await seg("04:50"), 900);
});

test("el enlace de «Según la hora» no pide área, lee todas las tuyas y responde la clase que eligió", async () => {
  const w = await ana("nucleo.crear_widget_nodo", { clase: "segun_hora" });
  assert.ok(w.token, JSON.stringify(w));
  assert.equal(w.nombre, "Según la hora");
  const mio = (await ana("nucleo.listar_widgets")).widgets.find((x: any) => x.widget === w.widget);
  assert.equal(mio.clase, "segun_hora");
  const r = await ver(w);
  assert.equal(r.status, 200, r.texto);
  assert.equal(r.json.segun_hora, true);
  assert.ok(["toma", "comida", "super", "dia"].includes(r.json.clase), r.texto);
  assert.doesNotMatch(r.texto, /Presionil/, "sin la casilla de medicinas no viaja el nombre");
  const vista = await pedir("/api/widgets-nodo/vista?clase=segun_hora", { cookie: cookie.ana });
  assert.equal(vista.status, 200);
  assert.equal(vista.json.segun_hora, true);
});
