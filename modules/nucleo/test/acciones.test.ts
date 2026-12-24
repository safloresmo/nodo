import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { type Example, createRegistry, runAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { acciones } from "../src/index.ts";

const registro = createRegistry(acciones);
/** Acciones de cuenta, sin área ni espacio. Añadir una aquí es una decisión: su única cerradura es la seguridad por filas. */
const DE_CUENTA = ["nucleo.abrir_soporte", "nucleo.aceptar_invitacion", "nucleo.aceptar_solicitud_de_acceso", "nucleo.ajustar_avisos", "nucleo.anio", "nucleo.anotar_precio_de_regalo", "nucleo.apis_disponibles", "nucleo.aprobar_operacion", "nucleo.archivar_documento", "nucleo.archivar_idea_de_regalo", "nucleo.archivar_persona_de_regalos", "nucleo.autorizar_agente", "nucleo.borrar_cuenta", "nucleo.buscar", "nucleo.cambiar_lista_de_documento", "nucleo.cambiar_perfil", "nucleo.cancelar_borrado_de_cuenta", "nucleo.catalogo", "nucleo.cerrar_dia", "nucleo.cerrar_soporte", "nucleo.comprar_regalo", "nucleo.conceder_soporte", "nucleo.conectar_api", "nucleo.configurar_aplicacion_de_api", "nucleo.crear_codigo_de_registro", "nucleo.crear_espacio", "nucleo.crear_llave", "nucleo.crear_widget_nodo", "nucleo.dar_regalo", "nucleo.dejar_de_compartir_plantilla", "nucleo.desconectar_conexion", "nucleo.deshacer_compra_de_regalo", "nucleo.editar_llave", "nucleo.eliminar_conexion", "nucleo.eliminar_llave", "nucleo.eliminar_webhook", "nucleo.eliminar_widget", "nucleo.estado_de_cuenta", "nucleo.estado_del_dia", "nucleo.exportar_mis_datos", "nucleo.fijar_presupuesto_de_regalos", "nucleo.guardar_documento", "nucleo.guardar_idea_de_regalo", "nucleo.guardar_persona_de_regalos", "nucleo.hoy", "nucleo.leer_dia", "nucleo.leer_documentos", "nucleo.leer_notas", "nucleo.leer_regalos", "nucleo.ligar_gasto_de_regalo", "nucleo.listar_areas", "nucleo.listar_areas_archivadas", "nucleo.listar_catalogo_de_apis", "nucleo.listar_codigos_de_registro", "nucleo.listar_conexiones", "nucleo.listar_dispositivos", "nucleo.listar_enlaces_publicos", "nucleo.listar_espacios", "nucleo.listar_integraciones", "nucleo.listar_llaves", "nucleo.listar_plantillas", "nucleo.listar_plantillas_compartidas", "nucleo.listar_solicitudes_de_acceso", "nucleo.listar_soporte", "nucleo.listar_webhooks", "nucleo.listar_widgets", "nucleo.marcar_cosa_del_dia", "nucleo.mis_invitaciones", "nucleo.ordenar_areas", "nucleo.pendientes_de_aprobacion", "nucleo.permitir_api_a_llave", "nucleo.permitir_crear_areas_a_llave", "nucleo.planear_dia", "nucleo.probar_aviso", "nucleo.probar_conexion", "nucleo.probar_webhook", "nucleo.quien_soy", "nucleo.quitar_aplicacion_de_api", "nucleo.quitar_dispositivo", "nucleo.quitar_solicitud_de_acceso", "nucleo.reactivar_webhook", "nucleo.renombrar_conexion", "nucleo.renovar_documento", "nucleo.reportar_plantilla_compartida", "nucleo.responder_invitacion", "nucleo.revisar_borrado_de_cuenta", "nucleo.revocar_codigo_de_registro", "nucleo.revocar_enlace_publico", "nucleo.revocar_llave", "nucleo.revocar_soporte", "nucleo.revocar_widget", "nucleo.rotar_llave", "nucleo.salir_de_area", "nucleo.salir_de_espacio", "nucleo.semana", "nucleo.sincronizar_ahora", "nucleo.suscribir_avisos", "nucleo.usar_api", "nucleo.uso_de_la_instalacion", "nucleo.usos_de_conexion", "nucleo.ver_entregas_webhook", "nucleo.ver_libro", "nucleo.ver_mis_exportaciones", "nucleo.volver_a_buscar_logo"];
/** De esas, las que escriben. No piden motivo: lo que hacen (entrar, salir, crear lo propio) se explica solo y queda en el libro. */
const DE_CUENTA_QUE_ESCRIBEN = ["nucleo.abrir_soporte", "nucleo.aceptar_invitacion", "nucleo.aceptar_solicitud_de_acceso", "nucleo.ajustar_avisos", "nucleo.anotar_precio_de_regalo", "nucleo.aprobar_operacion", "nucleo.archivar_documento", "nucleo.archivar_idea_de_regalo", "nucleo.archivar_persona_de_regalos", "nucleo.autorizar_agente", "nucleo.borrar_cuenta", "nucleo.cambiar_lista_de_documento", "nucleo.cambiar_perfil", "nucleo.cancelar_borrado_de_cuenta", "nucleo.cerrar_dia", "nucleo.cerrar_soporte", "nucleo.comprar_regalo", "nucleo.conceder_soporte", "nucleo.conectar_api", "nucleo.configurar_aplicacion_de_api", "nucleo.crear_codigo_de_registro", "nucleo.crear_espacio", "nucleo.crear_llave", "nucleo.dar_regalo", "nucleo.desconectar_conexion", "nucleo.deshacer_compra_de_regalo", "nucleo.editar_llave", "nucleo.eliminar_conexion", "nucleo.eliminar_llave", "nucleo.exportar_mis_datos", "nucleo.fijar_presupuesto_de_regalos", "nucleo.guardar_documento", "nucleo.guardar_idea_de_regalo", "nucleo.guardar_persona_de_regalos", "nucleo.ligar_gasto_de_regalo", "nucleo.marcar_cosa_del_dia", "nucleo.permitir_api_a_llave", "nucleo.permitir_crear_areas_a_llave", "nucleo.planear_dia", "nucleo.probar_aviso", "nucleo.probar_conexion", "nucleo.quitar_aplicacion_de_api", "nucleo.quitar_dispositivo", "nucleo.quitar_solicitud_de_acceso", "nucleo.renombrar_conexion", "nucleo.renovar_documento", "nucleo.responder_invitacion", "nucleo.revocar_codigo_de_registro", "nucleo.revocar_llave", "nucleo.revocar_soporte", "nucleo.rotar_llave", "nucleo.salir_de_area", "nucleo.salir_de_espacio", "nucleo.sincronizar_ahora", "nucleo.suscribir_avisos", "nucleo.usar_api"];
/** Lo que administra o es de cuenta y nunca se ofrece a un agente: sin lista cerrada, una acción nueva de administración quedaría abierta. */
const SOLO_PERSONAS = ["nucleo.abrir_soporte", "nucleo.aceptar_invitacion", "nucleo.aceptar_solicitud_de_acceso", "nucleo.actualizar_tableros_de_plantilla", "nucleo.ajustar_avisos", "nucleo.anotar_precio_de_regalo", "nucleo.aprobar_operacion", "nucleo.archivar_area", "nucleo.archivar_documento", "nucleo.archivar_idea_de_regalo", "nucleo.archivar_persona_de_regalos", "nucleo.autorizar_agente", "nucleo.borrar_cuenta", "nucleo.cambiar_lista_de_documento", "nucleo.cambiar_perfil", "nucleo.cambiar_permiso", "nucleo.cancelar_borrado_de_cuenta", "nucleo.cancelar_invitacion", "nucleo.cerrar_dia", "nucleo.cerrar_soporte", "nucleo.compartir_area_como_plantilla", "nucleo.comprar_regalo", "nucleo.conceder_soporte", "nucleo.conectar_api", "nucleo.configurar_aplicacion_de_api", "nucleo.crear_area", "nucleo.crear_area_desde_plantilla", "nucleo.crear_codigo_de_registro", "nucleo.crear_enlace_publico", "nucleo.crear_espacio", "nucleo.crear_llave", "nucleo.crear_webhook", "nucleo.crear_widget", "nucleo.crear_widget_nodo", "nucleo.dar_regalo", "nucleo.dejar_de_compartir_plantilla", "nucleo.desconectar_conexion", "nucleo.deshacer_compra_de_regalo", "nucleo.editar_llave", "nucleo.eliminar_area", "nucleo.eliminar_conexion", "nucleo.eliminar_llave", "nucleo.eliminar_webhook", "nucleo.eliminar_widget", "nucleo.estado_de_cuenta", "nucleo.estado_del_dia", "nucleo.exportar_mis_datos", "nucleo.fijar_presupuesto_de_regalos", "nucleo.guardar_documento", "nucleo.guardar_idea_de_regalo", "nucleo.guardar_persona_de_regalos", "nucleo.instalar_plantilla_compartida", "nucleo.invitar", "nucleo.invitar_a_area", "nucleo.invitar_a_espacio", "nucleo.leer_dia", "nucleo.leer_documentos", "nucleo.leer_regalos", "nucleo.ligar_gasto_de_regalo", "nucleo.listar_areas_archivadas", "nucleo.listar_catalogo_de_apis", "nucleo.listar_codigos_de_registro", "nucleo.listar_conexiones", "nucleo.listar_dispositivos", "nucleo.listar_enlaces_publicos", "nucleo.listar_integraciones", "nucleo.listar_invitaciones", "nucleo.listar_llaves", "nucleo.listar_miembros", "nucleo.listar_plantillas_compartidas", "nucleo.listar_solicitudes_de_acceso", "nucleo.listar_soporte", "nucleo.listar_webhooks", "nucleo.listar_widgets", "nucleo.marcar_cosa_del_dia", "nucleo.mis_invitaciones", "nucleo.mover_area", "nucleo.pendientes_de_aprobacion", "nucleo.permitir_api_a_llave", "nucleo.permitir_crear_areas_a_llave", "nucleo.planear_dia", "nucleo.probar_aviso", "nucleo.probar_conexion", "nucleo.probar_webhook", "nucleo.quitar_aplicacion_de_api", "nucleo.quitar_dispositivo", "nucleo.quitar_miembro", "nucleo.quitar_solicitud_de_acceso", "nucleo.reactivar_webhook", "nucleo.renombrar_conexion", "nucleo.renovar_documento", "nucleo.reportar_plantilla_compartida", "nucleo.responder_invitacion", "nucleo.restaurar_area", "nucleo.revisar_borrado_de_cuenta", "nucleo.revocar_codigo_de_registro", "nucleo.revocar_enlace_publico", "nucleo.revocar_invitacion", "nucleo.revocar_llave", "nucleo.revocar_soporte", "nucleo.revocar_widget", "nucleo.rotar_llave", "nucleo.salir_de_area", "nucleo.salir_de_espacio", "nucleo.sincronizar_ahora", "nucleo.suscribir_avisos", "nucleo.transferir_espacio", "nucleo.uso_de_la_instalacion", "nucleo.usos_de_conexion", "nucleo.ver_acceso", "nucleo.ver_entregas_webhook", "nucleo.ver_mis_exportaciones", "nucleo.volver_a_buscar_logo"];
/** Quien no administra ni siquiera ve estas filas, así que recibe no_existe en vez de sin_permiso. */
const INVISIBLES_SIN_ADMINISTRAR = ["nucleo.cancelar_invitacion", "nucleo.revocar_invitacion"];
/** Lecturas reservadas a quien administra: piden permiso alto pero no escriben, así que no llevan motivo. */
const LECTURAS_RESERVADAS = ["nucleo.listar_invitaciones", "nucleo.ver_acceso"];
const conAlcance = (a: (typeof acciones)[number]) => Boolean(a.area || a.espacio);

let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() }; // dueña
const beto: Actor = { userId: randomUUID() }; // solo lee
const caro: Actor = { userId: randomUUID() }; // ajena
let ids: Example;

const falla = (code: string) => (e: unknown) => e instanceof DomainError && e.code === code;
const correr = (actor: Actor | null, id: string, entrada: unknown) => runAction(pool, registro, actor, id, entrada) as Promise<any>;
const esquema = { campos: { concepto: { tipo: "texto", requerido: true }, monto: { tipo: "dinero", requerido: true, moneda: "MXN" } } };

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  await withActor(pool, null, async (tx) => {
    for (const [actor, nombre] of [[ana, "ana"], [beto, "beto"], [caro, "caro"]] as const) {
      await tx.query("select app.register_user($1, $2, $2)", [actor.userId, nombre]);
    }
  });
  let ws = "";
  let area = "";
  const coleccion = await withActor(pool, ana, async (tx) => {
    ws = (await tx.query("select app.create_workspace('Casa') as ws")).rows[0].ws;
    area = (await tx.query("insert into areas (workspace_id, module, name) values ($1, 'finanzas', 'Finanzas') returning id", [ws])).rows[0].id;
    await tx.query("insert into memberships (workspace_id, user_id, role) values ($1, $2, 'member')", [ws, beto.userId]);
    await tx.query("insert into area_grants (area_id, workspace_id, user_id, level) values ($1, $2, $3, 'read')", [area, ws, beto.userId]);
    return (await tx.query("insert into collections (workspace_id, area_id, key, name, schema) values ($1, $2, 'movimientos', 'Movimientos', $3) returning id", [ws, area, JSON.stringify(esquema)])).rows[0].id as string;
  });
  const lote = randomUUID();
  const alta = await correr(ana, "nucleo.crear_registro", { coleccion, datos: { concepto: "Base", monto: 100 }, motivo: "preparo la prueba", unidad: "pesos", lote });
  ids = { espacio: ws, area, coleccion, registro: alta.registro, version: alta.version, renglon: alta.renglon, lote, tablero: randomUUID(), invitacion: randomUUID() };
  const tablero = await correr(ana, "nucleo.crear_tablero", { area, nombre: "Hoy", definicion: { bloques: [{ id: "lista", tipo: "lista", ancho: 6, opciones: { coleccion, campos: ["concepto"] } }] }, motivo: "preparo la prueba" });
  const invitacion = await correr(ana, "nucleo.invitar", { espacio: ws, rol: "miembro", areas: [{ area, nivel: "leer" }], motivo: "preparo la prueba" });
  ids = { ...ids, tablero: tablero.tablero, invitacion: invitacion.invitacion };
});

after(async () => {
  await pool?.end();
  await base?.stop();
});

test("toda acción tiene descripción, permiso válido y un ejemplo que su propia entrada acepta", () => {
  assert.ok(acciones.length >= 9);
  for (const accion of acciones) {
    assert.ok(accion.descripcion.trim().length > 10, accion.id);
    assert.ok(["leer", "datos", "definicion"].includes(accion.permiso), accion.id);
    assert.ok(accion.entrada.safeParse(accion.ejemplo(ids)).success, `el ejemplo de ${accion.id} no pasa su entrada`);
  }
});

test("toda acción que escribe exige motivo", () => {
  for (const accion of acciones.filter((a) => a.permiso !== "leer" && conAlcance(a) && !LECTURAS_RESERVADAS.includes(a.id))) {
    const { motivo, ...sinMotivo } = accion.ejemplo(ids) as { motivo?: string };
    assert.ok(motivo, `el ejemplo de ${accion.id} no lleva motivo`);
    assert.equal(accion.entrada.safeParse(sinMotivo).success, false, `${accion.id} escribe sin pedir motivo`);
    assert.equal(accion.entrada.safeParse({ ...sinMotivo, motivo: "   " }).success, false, `${accion.id} acepta un motivo en blanco`);
  }
});

test("toda acción dice sobre qué área o espacio pide permiso, salvo las de cuenta", () => {
  assert.deepEqual(acciones.filter((a) => !conAlcance(a)).map((a) => a.id).sort(), DE_CUENTA);
  assert.deepEqual(acciones.filter((a) => !conAlcance(a) && a.permiso !== "leer").map((a) => a.id).sort(), DE_CUENTA_QUE_ESCRIBEN);
  assert.deepEqual(acciones.filter((a) => a.area && a.espacio).map((a) => a.id), [], "una acción declara área o espacio, no ambos");
});

test("quien solo puede leer recibe sin_permiso en cada acción que escribe", async () => {
  const escriben = acciones.filter((a) => a.permiso !== "leer" && conAlcance(a));
  assert.ok(escriben.length >= 18);
  for (const accion of escriben) {
    const esperado = INVISIBLES_SIN_ADMINISTRAR.includes(accion.id) ? "no_existe" : "sin_permiso";
    await assert.rejects(correr(beto, accion.id, accion.ejemplo(ids)), falla(esperado), accion.id);
  }
});

test("una cuenta ajena recibe no_existe en cada acción con área o espacio", async () => {
  for (const accion of acciones.filter((a) => a.area || a.espacio)) {
    await assert.rejects(correr(caro, accion.id, accion.ejemplo(ids)), falla("no_existe"), accion.id);
  }
  assert.deepEqual((await correr(caro, "nucleo.listar_areas", {})).areas, []);
});

test("sin sesión, con una acción inventada o con una entrada mala no corre nada", async () => {
  await assert.rejects(correr(null, "nucleo.quien_soy", {}), falla("sin_sesion"));
  await assert.rejects(correr(ana, "nucleo.borrar_todo", {}), falla("no_existe"));
  await assert.rejects(correr(ana, "nucleo.crear_registro", { coleccion: 7, datos: {}, motivo: "x" }), falla("invalido"));
  await assert.rejects(correr(ana, "nucleo.crear_registro", { coleccion: ids.coleccion, registro: ids.registro, datos: {}, motivo: "campo de más" }), falla("invalido"));
  await assert.rejects(correr(ana, "nucleo.leer_registros", { coleccion: ids.coleccion, limite: 500 }), falla("invalido"));
});

test("leer_registros con «campos»: solo esas claves, la huella aparte y una clave que no existe se avisa en vez de omitirse", async () => {
  const c = await correr(ana, "nucleo.crear_registro", { coleccion: ids.coleccion, datos: { concepto: "Café", monto: "12.00" }, unidad: "pesos", huella: "huella-de-prueba", motivo: "para leer campos" });
  const leido = async (campos: string[]) => (await correr(beto, "nucleo.leer_registros", { coleccion: ids.coleccion, campos, limite: 1 }));
  const bien = await leido(["monto", "huella", "concepto"]);
  assert.equal(bien.aviso, undefined);
  assert.deepEqual([bien.registros[0].registro, bien.registros[0].huella, bien.registros[0].datos], [c.registro, "huella-de-prueba", { monto: 1200, concepto: "Café" }]);
  // sin pedir la huella no viene; una clave que la colección no tiene (aquí «importe») se dice, con las que sí tiene
  const mal = await leido(["concepto", "importe", "fecha"]);
  assert.match(mal.aviso, /«importe», «fecha»/);
  assert.match(mal.aviso, /monto/);
  assert.deepEqual(mal.registros[0].datos, { concepto: "Café" });
  assert.equal("huella" in mal.registros[0], false);
});

test("el recorrido completo: crear, leer, cambiar, archivar, restaurar y deshacer", async () => {
  assert.equal((await correr(ana, "nucleo.quien_soy", {})).nombre_de_usuario, "ana");
  const areas = (await correr(beto, "nucleo.listar_areas", {})).areas;
  assert.equal(areas.length, 1);
  assert.deepEqual(areas[0].colecciones.map((c: { clave: string }) => c.clave), ["movimientos", "notas"]);

  const creado = await correr(ana, "nucleo.crear_registro", { coleccion: ids.coleccion, datos: { concepto: "Tacos", monto: "$120.50" }, motivo: "cena", unidad: "pesos", huella: "mov|2026-12-13|12050|tacos" });
  assert.deepEqual(creado.datos, { concepto: "Tacos", monto: 12050 });
  const otraVez = await correr(ana, "nucleo.crear_registro", { coleccion: ids.coleccion, datos: { concepto: "Tacos", monto: "$120.50" }, motivo: "cena", unidad: "pesos", huella: "mov|2026-12-13|12050|tacos" });
  assert.equal(otraVez.repetido, true);
  assert.equal(otraVez.registro, creado.registro);

  const leidos = await correr(beto, "nucleo.leer_registros", { coleccion: ids.coleccion });
  assert.equal(leidos.registros[0].registro, creado.registro, "el más nuevo va primero");

  const cambiado = await correr(ana, "nucleo.cambiar_registro", { coleccion: ids.coleccion, registro: creado.registro, campos: { concepto: "Tortas" }, version: 1, motivo: "eran tortas" });
  assert.equal(cambiado.version, 2);
  await assert.rejects(correr(ana, "nucleo.cambiar_registro", { coleccion: ids.coleccion, registro: creado.registro, campos: { concepto: "Pozole" }, version: 1, motivo: "tarde" }), falla("conflicto"));

  const archivado = await correr(ana, "nucleo.archivar_registro", { coleccion: ids.coleccion, registro: creado.registro, version: 2, motivo: "ya no" });
  assert.equal(archivado.archivado, true);
  const visibles = (await correr(ana, "nucleo.leer_registros", { coleccion: ids.coleccion })).registros.map((r: { registro: string }) => r.registro);
  assert.ok(!visibles.includes(creado.registro), "lo archivado no sale si no se pide");
  const restaurado = await correr(ana, "nucleo.restaurar_registro", { coleccion: ids.coleccion, registro: creado.registro, version: 3, motivo: "sí va" });
  assert.equal(restaurado.archivado, false);

  const deshecho = await correr(ana, "nucleo.deshacer", { renglon: restaurado.renglon, motivo: "mejor archivado" });
  assert.equal(deshecho.archivado, true);
});

test("leer de 100 en 100 con «siguiente» recorre todo sin repetir", async () => {
  const lote = randomUUID();
  for (let i = 0; i < 5; i++) await correr(ana, "nucleo.crear_registro", { coleccion: ids.coleccion, datos: { concepto: `p${i}`, monto: 1 }, motivo: "paginar", unidad: "centavos", lote });
  const vistos: string[] = [];
  let siguiente: string | null | undefined;
  do {
    const pagina = await correr(ana, "nucleo.leer_registros", { coleccion: ids.coleccion, limite: 2, ...(siguiente ? { siguiente } : {}) });
    assert.ok(pagina.registros.length <= 2);
    vistos.push(...pagina.registros.map((r: { registro: string }) => r.registro));
    siguiente = pagina.siguiente;
  } while (siguiente);
  assert.equal(new Set(vistos).size, vistos.length);
  assert.ok(vistos.length >= 6);

  assert.equal((await correr(ana, "nucleo.deshacer_carga", { lote, motivo: "era una prueba" })).deshechos, 5);
});

test("las acciones marcadas para personas no se ofrecen a un agente: con una llave de definicion en todo responden sin_permiso y no dejan nada", async () => {
  assert.deepEqual(acciones.filter((a) => a.agentes === false).map((a) => a.id).sort(), SOLO_PERSONAS);
  const llave = await correr(ana, "nucleo.crear_llave", { nombre: "todo", areas: [{ area: ids.area, nivel: "definicion" }] });
  assert.match(llave.token, /^nodo_[A-Za-z0-9]{40}$/);
  const agente: Actor = { userId: ana.userId, keyId: llave.llave };
  const libro = async () => Number((await withActor(pool, ana, (tx) => tx.query("select count(*) as n from ledger"))).rows[0].n);
  const antes = await libro();
  for (const id of SOLO_PERSONAS) await assert.rejects(correr(agente, id, registro.get(id)!.ejemplo(ids)), falla("sin_permiso"), id);
  assert.equal(await libro(), antes);
  // y la persona sigue pudiendo con ellas
  assert.equal((await correr(ana, "nucleo.listar_llaves", {})).llaves.length, 1);
});

test("con el permiso de crear áreas, una llave renombra su área y ordena las suyas, pero no la archiva", async () => {
  const llave = await correr(ana, "nucleo.crear_llave", { nombre: "renombra", areas: [{ area: ids.area, nivel: "definicion" }] });
  const agente: Actor = { userId: ana.userId, keyId: llave.llave };
  const { version: v0 } = (await correr(agente, "nucleo.listar_areas", {})).areas.find((a: { area: string }) => a.area === ids.area);
  await assert.rejects(correr(agente, "nucleo.cambiar_area", { area: ids.area, nombre: "Sin permiso", version: v0, motivo: "prueba" }));
  await correr(ana, "nucleo.permitir_crear_areas_a_llave", { llave: llave.llave, espacio: ids.espacio, permitir: true });
  const { version } = (await correr(agente, "nucleo.listar_areas", {})).areas.find((a: { area: string }) => a.area === ids.area);
  const r = await correr(agente, "nucleo.cambiar_area", { area: ids.area, nombre: "Otro nombre", version, motivo: "prueba" });
  assert.equal(r.nombre, "Otro nombre");
  assert.deepEqual((await correr(agente, "nucleo.ordenar_areas", { areas: [ids.area] })).areas, [ids.area]);
  await assert.rejects(correr(agente, "nucleo.archivar_area", { area: ids.area, version: r.version, motivo: "prueba" }), falla("sin_permiso"));
});

test("nombres de herramienta únicos y válidos para cada acción", () => {
  const cortos = acciones.map((a) => a.id.split(".")[1]!);
  assert.equal(new Set(cortos).size, cortos.length);
  for (const c of cortos) assert.match(c, /^[a-z_]{1,64}$/);
});

test("cambiar_perfil cambia el nombre y la zona, rechaza zonas falsas y no toca a otra persona", async () => {
  const r = await correr(caro, "nucleo.cambiar_perfil", { nombre: "  Carolina ", zona_horaria: "America/Tijuana" });
  assert.deepEqual(r, { nombre: "Carolina", zona_horaria: "America/Tijuana" });
  assert.equal((await correr(caro, "nucleo.quien_soy", {})).zona_horaria, "America/Tijuana");
  assert.equal((await correr(beto, "nucleo.quien_soy", {})).nombre, "beto");
  await assert.rejects(correr(caro, "nucleo.cambiar_perfil", { zona_horaria: "Marte/Olimpo" }), falla("invalido"));
  await assert.rejects(correr(caro, "nucleo.cambiar_perfil", { nombre: "   " }), falla("invalido"));
  await assert.rejects(correr(caro, "nucleo.cambiar_perfil", {}), falla("invalido"));
});
