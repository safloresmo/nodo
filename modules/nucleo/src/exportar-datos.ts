import { type FieldDef, type Schema, celdaCsv, centsToPesos, orderedFields } from "@nodo/core";
import type { Tx } from "@nodo/db";
import { exportar as definicionDelArea } from "./armar.ts";

// Todo lo de una persona, en formatos abiertos: JSON por colección más CSV de los registros, JSON Lines para el libro,
// y un índice (LEEME.md e indice.json). Corre dentro de una transacción de esa persona, así que la seguridad por filas
// decide qué entra: sus áreas y lo que ya ve de las ajenas, nada más. Escribe por una «salida» que arma el archivo
// en flujo: aquí nunca hay más de una página de registros en memoria.

export type Escribir = (trozo: string | Uint8Array) => Promise<void>;
export interface SalidaDeExportacion {
  archivo(ruta: string, producir: (escribir: Escribir) => Promise<void>): Promise<void>;
}
/** Lo que el servidor de acceso sabe y la base de Nodo no (el correo). Opcional. */
export interface IdentidadDeAcceso {
  correo: string | null;
}

export const FORMATO_DE_EXPORTACION = 1;
const PAGINA = 500;
const EXTENSION_DE_FOTO: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif", "image/avif": "avif" };

/** Lo que caben las fotos en una descarga: por debajo del tope del archivo (200 MB) y del que cada persona tiene para subirlas (100 MB). */
const TOPE_DE_FOTOS = 150 * 1024 * 1024;

/** Escribe cada foto con los bytes que ya están en la base; la que ya no cabe en el tope se anota para decirlo. */
function crearFotos(salida: SalidaDeExportacion, tope: number) {
  let usado = 0;
  const omitidas: string[] = [];
  return {
    omitidas,
    async poner(ruta: string, tipo: string, datos: Buffer): Promise<string | null> {
      const archivo = `${ruta}.${EXTENSION_DE_FOTO[tipo] ?? "bin"}`;
      if (usado + datos.length > tope) {
        omitidas.push(archivo);
        return null;
      }
      usado += datos.length;
      await salida.archivo(archivo, async (w) => w(new Uint8Array(datos)));
      return archivo;
    },
  };
}
type Fotos = ReturnType<typeof crearFotos>;

const slug = (texto: string): string =>
  texto.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "sin-nombre";
const carpeta = (nombre: string, id: string): string => `${slug(nombre)}-${id.slice(-8)}`;
const iso = (d: unknown): string | null => (d instanceof Date ? d.toISOString() : typeof d === "string" ? d : null);
const json = (valor: unknown): string => JSON.stringify(valor, null, 2);

// ---------------------------------------------------------------- CSV

function valorDeCelda(def: FieldDef, valor: unknown): unknown {
  if (valor === null || valor === undefined) return null;
  if (def.tipo === "dinero" && Number.isSafeInteger(valor)) return centsToPesos(valor as number);
  if (def.tipo === "booleano") return valor ? "sí" : "no";
  if (def.tipo === "lista" && Array.isArray(valor)) return valor.join("; ");
  if (typeof valor === "object") return JSON.stringify(valor);
  return valor;
}

/** Los encabezados: la etiqueta de cada campo (con la moneda fija de un dinero) y, si dos se llaman igual, su clave. */
export function columnasCsv(schema: Schema): { clave: string; titulo: string; def: FieldDef }[] {
  const campos = Object.entries(orderedFields(schema));
  const vistos = new Map<string, number>();
  for (const [k, d] of campos) vistos.set(d.etiqueta ?? k, (vistos.get(d.etiqueta ?? k) ?? 0) + 1);
  return campos.map(([clave, def]) => {
    const base = def.etiqueta ?? clave;
    const nombre = (vistos.get(base) ?? 0) > 1 ? `${base} [${clave}]` : base;
    return { clave, def, titulo: def.tipo === "dinero" && def.moneda ? `${nombre} (${def.moneda})` : nombre };
  });
}

// ---------------------------------------------------------------- lectura por páginas

async function* paginas<T>(tx: Tx, texto: string, params: unknown[]): AsyncGenerator<T[]> {
  let ultimo: string | null = null;
  for (;;) {
    const { rows }: { rows: any[] } = await tx.query(texto, [...params, ultimo, PAGINA]);
    if (rows.length === 0) return;
    yield rows as T[];
    ultimo = rows.at(-1)!.id as string;
    if (rows.length < PAGINA) return;
  }
}

const persona = (r: { by_username: string | null; by_name: string | null }) => (r.by_username ? { usuario: r.by_username, nombre: r.by_name } : null);

// ---------------------------------------------------------------- una colección

interface FilaDeColeccion {
  id: string;
  data: Record<string, unknown>;
  version: number;
  archived: boolean;
  fingerprint: string | null;
  batch: string | null;
  created_at: Date;
  updated_at: Date;
  by_username: string | null;
  by_name: string | null;
}
const CONSULTA_DE_REGISTROS = `select r.id, r.data, r.version, r.archived, r.fingerprint, r.batch, r.created_at, r.updated_at, p.username as by_username, p.name as by_name
  from records r left join profiles p on p.user_id = r.created_by
  where r.collection_id = $1 and ($2::uuid is null or r.id > $2) order by r.id limit $3`;

async function colección(tx: Tx, salida: SalidaDeExportacion, fotos: Fotos, base: string, c: { id: string; key: string; name: string; schema: Schema; archived: boolean; owner_module: string | null; module_writes_only: boolean }): Promise<number> {
  let cuenta = 0;
  const camposDeFoto = Object.entries(c.schema.campos).filter(([, d]) => d.tipo === "imagen").map(([k]) => k);
  const conFoto: [string, string][] = [];
  await salida.archivo(`${base}/colecciones/${c.key}.json`, async (w) => {
    await w(`{\n"coleccion": ${json({ clave: c.key, nombre: c.name, archivada: c.archived, modulo: c.owner_module, solo_modulo: c.module_writes_only, esquema: c.schema })},\n`);
    await w(`"nota": "Los importes de dinero van en centavos. Una relación guarda el id del registro al que apunta.",\n"registros": [`);
    let primero = true;
    for await (const filas of paginas<FilaDeColeccion>(tx, CONSULTA_DE_REGISTROS, [c.id])) {
      for (const r of filas) {
        const fila = { id: r.id, datos: r.data, version: r.version, archivado: r.archived, huella: r.fingerprint, lote: r.batch, creado: iso(r.created_at), cambiado: iso(r.updated_at), creado_por: persona(r) };
        await w(`${primero ? "\n" : ",\n"}${JSON.stringify(fila)}`);
        primero = false;
        cuenta++;
        for (const k of camposDeFoto) if (typeof r.data[k] === "string" && r.data[k]) conFoto.push([r.id, k]);
      }
    }
    await w(`${primero ? "" : "\n"}]\n}\n`);
  });
  await salida.archivo(`${base}/colecciones/${c.key}.csv`, async (w) => {
    const columnas = columnasCsv(c.schema);
    const fijas = ["id", "creado", "cambiado", "archivado", "creado por"];
    await w(`﻿${[...fijas, ...columnas.map((x) => x.titulo)].map((x) => celdaCsv(x)).join(",")}\r\n`);
    for await (const filas of paginas<FilaDeColeccion>(tx, CONSULTA_DE_REGISTROS, [c.id])) {
      for (const r of filas) {
        const celdas = [r.id, iso(r.created_at), iso(r.updated_at), r.archived ? "sí" : "no", r.by_name ?? ""].map((v) => celdaCsv(v)).concat(columnas.map((x) => celdaCsv(valorDeCelda(x.def, r.data[x.clave]), !["dinero", "numero", "entero"].includes(x.def.tipo))));
        await w(`${celdas.join(",")}\r\n`);
      }
    }
  });
  // las fotos que ya se bajaron al guardar el registro; la dirección sigue en el JSON
  for (const [id, campo] of conFoto) {
    const f = (await tx.query("select tipo, datos from app.imagen_de($1, $2)", [id, campo])).rows[0];
    if (f) await fotos.poner(`${base}/imagenes/${id}-${campo}`, f.tipo, f.datos);
  }
  return cuenta;
}

// ---------------------------------------------------------------- el libro

async function libro(tx: Tx, salida: SalidaDeExportacion, ruta: string, donde: "area" | "espacio", id: string): Promise<number> {
  let cuenta = 0;
  const filtro = donde === "area" ? "l.area_id = $1" : "l.workspace_id = $1 and l.area_id is null";
  const texto = `select l.id, l.action, l.target_type, l.target_id, l.reason, l.batch, l.undoes, l.at, l.before, l.after, p.username as by_username, p.name as by_name, app.key_label(l.key_id) as key_name
    from ledger l left join profiles p on p.user_id = l.actor_user_id where ${filtro} and ($2::uuid is null or l.id > $2) order by l.id limit $3`;
  await salida.archivo(ruta, async (w) => {
    for await (const filas of paginas<any>(tx, texto, [id])) {
      let trozo = "";
      for (const r of filas) {
        trozo += `${JSON.stringify({ renglon: r.id, cuando: iso(r.at), quien: persona(r), llave: r.key_name, accion: r.action, tipo: r.target_type, objetivo: r.target_id, motivo: r.reason, lote: r.batch, deshace: r.undoes, antes: r.before, despues: r.after })}\n`;
        cuenta++;
      }
      await w(trozo);
    }
  });
  return cuenta;
}

// ---------------------------------------------------------------- todo

const LEEME = (hecho: string, areas: { ruta: string; nombre: string; espacio: string; colecciones: { clave: string; registros: number }[] }[], correo: string | null, omitidas: string[]) => `# Tus datos de Nodo

Exportado el ${hecho}. Formato ${FORMATO_DE_EXPORTACION}.

Todo está en formatos abiertos que cualquier programa lee: JSON, JSON Lines (un objeto por línea) y CSV (UTF-8, separado por comas; ábrelo en una hoja de cálculo).

## Qué hay

- \`perfil.json\`, \`preferencias.json\`, \`dispositivos.json\`, \`llaves.json\`, \`conexiones.json\`: tu cuenta. \`dia_a_dia.json\`: tus planes de «Tu día», uno por día. \`gastos_conectados.json\`: qué gasto de un área es cuál movimiento de Finanzas. \`documentos.json\`: tus documentos de «Yo», sin números completos. \`regalos.json\`: tu lista de «Para regalar». \`personas.json\`: tu gente de «Personas», con lo que anotaste de cada una. \`recuerdos.json\`: tu línea de cada día de «Recuerdos». \`animo.json\`: lo que anotaste de cómo te sientes (solo tuyo, con tus notas). \`recetas.json\`: tus recetas (con ingredientes, pasos, fuente y licencia), tus favoritas (nombre y autor), los precios que anotaste y los ingredientes que no cuentas. \`enlaces.json\`: tus widgets, enlaces públicos, plantillas que compartiste, avisos a otras direcciones y enlaces de cuentas entre amigos, sin sus códigos. Las llaves y las conexiones van solo como datos de referencia (nombre, permisos, fechas): nunca sus secretos ni sus huellas.
- Las fotos que ya están en Nodo, con sus bytes: \`foto_de_perfil.<extensión>\`, \`regalos/<id>.<extensión>\` (el id es el de la persona o la idea en \`regalos.json\`), \`recuerdos/<id>.<extensión>\` (el id es el del día en \`recuerdos.json\`), \`recetas/fotos/<id de la receta>.<extensión>\` y, dentro de cada área, \`imagenes/<id del registro>-<campo>.<extensión>\` (las de los campos de foto) y \`tickets/\` (más abajo).
- \`espacios.json\`: tus espacios y con quién los compartes (solo lo que tú ya ves de las demás personas).
- \`espacios/<espacio>/areas/<área>/\`: cada área que puedes leer, con
  - \`area.json\`: nombre, módulo y tu nivel de acceso.
  - \`definicion.json\`: la definición del área (colecciones, campos y tableros) lista para «armar_area» en otro espacio.
  - \`colecciones/<clave>.json\` y \`.csv\`: los registros de cada colección, también los archivados. Las notas del área son la colección «notas».
  - \`tickets/<id del movimiento o del auto>.<extensión>\`: la foto del ticket de cada movimiento de Finanzas, la de cada auto de Auto y la de cada grupo de amigos, que la tengan.
  - \`tableros.json\`: todos los tableros, tal como están guardados.
  - \`libro.jsonl\`: el historial de cambios del área. \`historial_importado.jsonl\`, si el área trajo uno de «yo».
- \`indice.json\`: este mismo índice, para programas.

## Cómo leerlo

- En el JSON el dinero va en centavos (un entero); en el CSV, en pesos con dos decimales y la moneda en el encabezado. Las fechas, en ISO 8601.
- Una relación guarda el \`id\` del registro al que apunta, dentro del mismo área.
- En el CSV, un texto que empezaría con \`=\`, \`+\`, \`-\` o \`@\` lleva un apóstrofo delante para que una hoja de cálculo no lo tome por fórmula.
- Las áreas de un módulo (como Finanzas) llevan sus colecciones con su estructura propia; el CSV y el JSON las traen completas.

## Volver a cargar un área

1. «armar_area» con \`definicion.json\` (el campo \`definicion\`) crea las colecciones y los tableros.
2. Con «crear_registros», carga cada \`colecciones/<clave>.json\` en el orden de \`orden_de_carga\` de \`indice.json\` (primero las colecciones a las que otras apuntan), con «unidad»: «centavos». Las relaciones apuntan a los ids de esta exportación: cámbialos por los ids nuevos que devolvió cada carga.

## Lo que no incluye

- Tu contraseña, tus llaves de acceso (passkeys) y tus sesiones: los guarda el servicio de acceso y no se exportan.${correo === null ? "" : `\n- Tu correo está en \`perfil.json\`.`}
- Lo que otras personas tienen solo para ellas: las áreas que no compartieron contigo y sus datos privados.
- Las vistas previas de los enlaces y las búsquedas de lugares guardadas (Nodo las vuelve a pedir), las invitaciones con su código, las bitácoras técnicas de las conexiones, las solicitudes de conexión en curso, los reportes de recetas y de plantillas compartidas (los lee quien administra la instalación) y las sesiones de soporte.
- Tus recetas solo salen si el Recetario está agregado en tu cuenta: sin él, Nodo no las puede leer. Agrégalo y vuelve a descargar.${omitidas.length === 0 ? "" : `\n- Estas fotos no cupieron en el tamaño de la descarga y no están (su imagen sigue en Nodo): ${omitidas.join(", ")}.`}

## Contenido

${areas.map((a) => `- **${a.nombre}** (${a.espacio}) — \`${a.ruta}\`: ${a.colecciones.map((c) => `${c.clave} ${c.registros}`).join(", ") || "sin colecciones"}`).join("\n")}
`;

export async function exportarDatos(tx: Tx, salida: SalidaDeExportacion, identidad: IdentidadDeAcceso | null = null, ahora = new Date(), topeDeFotos = TOPE_DE_FOTOS): Promise<void> {
  const fotos = crearFotos(salida, topeDeFotos);
  const yo = (await tx.query("select app.user_id() as id")).rows[0].id as string;
  const documento = async (ruta: string, valor: unknown) => salida.archivo(ruta, async (w) => w(`${json(valor)}\n`));

  // la cuenta
  const perfil = (await tx.query("select username, name, timezone, locale, created_at from profiles where user_id = $1", [yo])).rows[0];
  const foto = (await tx.query("select tipo, huella, datos, octet_length(datos) as bytes, cambiada_en from fotos_de_perfil where user_id = $1", [yo])).rows[0];
  const archivoDeFoto = foto ? await fotos.poner("foto_de_perfil", foto.tipo, foto.datos) : null;
  await documento("perfil.json", { usuario: perfil.username, nombre: perfil.name, zona_horaria: perfil.timezone, idioma: perfil.locale, desde: iso(perfil.created_at), foto_de_perfil: foto ? { archivo: archivoDeFoto, tipo: foto.tipo, huella_sha256: foto.huella, bytes: foto.bytes, cambiada: iso(foto.cambiada_en) } : null, ...(identidad ? { correo: identidad.correo } : {}) });
  const aviso = (await tx.query("select to_char(hora, 'HH24:MI') as hora, apagados, con_montos, con_nombres from notification_settings where user_id = $1", [yo])).rows[0];
  const orden = (await tx.query("select area_ids from area_order where user_id = $1", [yo])).rows[0];
  await documento("preferencias.json", { zona_horaria: perfil.timezone, idioma: perfil.locale, orden_de_areas: orden?.area_ids ?? [], avisos: aviso ? { hora: aviso.hora, apagados: aviso.apagados, con_montos: aviso.con_montos, con_nombres: aviso.con_nombres } : null });
  const dispositivos = (await tx.query("select id, etiqueta, created_at, last_ok_at, failures from push_subscriptions order by created_at, id")).rows;
  await documento("dispositivos.json", { dispositivos: dispositivos.map((d) => ({ id: d.id, etiqueta: d.etiqueta, agregado: iso(d.created_at), ultimo_aviso: iso(d.last_ok_at), rechazos: d.failures })) });
  const planes = (await tx.query("select to_char(day, 'YYYY-MM-DD') as day, items, note, planned_at, closed_at from day_plans where user_id = $1 order by day", [yo])).rows;
  await documento("dia_a_dia.json", { nota: "Lo que planeaste y cerraste cada día en «Tu día». Cada cosa trae el área de la que salió, su texto, a dónde llevaba y si se hizo.", planes: planes.map((p) => ({ dia: p.day, cosas: p.items, linea: p.note, planeado: iso(p.planned_at), cerrado: iso(p.closed_at) })) });
  const docs = (await tx.query("select kind, name, detail, last_digits, to_char(issued_on, 'YYYY-MM-DD') as issued_on, to_char(expires_on, 'YYYY-MM-DD') as expires_on, notice_days, agenda, checklist, history, archived from documents where user_id = $1 order by expires_on, id", [yo])).rows;
  await documento("documentos.json", { nota: "Tus documentos de «Yo»: cuándo vencen, cuándo avisar, la lista para renovar y las renovaciones pasadas. Solo llevan los últimos dígitos, nunca el número completo.", documentos: docs.map((d) => ({ tipo: d.kind, nombre: d.name, detalle: d.detail, ultimos_digitos: d.last_digits, expedido: d.issued_on, vence: d.expires_on, avisar_dias_antes: d.notice_days, en_agenda: d.agenda, para_renovar: d.checklist, renovaciones: d.history, archivado: d.archived })) });
  const gente = (await tx.query("select id, name, relation, likes, avoid, size, notify, notice_days, archived from gift_people where user_id = $1 order by created_at, id", [yo])).rows;
  const fechasDeRegalo = (await tx.query("select recipient_id, kind, label, month, day, year from gift_dates where user_id = $1 order by recipient_id, month, day", [yo])).rows;
  const ideasDeRegalo = (await tx.query("select id, recipient_id, name, note, store, link, price_cents, target_cents, prices, status, occasion, occasion_year, to_char(bought_on, 'YYYY-MM-DD') as bought_on, paid_cents, to_char(given_on, 'YYYY-MM-DD') as given_on, given_note, archived from gift_ideas where user_id = $1 order by created_at, id", [yo])).rows;
  const presupuestosDeRegalo = (await tx.query("select recipient_id, year, amount_cents from gift_budgets where user_id = $1 order by recipient_id, year", [yo])).rows;
  const fotoDeRegalo = new Map<string, string | null>();
  for (const f of (await tx.query("select ref_id from app.regalo_fotos_propias()")).rows) {
    const x = (await tx.query("select tipo, datos from app.regalo_foto_de($1)", [f.ref_id])).rows[0];
    if (x) fotoDeRegalo.set(f.ref_id, await fotos.poner(`regalos/${f.ref_id}`, x.tipo, x.datos));
  }
  await documento("regalos.json", {
    nota: "Tu lista de «Para regalar»: las personas, sus fechas, las ideas con su precio, lo ya comprado y regalado y el presupuesto de cada año. Los montos van en centavos. Solo es tuyo: nadie más lo ve.",
    personas: gente.map((p) => ({
      id: p.id, foto: fotoDeRegalo.get(p.id) ?? null, nombre: p.name, relacion: p.relation, le_gusta: p.likes, mejor_no: p.avoid, talla: p.size, avisar: p.notify, avisar_dias_antes: p.notice_days, quitada: p.archived,
      fechas: fechasDeRegalo.filter((f) => f.recipient_id === p.id).map((f) => ({ tipo: f.kind, etiqueta: f.label, mes: f.month, dia: f.day, anio: f.year })),
      presupuestos: presupuestosDeRegalo.filter((b) => b.recipient_id === p.id).map((b) => ({ desde_el_anio: b.year, centavos: Number(b.amount_cents) })),
      ideas: ideasDeRegalo.filter((i) => i.recipient_id === p.id).map((i) => ({ id: i.id, foto: fotoDeRegalo.get(i.id) ?? null, nombre: i.name, nota: i.note, tienda: i.store, enlace: i.link, precio_centavos: i.price_cents === null ? null : Number(i.price_cents), objetivo_centavos: i.target_cents === null ? null : Number(i.target_cents), precios_vistos: i.prices, estado: i.status, ocasion: i.occasion, ocasion_anio: i.occasion_year, comprado_el: i.bought_on, pagado_centavos: i.paid_cents === null ? null : Number(i.paid_cents), regalado_el: i.given_on, nota_del_regalo: i.given_note, quitada: i.archived })),
    })),
  });
  const gentePersonas = (await tx.query("select id, name, relation, circle, birth_month, birth_day, birth_year, archived from people where user_id = $1 order by created_at, id", [yo])).rows;
  const charlasPersonas = (await tx.query("select person_id, to_char(on_day, 'YYYY-MM-DD') as on_day, note from people_talks where user_id = $1 order by person_id, on_day, created_at", [yo])).rows;
  const recuerdosPersonas = (await tx.query("select person_id, kind, body from people_notes where user_id = $1 order by person_id, created_at, id", [yo])).rows;
  const ligasPersonas = (await tx.query("select person_id, kind, ref from people_links where user_id = $1 order by person_id, kind", [yo])).rows;
  const ajustePersonas = (await tx.query("select open_to_keys from people_settings where user_id = $1", [yo])).rows[0];
  await documento("personas.json", {
    nota: "Tu gente de «Personas»: su círculo (0 cada semana, 1 cada mes, 2 cada tres meses, 3 un par de veces al año, 4 sin ritmo), su cumpleaños, cada vez que hablaron, lo que anotaste para recordar de cada una y a qué ligaste cada persona (los ids son los de «Para regalar», un área de Casa o una cuenta entre amigos). Solo es tuyo: nadie más lo ve, y tus llaves solo si lo abriste.",
    abierta_a_llaves: ajustePersonas?.open_to_keys ?? false,
    personas: gentePersonas.map((p) => ({
      id: p.id, nombre: p.name, relacion: p.relation, circulo: p.circle, quitada: p.archived,
      cumple: p.birth_month === null ? null : { mes: p.birth_month, dia: p.birth_day, anio: p.birth_year },
      charlas: charlasPersonas.filter((c) => c.person_id === p.id).map((c) => ({ dia: c.on_day, nota: c.note })),
      recuerdos: recuerdosPersonas.filter((r) => r.person_id === p.id).map((r) => ({ tipo: r.kind, texto: r.body })),
      ligas: ligasPersonas.filter((l) => l.person_id === p.id).map((l) => ({ tipo: l.kind, ref: l.ref })),
    })),
  });
  const diasRecuerdos = (await tx.query("select id, to_char(day, 'YYYY-MM-DD') as day, body from memories where user_id = $1 order by day", [yo])).rows;
  const ajusteRecuerdos = (await tx.query("select open_to_keys, remind from memory_settings where user_id = $1", [yo])).rows[0];
  const fotoDeRecuerdo = new Map<string, string | null>();
  for (const f of (await tx.query("select memory_id from app.recuerdo_fotos_propias()")).rows) {
    const x = (await tx.query("select tipo, datos from app.recuerdo_foto_de($1)", [f.memory_id])).rows[0];
    if (x) fotoDeRecuerdo.set(f.memory_id, await fotos.poner(`recuerdos/${f.memory_id}`, x.tipo, x.datos));
  }
  await documento("recuerdos.json", {
    nota: "Tu línea de cada día de «Recuerdos», con su foto si la tiene (en la carpeta recuerdos/). Lo que se completa solo con otras áreas se lee de ellas y no se guarda aquí. Solo es tuyo: nadie más lo ve, y tus llaves solo si lo abriste.",
    abierta_a_llaves: ajusteRecuerdos?.open_to_keys ?? false,
    recordatorio_de_la_noche: ajusteRecuerdos?.remind ?? false,
    dias: diasRecuerdos.map((d) => ({ id: d.id, dia: d.day, texto: d.body, foto: fotoDeRecuerdo.get(d.id) ?? null })),
  });
  const sentir = (await tx.query("select a.name as area, to_char(d.day, 'YYYY-MM-DD') as day, d.mood, d.note from mood_days d join areas a on a.id = d.area_id where d.user_id = $1 order by a.name, d.day", [yo])).rows;
  const sint = (await tx.query("select a.name as area, s.name, s.archived, to_char(d.day, 'YYYY-MM-DD') as day, d.strength from symptom_days d join symptoms s on s.id = d.symptom_id join areas a on a.id = d.area_id where d.user_id = $1 order by a.name, d.day, s.name", [yo])).rows;
  const recordatorios = (await tx.query("select a.name as area, s.reminder from mood_settings s join areas a on a.id = s.area_id where s.user_id = $1 order by a.name", [yo])).rows;
  const lista = (await tx.query("select a.name as area, s.name, s.archived from symptoms s join areas a on a.id = s.area_id where s.user_id = $1 order by a.name, s.created_at, s.id", [yo])).rows;
  await documento("animo.json", { nota: "Lo que anotaste en «Cómo te sientes»: ánimo de 1 (muy bajo) a 5 (muy bien), tus notas y la fuerza de cada síntoma de 0 (nada) a 3 (fuerte). Solo es tuyo: nadie más de tus espacios lo ve.", dias: sentir.map((r) => ({ area: r.area, dia: r.day, animo: r.mood, nota: r.note })), recordatorios: recordatorios.map((r) => ({ area: r.area, recordar: r.reminder })), lista_de_sintomas: lista.map((r) => ({ area: r.area, sintoma: r.name, quitado: r.archived })), sintomas: sint.map((r) => ({ area: r.area, dia: r.day, sintoma: r.name, quitado: r.archived, fuerza: r.strength })) });
  // el Recetario: sus recetas, lo que guardó y los precios que anotó (solo se leen con el Recetario agregado)
  const miembro = (await tx.query("select desde from recetario_miembros where user_id = $1", [yo])).rows[0];
  const propias = (await tx.query("select id, nombre, tipo_comida, porciones, minutos_preparacion, minutos_coccion, dificultad, cocina, etiquetas, ingredientes, pasos, fuente_nombre, fuente_url, fuente_licencia, foto_url, foto_huella is not null as con_foto, archivada, creada_en, actualizada_en from recetas where autor_id = $1 order by creada_en, id", [yo])).rows;
  const favoritas = (await tx.query("select f.receta_id, r.nombre, a.nombre as autor from recetas_favoritas f left join recetas r on r.id = f.receta_id left join lateral app.autor_de_receta(r.autor_id) a on true where f.user_id = $1 order by r.nombre, f.receta_id", [yo])).rows;
  const precios = (await tx.query("select clave, nombre, receta_id, centavos, cantidad::float8 as cantidad, base, to_char(anotado, 'YYYY-MM-DD') as anotado from recetas_precios where user_id = $1 order by clave, receta_id nulls first", [yo])).rows;
  const sinContar = (await tx.query("select receta_id, clave from recetas_sin_contar where user_id = $1 order by receta_id, clave", [yo])).rows;
  const fotoDeReceta = new Map<string, string | null>();
  for (const r of propias.filter((x) => x.con_foto)) {
    const x = (await tx.query("select tipo, datos from app.receta_foto($1)", [r.id])).rows[0];
    if (x) fotoDeReceta.set(r.id, await fotos.poner(`recetas/fotos/${r.id}`, x.tipo, x.datos));
  }
  await documento("recetas.json", {
    nota: "Tus recetas del Recetario, las que guardaste de otras personas (solo su nombre y quién las subió), los precios que anotaste («centavos» por una «cantidad» de una «base») y los ingredientes que no cuentas en una receta. Las recetas de otras personas no se copian: son suyas.",
    miembro_desde: iso(miembro?.desde),
    propias: propias.map((r) => ({ id: r.id, nombre: r.nombre, tipo_de_comida: r.tipo_comida, porciones: r.porciones, minutos_de_preparacion: r.minutos_preparacion, minutos_de_coccion: r.minutos_coccion, dificultad: r.dificultad, cocina: r.cocina, etiquetas: r.etiquetas, ingredientes: r.ingredientes, pasos: r.pasos, fuente: r.fuente_nombre ? { nombre: r.fuente_nombre, url: r.fuente_url, licencia: r.fuente_licencia } : null, foto_url: r.foto_url, foto: fotoDeReceta.get(r.id) ?? null, archivada: r.archivada, creada: iso(r.creada_en), cambiada: iso(r.actualizada_en) })),
    favoritas: favoritas.map((f) => ({ receta: f.receta_id, nombre: f.nombre, autor: f.autor })),
    precios: precios.map((p) => ({ ingrediente: p.nombre, clave: p.clave, receta: p.receta_id, centavos: p.centavos, cantidad: p.cantidad, base: p.base, anotado: p.anotado })),
    sin_contar: sinContar.map((s) => ({ receta: s.receta_id, ingrediente: s.clave })),
  });
  // widgets, enlaces y avisos: datos de referencia; los códigos y las firmas nunca salen
  const widgets = (await tx.query("select id, nombre, area_id, clase, dashboard_id, block_id, con_importes, con_medicinas, created_at, last_used_at, uses from widgets where owner_id = $1 order by created_at, id", [yo])).rows;
  const publicos = (await tx.query("select id, titulo, area_id, dashboard_id, blocks, con_montos, con_autores, pass_hash is not null as con_contrasena, created_at, last_used_at, opens from public_links where owner_id = $1 order by created_at, id", [yo])).rows;
  const plantillas = (await tx.query("select id, titulo, area_id, vista, instalaciones, aperturas, created_at from plantilla_enlaces where owner_id = $1 order by created_at, id", [yo])).rows;
  const avisos = (await tx.query("select id, nombre, area_id, url, eventos, con_contenido, since, failures, disabled_at, disabled_reason from webhook_endpoints where user_id = $1 order by since, id", [yo])).rows;
  const deAmigos = (await tx.query("select id, area_id, group_id, prefix, notices, settled_at, created_at, revoked_at, last_used_at, opens from friend_links where owner_id = $1 order by created_at, id", [yo])).rows;
  // el mismo gasto en su área y en Finanzas: solo las conexiones que la persona puede leer en los dos lados
  const gastosConectados = (await tx.query("select record_id, movement_id, area_id, finance_id, kind, created_at from money_links order by id")).rows;
  const preferencias = (await tx.query("select area_id, mode, finance_id, account_id, category_id, detail from money_preferences where user_id = $1 order by area_id", [yo])).rows;
  await documento("gastos_conectados.json", {
    conexiones: gastosConectados.map((c) => ({ registro: c.record_id, movimiento: c.movement_id, area: c.area_id, finanzas: c.finance_id, tipo: c.kind, desde: iso(c.created_at) })),
    preferencias: preferencias.map((p) => ({ area: p.area_id, modo: p.mode, finanzas: p.finance_id, cuenta: p.account_id, categoria: p.category_id, con_detalle: p.detail })),
  });
  await documento("enlaces.json", {
    nota: "Solo datos de referencia: el código de cada widget y de cada enlace, y el secreto de cada aviso, no se guardan en un lugar donde se puedan exportar.",
    widgets: widgets.map((w) => ({ id: w.id, nombre: w.nombre, area: w.area_id, clase: w.clase, tablero: w.dashboard_id, bloque: w.block_id, con_importes: w.con_importes, con_medicinas: w.con_medicinas, creado: iso(w.created_at), ultimo_uso: iso(w.last_used_at), usos: w.uses })),
    enlaces_publicos: publicos.map((l) => ({ id: l.id, titulo: l.titulo, area: l.area_id, tablero: l.dashboard_id, bloques: l.blocks, con_montos: l.con_montos, con_autores: l.con_autores, con_contrasena: l.con_contrasena, creado: iso(l.created_at), ultimo_uso: iso(l.last_used_at), aperturas: l.opens })),
    plantillas_compartidas: plantillas.map((l) => ({ id: l.id, titulo: l.titulo, area: l.area_id, colecciones: l.vista.colecciones.length, tableros: l.vista.tableros.length, creado: iso(l.created_at), aperturas: l.aperturas, instalaciones: l.instalaciones })),
    avisos: avisos.map((a) => ({ id: a.id, nombre: a.nombre, area: a.area_id, url: a.url, eventos: a.eventos, con_contenido: a.con_contenido, desde: iso(a.since), fallos: a.failures, apagado: iso(a.disabled_at), motivo_del_apagado: a.disabled_reason })),
    enlaces_de_amigos: deAmigos.map((l) => ({ id: l.id, area: l.area_id, grupo: l.group_id, prefijo: l.prefix, avisos_de_pago: l.notices, saldado: iso(l.settled_at), creado: iso(l.created_at), revocado: iso(l.revoked_at), ultimo_uso: iso(l.last_used_at), aperturas: l.opens })),
  });
  const llaves = (await tx.query(
    `select k.id, k.name, k.kind, k.prefix, k.created_at, k.expires_at, k.revoked_at, k.last_used_at,
            coalesce((select json_agg(json_build_object('area', g.area_id, 'nivel', g.level) order by g.area_id) from key_grants g where g.key_id = k.id), '[]') as areas,
            coalesce((select json_agg(s.workspace_id order by s.workspace_id) from key_space_grants s where s.key_id = k.id), '[]') as crea_areas_en,
            coalesce((select json_agg(c.connection_id order by c.connection_id) from key_connections c where c.key_id = k.id), '[]') as conexiones
     from agent_keys k where k.user_id = $1 and k.deleted_at is null order by k.created_at, k.id`,
    [yo],
  )).rows;
  await documento("llaves.json", { nota: "Solo datos de referencia: el texto de una llave nunca se guarda, así que no se puede exportar.", llaves: llaves.map((k) => ({ id: k.id, nombre: k.name, clase: k.kind, prefijo: k.prefix, creada: iso(k.created_at), caduca: iso(k.expires_at), revocada: iso(k.revoked_at), ultimo_uso: iso(k.last_used_at), areas: k.areas, crea_areas_en: k.crea_areas_en, conexiones_permitidas: k.conexiones })) });
  const conexiones = (await tx.query("select id, connector_id, name, area_id, status, sync_every, last_sync_at, failures, settings, created_at, disconnected_at from connections where user_id = $1 order by created_at, id", [yo])).rows;
  await documento("conexiones.json", { nota: "Solo datos de referencia: el secreto de cada conexión no sale de Nodo.", conexiones: conexiones.map((c) => ({ id: c.id, servicio: c.connector_id, nombre: c.name, area: c.area_id, estado: c.status, cada_minutos: c.sync_every, ultima_sincronizacion: iso(c.last_sync_at), fallos: c.failures, ajustes: c.settings, creada: iso(c.created_at), desconectada: iso(c.disconnected_at) })) });

  // espacios y con quién se comparten
  const espacios = (await tx.query(
    `select w.id, w.name, w.kind, w.created_at, app.role_in(w.id) as role, app.is_guest(w.id) as guest, o.username as owner_username, o.name as owner_name,
            coalesce((select json_agg(json_build_object('usuario', p.username, 'nombre', p.name, 'rol', m.role, 'invitado', m.guest) order by m.since, p.username)
                      from memberships m join profiles p on p.user_id = m.user_id where m.workspace_id = w.id), '[]') as members
     from workspaces w join profiles o on o.user_id = w.owner_id order by w.created_at, w.id`,
  )).rows;
  await documento("espacios.json", { espacios: espacios.map((e) => ({ id: e.id, nombre: e.kind === "personal" ? "Personal" : e.name, tipo: e.kind, tu_rol: e.role, invitada_a_areas_sueltas: e.guest, creado: iso(e.created_at), dueno: { usuario: e.owner_username, nombre: e.owner_name }, miembros: e.members })) });

  // cada espacio y cada área que se puede leer
  const indice: { ruta: string; nombre: string; espacio: string; colecciones: { clave: string; registros: number }[] }[] = [];
  const resumen: Record<string, unknown>[] = [];
  for (const e of espacios) {
    const base = `espacios/${carpeta(e.kind === "personal" ? "personal" : e.name, e.id)}`;
    const delEspacio = await libro(tx, salida, `${base}/libro_del_espacio.jsonl`, "espacio", e.id);
    const areas = (await tx.query("select id, name, module, module_version, archived, position, version, created_at from areas where workspace_id = $1 order by position, created_at, id", [e.id])).rows;
    for (const a of areas) {
      const ruta = `${base}/areas/${carpeta(a.name, a.id)}`;
      const nivel = e.role === "owner" || e.role === "admin" ? "definicion" : (await tx.query("select level from area_grants where area_id = $1 and user_id = $2", [a.id, yo])).rows[0]?.level ?? null;
      await documento(`${ruta}/area.json`, { id: a.id, nombre: a.name, modulo: a.module, version_del_modulo: a.module_version, archivada: a.archived, creada: iso(a.created_at), tu_acceso: nivel, espacio: e.id });
      const def = await definicionDelArea(tx, a.id, false);
      await documento(`${ruta}/definicion.json`, { nombre: def.nombre, definicion: def.definicion, avisos: def.avisos });
      const cols = (await tx.query("select id, key, name, schema, archived, owner_module, module_writes_only from collections where area_id = $1 order by archived, id", [a.id])).rows;
      const dibujo: { clave: string; registros: number }[] = [];
      for (const c of cols) dibujo.push({ clave: c.key, registros: await colección(tx, salida, fotos, ruta, c) });
      // la foto del ticket de cada movimiento: aquí sí van los bytes, porque no hay otra copia en ningún sitio
      for (const t of (await tx.query("select registro_id, tipo from app.tickets_del_area($1)", [a.id])).rows) {
        const foto = (await tx.query("select datos from app.ticket_de($1)", [t.registro_id])).rows[0];
        if (foto) await fotos.poner(`${ruta}/tickets/${t.registro_id}`, t.tipo as string, foto.datos as Buffer);
      }
      const tableros = (await tx.query("select id, name, definition, visible, version, created_at from dashboards where area_id = $1 order by created_at, id", [a.id])).rows;
      await documento(`${ruta}/tableros.json`, { nota: "Los bloques nombran las colecciones por su id; la definición con claves, lista para volver a armar, está en definicion.json.", tableros: tableros.map((t) => ({ id: t.id, nombre: t.name, visible: t.visible, version: t.version, creado: iso(t.created_at), definicion: t.definition })) });
      const delArea = await libro(tx, salida, `${ruta}/libro.jsonl`, "area", a.id);
      let importados = 0;
      const hay = (await tx.query("select 1 from imported_ledger where area_id = $1 limit 1", [a.id])).rowCount;
      if (hay) {
        await salida.archivo(`${ruta}/historial_importado.jsonl`, async (w) => {
          for await (const filas of paginas<any>(tx, "select id, record_id, at, actor_label, target_type, action, before, after, reason, source from imported_ledger where area_id = $1 and ($2::uuid is null or id > $2) order by id limit $3", [a.id])) {
            await w(filas.map((r) => `${JSON.stringify({ origen: r.source, registro: r.record_id, cuando: iso(r.at), quien: r.actor_label, accion: r.action, tipo: r.target_type, antes: r.before, despues: r.after, motivo: r.reason })}\n`).join(""));
            importados += filas.length;
          }
        });
      }
      // las colecciones a las que otras apuntan, primero (para volver a cargar los registros)
      const orden = ordenDeCarga(cols.map((c) => ({ key: c.key, schema: c.schema as Schema })));
      indice.push({ ruta, nombre: a.name, espacio: e.kind === "personal" ? "Personal" : e.name, colecciones: dibujo });
      resumen.push({ espacio: e.id, area: a.id, nombre: a.name, modulo: a.module, ruta, colecciones: dibujo, orden_de_carga: orden, renglones_del_libro: delArea, renglones_importados: importados, archivada: a.archived });
    }
    resumen.push({ espacio: e.id, libro_del_espacio: delEspacio, ruta: `${base}/libro_del_espacio.jsonl` });
  }
  await documento("indice.json", { formato: FORMATO_DE_EXPORTACION, exportado: ahora.toISOString(), fotos_omitidas: fotos.omitidas, contenido: resumen });
  await salida.archivo("LEEME.md", async (w) => w(LEEME(ahora.toISOString().slice(0, 10), indice, identidad ? identidad.correo : null, fotos.omitidas)));
}

/** Las claves de las colecciones con las que no dependen de otras primero; una relación a sí misma no cuenta. */
export function ordenDeCarga(cols: { key: string; schema: Schema }[]): string[] {
  const claves = new Set(cols.map((c) => c.key));
  const falta = new Map(cols.map((c) => [c.key, new Set(Object.values(c.schema.campos).filter((d) => d.tipo === "relacion" && d.coleccion && d.coleccion !== c.key && claves.has(d.coleccion)).map((d) => d.coleccion!))]));
  const orden: string[] = [];
  while (falta.size) {
    const listas = [...falta].filter(([, dep]) => [...dep].every((d) => orden.includes(d)));
    // un ciclo entre colecciones (que el esquema no impide) se corta por la primera
    const elegidas = listas.length ? listas : [[...falta][0]!];
    for (const [k] of elegidas) {
      orden.push(k);
      falta.delete(k);
    }
  }
  return orden;
}
