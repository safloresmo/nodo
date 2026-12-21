import { type Schema, invalidoCon } from "@nodo/core";
import { problemasDeBloque, revisarTablero } from "./validar.ts";
import { z } from "zod";

// El catálogo cerrado de bloques: cada uno declara el esquema de sus opciones, y un tablero
// es JSON validado contra ellos. Los datos de cada bloque no se calculan aquí.

export const BLOCK_TYPES = ["cifra", "tira", "lista", "fichas", "linea", "barras", "progreso", "calendario", "composicion", "comparacion", "mapa", "galeria"] as const;
export type BlockType = (typeof BLOCK_TYPES)[number];

export { FORMAS, arrancaEnCero } from "./formas.ts";
import { FORMAS } from "./formas.ts";

const forma = <T extends keyof typeof FORMAS>(tipo: T) => z.enum(FORMAS[tipo], { error: `«forma» debe ser una de: ${FORMAS[tipo].join(", ")}` }).optional().describe(`Cómo se dibuja: ${FORMAS[tipo].join(", ")}. Quien mira puede cambiarla; esto fija la inicial.`);

/** Qué es cada opción que falta, para que el mensaje diga cómo arreglarla. */
const AYUDA: Record<string, string> = {
  campo_fecha: "el campo de fecha de cada registro, por ejemplo «fecha»",
  campo_valor: "el campo numérico o de dinero que se suma o se grafica",
  operacion: "cómo se calcula: «suma» (con su campo), «cuenta», «promedio» o «ultimo»",
  agrupar: "«dia», «semana» o «mes»",
  agrupar_por: "por qué campo se agrupa, por ejemplo { \"campo\": \"categoria\" }",
  campo_etiqueta: "el campo con el nombre de cada fila",
  meta: "el valor que cuenta como 100 %",
};
const falta = (k: string) => `falta «${k}»${AYUDA[k] ? `: ${AYUDA[k]}` : ""}`;

const campo = (que: string) => z.string().min(1).describe(`Clave del campo ${que}.`);
const periodo = z.enum(["dia", "semana", "mes"]);
const meta = z.number().finite();

const filtro = z.strictObject({
  campo: campo("por el que se filtra"),
  op: z.enum(["igual", "desde", "hasta"]).describe("«igual» compara; «desde» y «hasta» acotan un rango de fechas o de números, con el valor incluido."),
  valor: z.union([z.string(), z.number(), z.boolean()]).describe("Con qué se compara. Las fechas van como AAAA-MM-DD."),
});

const comunes = {
  titulo: z.string().trim().min(1).max(80).optional().describe("Título que se muestra sobre el bloque."),
  coleccion: z.uuid().describe("Id de la colección de donde lee el bloque."),
  filtro: z.array(filtro).max(5).optional().describe("Hasta 5 condiciones; deben cumplirse todas."),
};

/** Lo que cifra, tira y lista pueden leer además de una colección: una cifra o una tabla ya calculada por el módulo del área. */
const resumen = z
  .strictObject({
    clave: z.string().regex(/^[a-z][a-z0-9_]*$/).describe("Cuál: por ejemplo «disponible» o «saldos» en Finanzas."),
    area: z.uuid().optional().describe("El área que lo calcula; sin ella, la misma del tablero."),
  })
  .describe("En vez de «coleccion»: una cifra o una tabla ya calculada por el resumen del módulo del área.");
const deUnaFuente = { ...comunes, coleccion: comunes.coleccion.optional(), resumen: resumen.optional() };
const unaSolaFuente = (o: { coleccion?: string | undefined; resumen?: unknown }, ctx: z.RefinementCtx) => {
  if (Boolean(o.coleccion) === Boolean(o.resumen)) ctx.addIssue({ code: "custom", path: ["coleccion"], message: "indica «coleccion» (el id de una colección del área, mira «describir_coleccion») o «resumen» (lo que calcula el módulo del área), una de las dos" });
};

const conCampo = (o: { operacion?: string | undefined; campo?: string | undefined }, ctx: z.RefinementCtx) => {
  if (!o.operacion) ctx.addIssue({ code: "custom", path: ["operacion"], message: falta("operacion") });
  else if (o.operacion !== "cuenta" && !o.campo) ctx.addIssue({ code: "custom", path: ["campo"], message: `la operación «${o.operacion}» necesita «campo»: el campo numérico que se calcula` });
};

const tendencia = z
  .union([z.strictObject({ resumen }), z.strictObject({ campo_fecha: campo("de fecha del eje horizontal"), agrupar: periodo })])
  .describe("Una minigráfica bajo la cifra: con «resumen», una serie ya calculada por el módulo; con una colección, la misma operación de la cifra por día, semana o mes.");

/** La frase que la hoja principal dice sobre la cifra; se arma con los datos del propio tablero (ver frase.ts). */
const frase = z
  .strictObject({
    texto: z.string().trim().min(1).max(160).describe("Lo que dice la hoja. «{valor}» es esta cifra; «{bloque.total}», «{bloque.valor}», «{bloque.primero}», «{bloque.segundo}» y «{bloque.tercero}» leen otro bloque del tablero por su id (de una lista: su total y el texto de su primera o segunda fila; de una cifra: su valor; de una tira: sus cifras). «{bloque.total?uno|otros}» elige la palabra según el número."),
    sin: z.string().trim().min(1).max(120).optional().describe("Lo que dice cuando algo de la frase no tiene dato (por ejemplo, una lista vacía)."),
    pie: z.string().trim().min(1).max(120).optional().describe("Una línea de apoyo al pie de la hoja, con los mismos huecos; si a alguno le falta el dato, no se muestra."),
    hecho: z.string().optional().describe("Id de una lista del tablero con una casilla: añade un botón «Hecho» que marca su primera fila."),
  })
  .describe("Una frase de la hoja principal, con la cifra de apoyo. Sin ella, la hoja dice una por omisión a partir de la meta o la tendencia.");

const cifra = z
  .strictObject({
    ...deUnaFuente,
    operacion: z.enum(["suma", "cuenta", "promedio", "ultimo"]).optional().describe("Qué se calcula con los registros. No va con «resumen»."),
    campo: campo("que se calcula").optional().describe("Obligatorio salvo en «cuenta»."),
    meta: meta.optional().describe("Valor al que se quiere llegar; se muestra junto a la cifra."),
    tendencia: tendencia.optional(),
    foco: z.boolean().optional().describe("La hoja principal del tablero, oscura; como mucho una por tablero."),
    frase: frase.optional(),
  })
  .superRefine(unaSolaFuente)
  .superRefine((o, ctx) => {
    if (o.resumen) {
      for (const k of ["operacion", "campo", "filtro"] as const) if (o[k] !== undefined) ctx.addIssue({ code: "custom", path: [k], message: `«${k}» no va con «resumen»: la cifra ya viene calculada` });
    } else if (o.coleccion) conCampo(o, ctx);
    if (o.tendencia) {
      if ("resumen" in o.tendencia && !o.resumen) ctx.addIssue({ code: "custom", path: ["tendencia"], message: "una tendencia con «resumen» solo va en una cifra que también lee un resumen" });
      if ("campo_fecha" in o.tendencia && o.resumen) ctx.addIssue({ code: "custom", path: ["tendencia"], message: "una cifra con «resumen» usa una tendencia con «resumen»" });
    }
  });

const progreso = z
  .strictObject({
    ...deUnaFuente,
    operacion: z.enum(["suma", "cuenta", "promedio", "ultimo"]).optional().describe("Qué se calcula con los registros. No va con «resumen»."),
    campo: campo("que se calcula").optional().describe("Obligatorio salvo en «cuenta»."),
    meta: meta.positive().optional().describe("Valor que cuenta como 100 %. Con una tabla de «resumen», cada fila trae la suya."),
    campo_etiqueta: campo("con el nombre de cada fila (varias metas a la vez)").optional(),
    campo_valor: campo("con lo avanzado en cada fila").optional(),
    campo_meta: campo("con la meta de cada fila").optional(),
    limite: z.number().int().min(1).max(30).default(12).describe("Cuántas filas se muestran cuando hay varias."),
    forma: forma("progreso"),
  })
  .superRefine(unaSolaFuente)
  .superRefine((o, ctx) => {
    const tabla = o.campo_etiqueta !== undefined || o.campo_valor !== undefined || o.campo_meta !== undefined;
    if (o.coleccion && o.campo_etiqueta !== undefined) {
      // una fila por registro: cada uno trae lo avanzado y su meta, o todos comparten «meta»
      if (!o.campo_valor) ctx.addIssue({ code: "custom", path: ["campo_valor"], message: "con «campo_etiqueta» falta «campo_valor»: el campo con lo avanzado en cada fila" });
      if (o.campo_meta === undefined && o.meta === undefined) ctx.addIssue({ code: "custom", path: ["meta"], message: "falta «meta» (un valor común que cuenta como 100 %) o «campo_meta» (el campo con la meta de cada registro)" });
      for (const k of ["operacion", "campo"] as const) if (o[k] !== undefined) ctx.addIssue({ code: "custom", path: [k], message: `«${k}» no va con varias filas` });
    } else if (o.coleccion) {
      conCampo(o, ctx);
      if (o.meta === undefined) ctx.addIssue({ code: "custom", path: ["meta"], message: falta("meta") });
      for (const k of ["campo_valor", "campo_meta"] as const) if (o[k] !== undefined) ctx.addIssue({ code: "custom", path: [k], message: `«${k}» solo va con «campo_etiqueta»` });
    } else if (o.resumen) {
      for (const k of ["operacion", "campo", "filtro"] as const) if (o[k] !== undefined) ctx.addIssue({ code: "custom", path: [k], message: `«${k}» no va con «resumen»` });
      if (tabla) {
        for (const k of ["campo_etiqueta", "campo_valor", "campo_meta"] as const) if (!o[k]) ctx.addIssue({ code: "custom", path: [k], message: `con una tabla de «resumen» ${falta(k)}` });
      } else if (o.meta === undefined) ctx.addIssue({ code: "custom", path: ["meta"], message: falta("meta") });
    }
  });

/** Lo que leen las gráficas de series y repartos: una colección o un resumen del módulo. */
const deTabla = (extra: z.ZodRawShape = {}) => ({ ...deUnaFuente, ...extra });
const sinResumenNiColeccion = (o: Record<string, unknown>, ctx: z.RefinementCtx, propios: string[], conColeccion: string[]) => {
  const dice = (k: string, m: string) => ctx.addIssue({ code: "custom", path: [k], message: m });
  if (o.resumen) {
    for (const k of conColeccion) if (o[k] !== undefined) dice(k, `«${k}» no va con «resumen»: ya viene calculado; quítalo o lee de una «coleccion»`);
    for (const k of propios) if (o[k] === undefined) dice(k, `con «resumen» ${falta(k)}`);
  } else if (o.coleccion) {
    for (const k of conColeccion) if (o[k] === undefined) dice(k, falta(k));
    for (const k of propios) if (o[k] !== undefined) dice(k, `«${k}» solo va con «resumen»`);
  }
};

const linea = z
  .strictObject({
    ...deTabla(),
    campo_fecha: campo("de fecha del eje horizontal").optional(),
    campo_valor: campo("numérico que se grafica").optional(),
    operacion: z.enum(["suma", "promedio", "ultimo"]).optional().describe("Cómo se junta el valor de cada periodo."),
    agrupar: periodo.optional().describe("Un punto por día, semana o mes. Con «resumen» solo da el formato de las fechas."),
    meta: meta.optional().describe("Línea de referencia."),
    nombre: z.string().trim().min(1).max(40).optional().describe("Cómo se llama la serie, para la leyenda."),
    referencia: z.strictObject({ resumen, nombre: z.string().trim().min(1).max(40).optional() }).optional().describe("Con «resumen»: una segunda serie punteada para comparar, por ejemplo lo aportado contra lo que vale."),
    forma: forma("linea"),
    desde_cero: z.boolean().optional().describe("Si el eje vertical arranca en cero. Sin él: sí en área y barras, no en línea. Ponlo en false para medidas como el peso o un saldo, donde importa el cambio y no la magnitud."),
  })
  .superRefine(unaSolaFuente)
  .superRefine((o, ctx) => {
    sinResumenNiColeccion(o, ctx, [], ["campo_fecha", "campo_valor", "operacion"]);
    if (o.coleccion && !o.agrupar) ctx.addIssue({ code: "custom", path: ["agrupar"], message: falta("agrupar") });
    if (o.resumen && o.filtro !== undefined) ctx.addIssue({ code: "custom", path: ["filtro"], message: "«filtro» no va con «resumen»" });
    if (o.referencia && !o.resumen) ctx.addIssue({ code: "custom", path: ["referencia"], message: "«referencia» solo va con «resumen»" });
  });

const comparacion = z
  .strictObject({
    ...deTabla(),
    campo_fecha: campo("de fecha de cada registro").optional(),
    campo_valor: campo("numérico que se suma").optional().describe("Sin él se cuentan los registros."),
    periodo: z.enum(["semana", "mes"]).default("mes").describe("Qué periodo se compara con el anterior."),
    forma: forma("comparacion"),
  })
  .superRefine(unaSolaFuente)
  .superRefine((o, ctx) => {
    sinResumenNiColeccion(o, ctx, [], ["campo_fecha"]);
    if (o.resumen && (o.filtro !== undefined || o.campo_valor !== undefined)) ctx.addIssue({ code: "custom", path: ["filtro"], message: "«filtro» y «campo_valor» no van con «resumen»" });
  });

const mapa = z
  .strictObject({
    ...deTabla(),
    campo_fecha: campo("de fecha de cada registro").optional(),
    campo_valor: campo("numérico que se suma").optional().describe("Sin él se cuentan los registros de cada día."),
    semanas: z.number().int().min(4).max(26).default(12).describe("Cuántas semanas hacia atrás, hasta hoy."),
    unidad: z.string().min(1).max(12).optional().describe("La unidad de lo que se suma por día («min», «h»), para decirla junto a sus cifras."),
  })
  .superRefine(unaSolaFuente)
  .superRefine((o, ctx) => {
    sinResumenNiColeccion(o, ctx, [], ["campo_fecha"]);
    if (o.resumen && (o.filtro !== undefined || o.campo_valor !== undefined)) ctx.addIssue({ code: "custom", path: ["filtro"], message: "«filtro» y «campo_valor» no van con «resumen»" });
  });

const composicion = z
  .strictObject({
    ...deTabla(),
    agrupar_por: z.strictObject({ campo: campo("de texto o de relación por el que se reparte") }).optional(),
    operacion: z.enum(["suma", "cuenta"]).optional(),
    campo_valor: campo("que se suma").optional().describe("Obligatorio con «suma»."),
    campo_etiqueta: campo("con el nombre de cada parte de la tabla").optional(),
    partes: z.number().int().min(2).max(6).default(6).describe("Cuántas partes se nombran; el resto se junta en «Otros»."),
    forma: forma("composicion"),
  })
  .superRefine(unaSolaFuente)
  .superRefine((o, ctx) => {
    if (o.resumen) {
      for (const k of ["agrupar_por", "operacion", "filtro"] as const) if (o[k] !== undefined) ctx.addIssue({ code: "custom", path: [k], message: `«${k}» no va con «resumen»` });
      for (const k of ["campo_etiqueta", "campo_valor"] as const) if (!o[k]) ctx.addIssue({ code: "custom", path: [k], message: `con «resumen» ${falta(k)}` });
    } else if (o.coleccion) {
      if (!o.agrupar_por) ctx.addIssue({ code: "custom", path: ["agrupar_por"], message: falta("agrupar_por") });
      if (!o.operacion) ctx.addIssue({ code: "custom", path: ["operacion"], message: falta("operacion") });
      else if (o.operacion === "suma" && !o.campo_valor) ctx.addIssue({ code: "custom", path: ["campo_valor"], message: "la operación «suma» necesita «campo_valor»: el campo numérico o de dinero que se suma" });
      if (o.campo_etiqueta !== undefined) ctx.addIssue({ code: "custom", path: ["campo_etiqueta"], message: "«campo_etiqueta» solo va con «resumen»" });
    }
  });

const barras = z
  .strictObject({
    ...deUnaFuente,
    agrupar_por: z
      .union([z.strictObject({ campo: campo("de texto o de relación por el que se agrupa") }), z.strictObject({ campo_fecha: campo("de fecha por el que se agrupa"), periodo })])
      .optional()
      .describe("Una barra por cada valor de un campo de texto o de relación, o por cada día, semana o mes de un campo de fecha."),
    operacion: z.enum(["suma", "cuenta"]).optional(),
    campo_valor: campo("que se suma").optional().describe("Obligatorio con «suma». Con «resumen», la columna con el valor; puede ser negativo."),
    campo_etiqueta: campo("con el nombre de cada barra de la tabla").optional(),
    limite: z.number().int().min(2).max(24).default(12).describe("Cuántas barras se dibujan; con más, por texto el resto se junta en «Otros» y por fecha quedan las más recientes."),
    forma: forma("barras"),
  })
  .superRefine(unaSolaFuente)
  .superRefine((o, ctx) => {
    if (o.resumen) {
      for (const k of ["agrupar_por", "operacion", "filtro"] as const) if (o[k] !== undefined) ctx.addIssue({ code: "custom", path: [k], message: `«${k}» no va con «resumen»` });
      for (const k of ["campo_etiqueta", "campo_valor"] as const) if (!o[k]) ctx.addIssue({ code: "custom", path: [k], message: `con «resumen» ${falta(k)}` });
    } else if (o.coleccion) {
      if (!o.agrupar_por) ctx.addIssue({ code: "custom", path: ["agrupar_por"], message: falta("agrupar_por") });
      if (!o.operacion) ctx.addIssue({ code: "custom", path: ["operacion"], message: falta("operacion") });
      else if (o.operacion === "suma" && !o.campo_valor) ctx.addIssue({ code: "custom", path: ["campo_valor"], message: "la operación «suma» necesita «campo_valor»: el campo numérico o de dinero que se suma" });
      if (o.campo_etiqueta !== undefined) ctx.addIssue({ code: "custom", path: ["campo_etiqueta"], message: "«campo_etiqueta» solo va con «resumen»" });
    }
  });

export const OPCIONES = {
  cifra,
  tira: z.strictObject({
    titulo: comunes.titulo,
    cifras: z.array(cifra).min(2).max(4).describe("De 2 a 4 cifras; cada una con su colección y su propio título."),
  }),
  lista: z
    .strictObject({
      ...deUnaFuente,
      campos: z.array(campo("que se muestra")).min(1).max(4).describe("Las columnas, de 1 a 4. Con «resumen», las de su tabla."),
      orden: z.strictObject({ campo: campo("por el que se ordena"), sentido: z.enum(["asc", "desc"]) }).optional().describe("Sin orden, los más nuevos primero. No va con «resumen»."),
      limite: z.number().int().min(1).max(50).default(10).describe("Cuántos registros se muestran."),
      vence: campo("de fecha que es una fecha límite").optional().describe("Una de «campos»: si ya pasó y la fila no está hecha, se marca en rojo."),
      persona: campo("con quién tiene cada fila").optional().describe("Una de «campos»: se muestra como una inicial con color."),
      estilo: z.enum(["filas", "urgencia", "turnos", "nota"]).optional().describe("«nota»: una hoja amarilla con lo último que se dejó anotado; «urgencia»: cada fila con su barra de prisa según «vence» y un botón Hecho; «turnos»: quién tiene qué cada día de la semana (pide «vence» y «persona»)."),
    })
    .superRefine(unaSolaFuente)
    .superRefine((o, ctx) => {
      if (o.resumen && (o.orden || o.filtro)) ctx.addIssue({ code: "custom", path: ["orden"], message: "«orden» y «filtro» no van con «resumen»: la tabla ya viene ordenada" });
      for (const k of ["vence", "persona"] as const) if (o[k] !== undefined && !o.campos.includes(o[k]!)) ctx.addIssue({ code: "custom", path: [k], message: `«${k}» debe ser uno de «campos»` });
      if (o.estilo === "turnos" && !(o.vence && o.persona)) ctx.addIssue({ code: "custom", path: ["estilo"], message: "«turnos» necesita «vence» (la fecha de cada fila) y «persona»" });
      if (o.estilo === "urgencia" && !o.vence) ctx.addIssue({ code: "custom", path: ["estilo"], message: "«urgencia» necesita «vence»: el campo de fecha" });
    }),
  fichas: z.strictObject({
    ...comunes,
    campo_titulo: campo("que da el título de cada ficha"),
    campos: z.array(campo("que se muestra")).max(4).default([]).describe("Datos bajo el título, de 0 a 4."),
    limite: z.number().int().min(1).max(50).default(10).describe("Cuántas fichas se muestran."),
  }),
  galeria: z.strictObject({
    ...comunes,
    campo_imagen: campo("de tipo «imagen» con la foto de cada tarjeta"),
    campo_titulo: campo("que da el título de cada tarjeta"),
    campos: z.array(campo("que se muestra")).max(2).default([]).describe("Datos bajo el título, de 0 a 2 (por ejemplo el precio y el estado)."),
    campo_enlace: campo("de tipo «enlace» al que lleva la tarjeta").optional().describe("Si lo hay, el título de la tarjeta es un enlace que se abre en otra pestaña."),
    campo_alt: campo("de texto con la descripción de la foto, para quien no la ve").optional().describe("Sin él, el texto alternativo de la foto es el título."),
    limite: z.number().int().min(1).max(48).default(12).describe("Cuántas tarjetas se muestran."),
  }),
  linea,
  barras,
  progreso,
  calendario: z
    .strictObject({
      ...deUnaFuente,
      campo_fecha: campo("de fecha donde cae cada registro (con «resumen», la columna de la tabla)"),
      campo_hasta: campo("de fecha donde termina un evento de varios días: se dibuja como una barra continua").optional(),
      campo_titulo: campo("que se escribe en cada día"),
      color_por: campo("de texto (o de opción) cuyo valor da el color de cada evento; la leyenda lo explica y cada color lleva también una marca de forma").optional(),
      categorias: z.array(z.string().trim().min(1).max(40)).min(1).max(6).optional().describe("Con «color_por»: los valores que reciben color, en orden (el primero es el color 1). Fijan los colores aunque el mes que se mira no traiga todos; lo que no está en la lista va en gris, como «Otros». Sin ella, el orden es el de las opciones del campo o el alfabético."),
      semana_inicia: z.enum(["lunes", "domingo"]).default("lunes").describe("El primer día de la semana en el mes y la semana. Por omisión, lunes."),
      dias_de_descanso: z.array(z.enum(["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"])).max(7).optional().describe("Los días de la semana que se pintan atenuados, como no laborables. Por omisión, sábado y domingo."),
      vista: z.enum(["mes", "semana", "agenda"]).describe("La vista inicial: quien mira puede cambiarla y navegar a otros meses o semanas."),
    })
    .superRefine(unaSolaFuente)
    .superRefine((o, ctx) => {
      if (o.resumen && o.filtro) ctx.addIssue({ code: "custom", path: ["filtro"], message: "«filtro» no va con «resumen»: la tabla ya viene calculada" });
      if (o.categorias && !o.color_por) ctx.addIssue({ code: "custom", path: ["categorias"], message: "«categorias» necesita «color_por»: el campo cuyos valores reciben color" });
    }),
  composicion,
  comparacion,
  mapa,
} satisfies Record<BlockType, z.ZodType>;

const EJEMPLOS: Record<BlockType, { descripcion: string; ejemplo: unknown }> = (() => {
  const c = "00000000-0000-7000-8000-000000000001";
  const gasto = { coleccion: c, operacion: "suma", campo: "monto" };
  return {
    cifra: { descripcion: "Un solo número grande: una suma, una cuenta, un promedio o el último valor.", ejemplo: { titulo: "Gastado este mes", ...gasto, filtro: [{ campo: "fecha", op: "desde", valor: "2026-12-01" }], tendencia: { campo_fecha: "fecha", agrupar: "mes" } } },
    tira: { descripcion: "De 2 a 4 cifras en una sola franja.", ejemplo: { cifras: [{ titulo: "Gastado", ...gasto }, { titulo: "Movimientos", coleccion: c, operacion: "cuenta" }] } },
    lista: { descripcion: "Los registros de una colección, uno por renglón, con hasta 4 columnas.", ejemplo: { titulo: "Súper", coleccion: c, campos: ["cosa", "comprado"], limite: 20 } },
    fichas: { descripcion: "Los registros como tarjetas con un título y hasta 4 datos.", ejemplo: { coleccion: c, campo_titulo: "cosa", campos: ["comprado"], limite: 6 } },
    linea: { descripcion: "Un valor a lo largo del tiempo, como área, línea o barras.", ejemplo: { titulo: "Peso", coleccion: c, campo_fecha: "fecha", campo_valor: "kilos", operacion: "ultimo", agrupar: "semana", forma: "area" } },
    barras: { descripcion: "Una barra (o fila) por cada valor de un campo, o por cada periodo; admite valores negativos.", ejemplo: { titulo: "Por categoría", coleccion: c, agrupar_por: { campo: "categoria" }, operacion: "suma", campo_valor: "monto" } },
    progreso: { descripcion: "El avance hacia una meta, como barra, anillo o medidor; con una tabla de resumen, una fila por meta.", ejemplo: { titulo: "Ahorro", coleccion: c, operacion: "suma", campo: "monto", meta: 50000, forma: "anillo" } },
    calendario: { descripcion: "Los registros puestos en un calendario por su fecha: mes, semana o agenda, con navegación a otros periodos. Con «campo_hasta» un evento de varios días es una barra continua; con «color_por» cada tipo de evento tiene su color, su marca de forma y su leyenda.", ejemplo: { coleccion: c, campo_fecha: "fecha", campo_titulo: "cosa", color_por: "categoria", categorias: ["casa", "comida"], vista: "mes" } },
    composicion: { descripcion: "De qué se compone un total: dona, filas con su porcentaje o una barra apilada.", ejemplo: { titulo: "Gasto por categoría", coleccion: c, agrupar_por: { campo: "categoria" }, operacion: "suma", campo_valor: "monto", forma: "dona" } },
    comparacion: { descripcion: "Este mes (o esta semana) contra el anterior, día a día, con la diferencia a la fecha.", ejemplo: { titulo: "Gastado este mes", coleccion: c, campo_fecha: "fecha", campo_valor: "monto", periodo: "mes" } },
    galeria: { descripcion: "Los registros como tarjetas con su foto (campo de tipo «imagen»), su título, hasta 2 datos y un enlace: lo que se quiere comprar, lo que se colecciona. Las fotos las baja Nodo una vez y las sirve desde su propio servidor; mientras llega, la tarjeta dice por qué falta.", ejemplo: { titulo: "Por comprar", coleccion: c, campo_imagen: "foto", campo_titulo: "cosa", campos: ["precio", "estado"], campo_enlace: "enlace", limite: 12 } },
    mapa: { descripcion: "Un cuadro por día de las últimas semanas, más oscuro cuanto más hubo: constancia de hábitos o gasto diario.", ejemplo: { titulo: "Días con gasto", coleccion: c, campo_fecha: "fecha", campo_valor: "monto", semanas: 12 } },
  };
})();

export interface DashboardDef {
  bloques: { id: string; tipo: BlockType; ancho: number; opciones: Record<string, any>; plegado?: boolean | undefined }[];
  orden_movil?: string[] | undefined;
}

export const dashboardShape = z.strictObject({
  bloques: z
    .array(
      z.strictObject({
        id: z.string().regex(/^[a-z0-9-]{1,40}$/, "debe ser un slug de hasta 40 caracteres: minúsculas, números y guiones"),
        tipo: z.string(),
        ancho: z.number().int().min(3).max(12).default(6).describe("Columnas de 12."),
        opciones: z.record(z.string(), z.unknown()),
        plegado: z.boolean().optional().describe("En el teléfono queda detrás de «Más» hasta que se abre; en pantalla grande se ve siempre."),
      }),
    )
    .max(40),
  orden_movil: z.array(z.string()).optional(),
});

/** Valida un tablero y lo devuelve normalizado (con los valores por defecto puestos). Lanza `invalido` con todos los problemas. */
export function validateDashboard(def: unknown): DashboardDef {
  const { problemas, tablero } = revisarTablero(def);
  if (problemas.length || !tablero) throw invalidoCon(problemas);
  return tablero;
}

/** Lo que describe el catálogo: para agentes, para la paleta y para el editor. */
export function catalog() {
  return BLOCK_TYPES.map((tipo) => ({
    tipo,
    descripcion: EJEMPLOS[tipo].descripcion,
    opciones: z.toJSONSchema(OPCIONES[tipo], { io: "input" }) as Record<string, unknown>,
    ejemplo: EJEMPLOS[tipo].ejemplo,
  }));
}

type Opciones = Record<string, any>;
const subBloques = (bloque: { tipo: string; opciones: Opciones }): Opciones[] => (bloque.tipo === "tira" ? bloque.opciones.cifras ?? [] : [bloque.opciones]);

/** Los resúmenes que lee un bloque (una tira lee los de sus cifras). */
export const resumenesOf = (bloque: { tipo: string; opciones: Opciones }): { clave: string; area?: string }[] =>
  subBloques(bloque).flatMap((o) => [...(o.resumen ? [o.resumen] : []), ...(o.tendencia?.resumen ? [o.tendencia.resumen] : []), ...(o.referencia?.resumen ? [o.referencia.resumen] : [])] as { clave: string; area?: string }[]);

type Lookup = Schema | ((coleccion: string) => Schema | undefined);

/** Los ids de las colecciones que lee un bloque (una tira lee las de sus cifras). */
export function collectionsOf(bloque: { tipo: string; opciones: Record<string, any> }): string[] {
  const o = bloque.opciones;
  const ids = bloque.tipo === "tira" ? (o.cifras ?? []).map((c: { coleccion?: string }) => c.coleccion) : [o.coleccion];
  return [...new Set<string>(ids.filter((x: unknown): x is string => typeof x === "string"))];
}

/**
 * Comprueba que los campos que nombra un bloque existen y son del tipo que su operación necesita.
 * Recibe el esquema de la colección, o una función que lo da por id (para la tira). Lanza `invalido` con todos los problemas.
 */
export function checkBlockAgainstSchemas(bloque: { id: string; tipo: string; opciones: Record<string, any> }, esquemas: Lookup): void {
  const problemas = problemasDeBloque(bloque, esquemas);
  if (problemas.length) throw invalidoCon(problemas);
}

export * from "./calendario.ts";
export * from "./validar.ts";
export * from "./data.ts";
export * from "./frase.ts";
export * from "./widget.ts";
export * from "./publico.ts";
export * from "./qr.ts";
export * from "./cargador.ts";
export * from "./limites.ts";
