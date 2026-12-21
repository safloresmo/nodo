import assert from "node:assert/strict";
import { test } from "node:test";
import { almacenEnMemoria } from "../src/sinconexion/almacen.ts";
import { type Enviar, NoSeEncola, UMBRAL_CONFIRMACION, confirmar, descartar, encolar, enviarCola, espera, listar, reintentar } from "../src/sinconexion/cola.ts";

const gasto = (huella: string, extra: object = {}) => ({ area: "a1", cuenta: "c1", monto: "100.00", concepto: "Tacos", huella, ...extra });
const poner = (alm: ReturnType<typeof almacenEnMemoria>, huella: string, t: number, persona = "ana") =>
  encolar(alm, { persona, accion: "finanzas.registrar_movimiento", entrada: gasto(huella), resumen: { titulo: "Tacos", monto: -10000 }, ahora: t, id: huella });
const fallo = (codigo: string, message = codigo, detalle?: unknown) => Object.assign(new Error(message), { codigo, detalle });

test("manda en orden de captura y quita lo enviado", async () => {
  const alm = almacenEnMemoria();
  await poner(alm, "cola|b", 2000);
  await poner(alm, "cola|a", 1000);
  const orden: string[] = [];
  const r = await enviarCola({ alm, persona: "ana", enviar: async (_, e) => void orden.push(String(e.huella)) });
  assert.deepEqual(orden, ["cola|a", "cola|b"]);
  assert.deepEqual(r, { enviados: 2, rechazados: 0, porConfirmar: 0, fin: "ok" });
  assert.deepEqual(await listar(alm, "ana"), []);
});

test("cada renglón lleva su huella tal cual y un reintento la repite", async () => {
  const alm = almacenEnMemoria();
  await poner(alm, "cola|x", 1000);
  const vistas: unknown[] = [];
  let primera = true;
  const enviar: Enviar = async (_, e) => {
    vistas.push(e.huella);
    if (primera) {
      primera = false;
      throw fallo("no_disponible");
    }
  };
  assert.equal((await enviarCola({ alm, persona: "ana", enviar })).fin, "sin_red");
  assert.equal((await enviarCola({ alm, persona: "ana", enviar, forzar: true })).fin, "ok");
  assert.deepEqual(vistas, ["cola|x", "cola|x"]);
});

test("sin red se detiene y respeta el orden; el siguiente intento espera su turno", async () => {
  const alm = almacenEnMemoria();
  await poner(alm, "cola|1", 1000);
  await poner(alm, "cola|2", 2000);
  let ahora = 10_000;
  const llamadas: string[] = [];
  const caido: Enviar = async (_, e) => {
    llamadas.push(String(e.huella));
    throw fallo("no_disponible");
  };
  assert.equal((await enviarCola({ alm, persona: "ana", enviar: caido, ahora: () => ahora })).fin, "sin_red");
  assert.deepEqual(llamadas, ["cola|1"], "el segundo no se adelanta");
  // antes de su turno no se intenta; con «Enviar ahora» sí
  assert.equal((await enviarCola({ alm, persona: "ana", enviar: caido, ahora: () => ahora })).fin, "espera");
  assert.equal(llamadas.length, 1);
  ahora += espera(1);
  await enviarCola({ alm, persona: "ana", enviar: caido, ahora: () => ahora });
  assert.equal(llamadas.length, 2);
  assert.equal((await listar(alm, "ana"))[0]!.intentos, 2);
});

test("la espera crece y tiene techo", () => {
  assert.deepEqual([1, 2, 3, 4, 5, 20].map(espera), [5_000, 15_000, 60_000, 300_000, 900_000, 900_000]);
});

test("una huella que el servidor ya tenía cuenta como enviada: nada se duplica", async () => {
  const alm = almacenEnMemoria();
  await poner(alm, "cola|r", 1000);
  const r = await enviarCola({ alm, persona: "ana", enviar: async () => ({ repetido: true }) });
  assert.equal(r.enviados, 1);
  assert.deepEqual(await listar(alm, "ana"), []);
});

test("dos páginas a la vez: la segunda ya no ve lo que mandó la primera", async () => {
  const alm = almacenEnMemoria();
  await poner(alm, "cola|u", 1000);
  const recibidas: string[] = [];
  const enviar: Enviar = async (_, e) => void recibidas.push(String(e.huella));
  // el candado del navegador las pone en fila; aquí se simula con la misma fila de promesas
  let fila: Promise<unknown> = Promise.resolve();
  const turno = <T,>(f: () => Promise<T>): Promise<T> => (fila = fila.then(f)) as Promise<T>;
  await Promise.all([turno(() => enviarCola({ alm, persona: "ana", enviar })), turno(() => enviarCola({ alm, persona: "ana", enviar }))]);
  assert.deepEqual(recibidas, ["cola|u"]);
});

test("un rechazo se queda a la vista y no detiene a los demás", async () => {
  const alm = almacenEnMemoria();
  await poner(alm, "cola|mala", 1000);
  await poner(alm, "cola|buena", 2000);
  const enviar: Enviar = async (_, e) => {
    if (e.huella === "cola|mala") throw fallo("no_existe", "Esa cuenta no existe");
  };
  const r = await enviarCola({ alm, persona: "ana", enviar });
  assert.deepEqual(r, { enviados: 1, rechazados: 1, porConfirmar: 0, fin: "ok" });
  const [resto] = await listar(alm, "ana");
  assert.equal(resto!.estado, "rechazado");
  assert.equal(resto!.mensaje, "Esa cuenta no existe");
  // un rechazo no se vuelve a mandar solo
  let llamadas = 0;
  await enviarCola({ alm, persona: "ana", enviar: async () => void llamadas++ });
  assert.equal(llamadas, 0);
  // «Reintentar» lo devuelve a la fila; «Descartar» lo quita
  await reintentar(alm, resto!.id);
  assert.equal((await listar(alm, "ana"))[0]!.estado, "pendiente");
  await descartar(alm, resto!.id);
  assert.deepEqual(await listar(alm, "ana"), []);
});

test("sin sesión la cola se pausa y conserva todo", async () => {
  const alm = almacenEnMemoria();
  await poner(alm, "cola|1", 1000);
  await poner(alm, "cola|2", 2000);
  const r = await enviarCola({ alm, persona: "ana", enviar: async () => Promise.reject(fallo("sin_sesion")) });
  assert.equal(r.fin, "sin_sesion");
  assert.equal((await listar(alm, "ana")).length, 2);
});

test("si el servidor pide confirmación, el renglón espera a la persona y se manda con el código", async () => {
  const alm = almacenEnMemoria();
  await poner(alm, "cola|g", 1000);
  const pide: Enviar = async (_, e) => {
    if (!e.confirmacion) throw fallo("invalido", "Pide confirmación", { confirmacion: "codigo-1" });
  };
  const r = await enviarCola({ alm, persona: "ana", enviar: pide });
  assert.equal(r.porConfirmar, 1);
  const [pendiente] = await listar(alm, "ana");
  assert.equal(pendiente!.estado, "confirmar");
  // no se manda solo
  let n = 0;
  await enviarCola({ alm, persona: "ana", enviar: async () => void n++ });
  assert.equal(n, 0);
  const vistas: unknown[] = [];
  assert.equal(await confirmar(alm, pendiente!.id, async (_, e) => void vistas.push(e.confirmacion)), "ok");
  assert.deepEqual(vistas, ["codigo-1"]);
  assert.deepEqual(await listar(alm, "ana"), []);
});

test("la cola es de una persona: otra no la ve ni la manda", async () => {
  const alm = almacenEnMemoria();
  await poner(alm, "cola|ana", 1000, "ana");
  await poner(alm, "cola|beto", 1000, "beto");
  const mandadas: string[] = [];
  await enviarCola({ alm, persona: "beto", enviar: async (_, e) => void mandadas.push(String(e.huella)) });
  assert.deepEqual(mandadas, ["cola|beto"]);
  assert.equal((await listar(alm, "ana")).length, 1);
});

test("lo que pide confirmación o aprobación, o no trae huella, no se encola", async () => {
  const alm = almacenEnMemoria();
  const base = { persona: "ana", resumen: { titulo: "x" }, ahora: 1 };
  await assert.rejects(encolar(alm, { ...base, accion: "finanzas.pagar_tarjeta", entrada: { huella: "h" } }), NoSeEncola);
  await assert.rejects(encolar(alm, { ...base, accion: "nucleo.crear_registro", entrada: { coleccion: "c", datos: {} } }), NoSeEncola);
  await assert.rejects(encolar(alm, { ...base, accion: "nucleo.crear_registro", entrada: { huella: "h", confirmacion: "k" } }), NoSeEncola);
  await assert.rejects(encolar(alm, { ...base, resumen: { titulo: "Nómina", monto: -UMBRAL_CONFIRMACION }, accion: "finanzas.registrar_movimiento", entrada: { huella: "h" } }), NoSeEncola);
  assert.deepEqual(await listar(alm, "ana"), []);
  await encolar(alm, { ...base, resumen: { titulo: "Café", monto: -UMBRAL_CONFIRMACION + 1 }, accion: "finanzas.registrar_movimiento", entrada: { huella: "h" } });
  assert.equal((await listar(alm, "ana")).length, 1);
});

test("Salud: pesarme y marcar hábitos se encolan con su huella, llegan una sola vez y el resto de Salud no", async () => {
  const alm = almacenEnMemoria();
  const base = { persona: "ana", ahora: 1 };
  await encolar(alm, { ...base, accion: "salud.registrar_peso", entrada: { area: "a", kilos: 70.5, huella: "web|peso" }, resumen: { titulo: "Peso: 70.5 kg" }, id: "p" });
  await encolar(alm, { ...base, ahora: 2, accion: "salud.marcar_habitos", entrada: { area: "a", habitos: { agua: true }, huella: "web|hab" }, resumen: { titulo: "Hábitos de hoy" }, id: "h" });
  // sin huella, con series o con ensayo no pasan
  await assert.rejects(encolar(alm, { ...base, accion: "salud.registrar_peso", entrada: { area: "a", kilos: 70 }, resumen: { titulo: "x" } }), NoSeEncola);
  await assert.rejects(encolar(alm, { ...base, accion: "salud.registrar_entreno", entrada: { huella: "h" }, resumen: { titulo: "x" } }), NoSeEncola);
  await assert.rejects(encolar(alm, { ...base, accion: "salud.registrar_comidas", entrada: { huella: "h" }, resumen: { titulo: "x" } }), NoSeEncola);
  await assert.rejects(encolar(alm, { ...base, accion: "salud.registrar_peso", entrada: { huella: "h", prueba: true }, resumen: { titulo: "x" } }), NoSeEncola);
  // la primera vez el servidor la recibe pero la respuesta se pierde: el reintento manda la misma huella y no hay segundo pesaje
  const recibidas = new Map<string, number>();
  let primera = true;
  const enviar: Enviar = async (_, e) => {
    recibidas.set(String(e.huella), (recibidas.get(String(e.huella)) ?? 0) + 1);
    if (primera) {
      primera = false;
      throw fallo("no_disponible");
    }
  };
  assert.equal((await enviarCola({ alm, persona: "ana", enviar })).fin, "sin_red");
  assert.equal((await enviarCola({ alm, persona: "ana", enviar, forzar: true })).fin, "ok");
  assert.deepEqual([...recibidas], [["web|peso", 2], ["web|hab", 1]]);
  assert.deepEqual(await listar(alm, "ana"), []);
});
