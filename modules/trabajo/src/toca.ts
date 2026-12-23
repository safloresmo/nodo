import { type Ausencia, type TipoDePeriodo, aguinaldoYVacaciones, aniosCumplidos, aniversarioDe, diasEntre, periodoDe, sumarDias, sumarMeses, vacaciones } from "./calculos.ts";

// «Lo que te toca»: las utilidades (PTU) y lo que toca al irse de un empleo (finiquito por renuncia, liquidación por despido y la
// comparación con una oferta). Puro: centavos enteros, sin base ni reloj; la fecha de «hoy» y las cifras que cambian por año
// (salario mínimo, UMA) llegan como argumentos. Cada renglón lleva el artículo de la Ley Federal del Trabajo (LFT) que lo manda.
// Es un estimado antes de impuestos: el impuesto no se calcula, se dice que falta.

const r = (x: number): number => Math.round(x + 1e-7);
const DIAS_DEL_PERIODO: Record<TipoDePeriodo, number> = { Semanal: 7, Catorcenal: 14, Quincenal: 15, Mensual: 30 };

// ---------- utilidades (PTU) ----------

export interface EntradaPtu {
  ejercicio: number;
  moneda: string;
  /** Lo que se reparte entre todos: el 10 % de la utilidad de la empresa, según su proyecto de reparto. */
  a_repartir: number | null;
  dias_todos: number | null;
  sueldos_todos: number | null;
  mis_dias: number | null;
  /** El sueldo del año sin aguinaldo ni extras. */
  mi_sueldo: number | null;
  /** El sueldo diario de hoy, para los tres meses; sin él se usa el promedio del año. */
  sueldo_diario: number | null;
  confianza: boolean;
  /** El salario diario del sindicalizado de más alto salario (o del de planta, si no hay sindicato). */
  sindicalizado_max_diario: number | null;
  promedio_3_anios: number | null;
  patron: "empresa" | "persona";
  /** La UMA diaria del año en que se paga, si ya está aprobada. */
  uma: number | null;
}

export type EstadoPtu = "falta_empresa" | "faltan_tus_datos" | "falta_tope_confianza" | "otra_moneda" | "ok";

export interface ResultadoPtu {
  ejercicio: number;
  estado: EstadoPtu;
  faltan: string[];
  fecha_limite: string;
  fecha_limite_empresa: string;
  fecha_limite_persona: string;
  por_dias: number | null;
  por_sueldo: number | null;
  /** Lo que vale cada día trabajado (la mitad entre los días de todos). */
  valor_del_dia: number | null;
  /** Centavos de utilidad por cada centavo de sueldo. */
  por_cada_peso: number | null;
  sueldo_que_cuenta: number | null;
  total_sin_tope: number | null;
  total: number | null;
  topado: boolean;
  tres_meses: number | null;
  promedio_3_anios: number | null;
  maximo: number | null;
  maximo_origen: "tres_meses" | "promedio" | null;
  /** Lo que no paga impuesto: 15 UMA; solo con la UMA aprobada. */
  exento: number | null;
  avisos: string[];
  no_toca: { texto: string; articulo: string }[];
}

export const NO_TOCA_PTU = [
  { texto: "Si la empresa no tuvo utilidad, no hay reparto.", articulo: "LFT 117 y 123" },
  { texto: "Directores, administradores y gerentes generales no participan.", articulo: "LFT 127, fracción I" },
  { texto: "Los eventuales participan solo si trabajaron 60 días o más en el año.", articulo: "LFT 127, fracción IV" },
  { texto: "Una empresa nueva no reparte en su primer año de trabajo.", articulo: "LFT 126, fracción I" },
] as const;

export const fechaLimitePtu = (ejercicio: number, patron: "empresa" | "persona"): string => sumarDias(`${ejercicio + 1}-${patron === "empresa" ? "03-31" : "04-30"}`, 60);

/** La mitad por días y la mitad por sueldo (LFT 123 y 124), con el máximo de 3 meses o el promedio de 3 años, el que más convenga (127-VIII). */
export function utilidades(e: EntradaPtu): ResultadoPtu {
  const limites = { empresa: fechaLimitePtu(e.ejercicio, "empresa"), persona: fechaLimitePtu(e.ejercicio, "persona") };
  const base = { ejercicio: e.ejercicio, fecha_limite: limites[e.patron], fecha_limite_empresa: limites.empresa, fecha_limite_persona: limites.persona, no_toca: [...NO_TOCA_PTU] };
  // lo más que puede tocar se sabe con solo el sueldo, aunque la empresa no haya dado sus datos
  const tres = e.sueldo_diario !== null && e.sueldo_diario > 0 ? r(e.sueldo_diario * 90) : null;
  const prom = e.promedio_3_anios !== null && e.promedio_3_anios > 0 ? e.promedio_3_anios : null;
  const tope = tres === null && prom === null ? null : Math.max(tres ?? 0, prom ?? 0);
  const vacio = { por_dias: null, por_sueldo: null, valor_del_dia: null, por_cada_peso: null, sueldo_que_cuenta: null, total_sin_tope: null, total: null, topado: false, tres_meses: tres, promedio_3_anios: prom, maximo: tope, maximo_origen: tope === null ? null : prom !== null && prom > (tres ?? 0) ? ("promedio" as const) : ("tres_meses" as const), exento: null, avisos: [] as string[] };
  const faltanEmpresa = [e.a_repartir === null || e.a_repartir <= 0 ? "a_repartir" : "", !e.dias_todos || e.dias_todos <= 0 ? "dias_todos" : "", !e.sueldos_todos || e.sueldos_todos <= 0 ? "sueldos_todos" : ""].filter(Boolean);
  if (faltanEmpresa.length) return { ...base, ...vacio, estado: "falta_empresa", faltan: faltanEmpresa };
  const faltanTuyos = [e.mis_dias === null || e.mis_dias <= 0 ? "mis_dias" : "", e.mi_sueldo === null || e.mi_sueldo <= 0 ? "mi_sueldo" : ""].filter(Boolean);
  if (faltanTuyos.length) return { ...base, ...vacio, estado: "faltan_tus_datos", faltan: faltanTuyos };
  // la utilidad por pagar no tiene tipo de cambio: en otra moneda solo se sabe lo que dice la empresa
  if (e.moneda !== "MXN") return { ...base, ...vacio, estado: "otra_moneda", faltan: [] };
  const aRepartir = e.a_repartir!;
  const dias = e.mis_dias!;
  let sueldo = e.mi_sueldo!;
  const avisos: string[] = [];
  if (e.confianza) {
    // LFT 127-II: el sueldo de confianza que pasa del más alto sindicalizado cuenta como ese sueldo más 20 %
    if (e.sindicalizado_max_diario === null || e.sindicalizado_max_diario <= 0) return { ...base, ...vacio, estado: "falta_tope_confianza", faltan: ["sindicalizado_max_diario"] };
    const tope = r(e.sindicalizado_max_diario * 1.2 * dias);
    if (sueldo > tope) {
      sueldo = tope;
      avisos.push("Tu sueldo pasa del tope de confianza: cuenta hasta el sueldo más alto de un trabajador de base más 20 %.");
    }
  }
  const porDias = r((aRepartir * dias) / (2 * e.dias_todos!));
  const porSueldo = r((aRepartir * sueldo) / (2 * e.sueldos_todos!));
  const sinTope = porDias + porSueldo;
  const diario = e.sueldo_diario !== null && e.sueldo_diario > 0 ? e.sueldo_diario : (e.mi_sueldo! / dias);
  const tresMeses = r(diario * 90);
  const promedio = e.promedio_3_anios !== null && e.promedio_3_anios > 0 ? e.promedio_3_anios : null;
  const maximo = Math.max(tresMeses, promedio ?? 0);
  const total = Math.min(sinTope, maximo);
  if (dias < 60) avisos.push("Si eres eventual y trabajaste menos de 60 días en el año, no te toca (LFT 127, fracción IV).");
  return {
    ...base,
    estado: "ok",
    faltan: [],
    por_dias: porDias,
    por_sueldo: porSueldo,
    valor_del_dia: r(aRepartir / 2 / e.dias_todos!),
    por_cada_peso: aRepartir / 2 / e.sueldos_todos!,
    sueldo_que_cuenta: sueldo,
    total_sin_tope: sinTope,
    total,
    topado: sinTope > maximo,
    tres_meses: tresMeses,
    promedio_3_anios: promedio,
    maximo,
    maximo_origen: promedio !== null && promedio > tresMeses ? "promedio" : "tres_meses",
    exento: e.uma !== null && e.uma > 0 ? Math.min(total, 15 * e.uma) : null,
    avisos,
  };
}

// ---------- si te vas: finiquito y liquidación ----------

export type ClaveDeRenglon = "ultimo_periodo" | "vacaciones" | "prima_vacacional" | "aguinaldo" | "tres_meses" | "prima_antiguedad" | "veinte_dias" | "sueldos_caidos";
export type EstadoDeRenglon = "ok" | "no_toca" | "falta_dato" | "depende";
export type GrupoDeRenglon = "siempre" | "despido" | "aparte";

export interface Renglon {
  clave: ClaveDeRenglon;
  grupo: GrupoDeRenglon;
  /** Centavos; null cuando falta un dato o depende de un juicio. */
  monto: number | null;
  estado: EstadoDeRenglon;
  articulo: string;
  /** Por qué falta el dato o no toca. */
  razon: "salario_minimo" | "otra_moneda" | "menos_de_15_anios" | "es_por_despido" | "pagado" | "juicio" | "por_caso" | null;
  /** Los números de la cuenta, para contarla en pantalla. */
  base: { dias?: number; trabajados?: number; por_dia?: number; anios?: number; porcentaje?: number; desde?: string; hasta?: string; pagado?: number; pagado_el?: string | null; devengados?: number; proporcionales?: number; criterio?: boolean };
}

export interface EntradaSalida {
  motivo: "renuncia" | "despido";
  moneda: string;
  ingreso: string | null;
  ultimo_dia: string;
  periodo: TipoDePeriodo | null;
  ancla: string | null;
  sueldo_periodo: number | null;
  aguinaldo_dias: number | null;
  prima_vacacional: number | null;
  vacaciones_dias: number | null;
  ausencias: Ausencia[];
  aguinaldo_pagado: { monto: number; fecha: string | null } | null;
  /** Los valores diarios del año de la salida, ya aprobados; null si no hay. */
  salario_minimo: number | null;
  uma: number | null;
  hoy: string;
}

export interface ResultadoSalida {
  motivo: "renuncia" | "despido";
  periodo: TipoDePeriodo;
  estado: "ok" | "falta_ingreso" | "falta_sueldo" | "fechas_mal";
  anios: number;
  anios_con_fraccion: number;
  sueldo_diario: number | null;
  salario_integrado: number | null;
  renglones: Renglon[];
  total_siempre: number | null;
  total_despido: number | null;
  total: number | null;
  /** Lo que el total no trae, dicho en palabras. */
  no_incluye: string[];
  exento: { limite: number; monto: number; anios: number } | null;
  reclamar: { plazo: "2 meses" | "1 año"; articulo: string; hasta: string };
  avisos: string[];
}

export const ARTICULOS = { ultimo_periodo: "88", vacaciones: "76 y 79", prima_vacacional: "80", aguinaldo: "87", tres_meses: "48, 84 y 89", prima_antiguedad: "162 y 486", veinte_dias: "49 a 52", sueldos_caidos: "48" } as const;

const sinCalculo = (e: EntradaSalida, estado: ResultadoSalida["estado"], anios = 0): ResultadoSalida => ({
  motivo: e.motivo, periodo: e.periodo ?? "Semanal", estado, anios, anios_con_fraccion: anios, sueldo_diario: null, salario_integrado: null, renglones: [], total_siempre: null, total_despido: null, total: null,
  no_incluye: [], exento: null, reclamar: plazo(e), avisos: [],
});
const plazo = (e: EntradaSalida): ResultadoSalida["reclamar"] => (e.motivo === "despido" ? { plazo: "2 meses", articulo: "518", hasta: sumarMeses(e.ultimo_dia, 2) } : { plazo: "1 año", articulo: "516", hasta: sumarMeses(e.ultimo_dia, 12) });

/**
 * Lo que toca al irse. El último día cuenta como trabajado: quien entró el 1 de enero de 2022 y se va el 31 de diciembre de 2026
 * cumple 5 años. Las vacaciones proporcionales después del primer año son un criterio, no una regla segura de la ley (solo el
 * artículo 79 las dice, para menos de un año).
 */
export function liquidacion(e: EntradaSalida): ResultadoSalida {
  if (!e.ingreso) return sinCalculo(e, "falta_ingreso");
  if (e.ultimo_dia < e.ingreso) return sinCalculo(e, "fechas_mal");
  if (!e.sueldo_periodo || e.sueldo_periodo <= 0) return sinCalculo(e, "falta_sueldo");
  const periodo = e.periodo ?? "Semanal";
  const dp = DIAS_DEL_PERIODO[periodo];
  const diario = e.sueldo_periodo / dp;
  const fin = sumarDias(e.ultimo_dia, 1);
  const anios = aniosCumplidos(e.ingreso, fin);
  const aniv = anios >= 1 ? aniversarioDe(e.ingreso, anios) : e.ingreso;
  const resto = diasEntre(aniv, fin);
  const conFraccion = anios + Math.min(resto / 365, 1);
  const avisos: string[] = [];
  const vac = vacaciones({ ingreso: e.ingreso, vacaciones_dias: e.vacaciones_dias }, e.ausencias, fin)!;

  // la última quincena (o semana, o mes): desde que abrió el periodo hasta el último día, sin pasar del periodo entero
  const p = periodoDe(e.ultimo_dia, periodo, e.ancla);
  // quien entró a mitad del periodo cuenta desde su ingreso; el periodo trabajado entero vale completo aunque tenga menos días (febrero)
  const desdeUltimo = e.ingreso > p.desde ? e.ingreso : p.desde;
  const diasPeriodo = desdeUltimo === p.desde && e.ultimo_dia === p.hasta ? dp : Math.min(diasEntre(desdeUltimo, e.ultimo_dia) + 1, dp);
  const ultimo: Renglon = { clave: "ultimo_periodo", grupo: "siempre", monto: r((e.sueldo_periodo * diasPeriodo) / dp), estado: "ok", articulo: ARTICULOS.ultimo_periodo, razon: null, base: { dias: diasPeriodo, por_dia: r(diario), desde: desdeUltimo, hasta: e.ultimo_dia } };
  avisos.push(`Se cuenta como no pagado desde el ${desdeUltimo}: si ya te pagaron una parte, réstala.`);

  // vacaciones: las que ganaste y no tomaste, más la parte del año en curso (criterio)
  const devengados = anios >= 1 ? vac.restantes : 0;
  const proporcionales = (resto / 365) * vac.proximo_derecho;
  const diasVac = devengados + proporcionales;
  const pct = e.prima_vacacional ?? 25;
  const vacs: Renglon = { clave: "vacaciones", grupo: "siempre", monto: r(diasVac * diario), estado: "ok", articulo: ARTICULOS.vacaciones, razon: null, base: { dias: Math.round(diasVac * 100) / 100, por_dia: r(diario), anios, devengados, proporcionales: Math.round(proporcionales * 100) / 100, criterio: anios >= 1 && proporcionales > 0 } };
  const primaVac: Renglon = { clave: "prima_vacacional", grupo: "siempre", monto: r((diasVac * diario * pct) / 100), estado: "ok", articulo: ARTICULOS.prima_vacacional, razon: null, base: { porcentaje: pct } };

  // aguinaldo proporcional menos lo que ya se pagó, con la cuenta que ya existe
  const ag = aguinaldoYVacaciones({ ingreso: e.ingreso, hasta: e.ultimo_dia, periodo, sueldo_periodo: e.sueldo_periodo, aguinaldo_dias: e.aguinaldo_dias, prima_vacacional: e.prima_vacacional }, vac, e.ultimo_dia, e.aguinaldo_pagado?.monto ?? null).aguinaldo!;
  const debido = ag.monto_al_cierre ?? 0;
  const pagado = e.aguinaldo_pagado?.monto ?? 0;
  const aguinaldo: Renglon = { clave: "aguinaldo", grupo: "siempre", monto: Math.max(0, debido - pagado), estado: "ok", articulo: ARTICULOS.aguinaldo, razon: pagado >= debido && pagado > 0 ? "pagado" : null, base: { dias: ag.dias_al_anio, trabajados: ag.dias_trabajados, por_dia: r(diario), pagado, pagado_el: e.aguinaldo_pagado?.fecha ?? null, desde: `${e.ultimo_dia.slice(0, 4)}-01-01`, hasta: e.ultimo_dia } };

  // el salario integrado: el diario más su parte de aguinaldo y de prima vacacional (84 y 89)
  const diasVacIntegrado = anios >= 1 ? vac.derecho : vac.proximo_derecho;
  const integrado = (diario * (365 + (e.aguinaldo_dias ?? 15) + (diasVacIntegrado * pct) / 100)) / 365;

  const renglones: Renglon[] = [ultimo, vacs, primaVac, aguinaldo];
  const despido = e.motivo === "despido";
  const mxn = e.moneda === "MXN";

  renglones.push(
    despido
      ? { clave: "tres_meses", grupo: "despido", monto: r(90 * integrado), estado: "ok", articulo: ARTICULOS.tres_meses, razon: null, base: { dias: 90, por_dia: r(integrado) } }
      : { clave: "tres_meses", grupo: "despido", monto: 0, estado: "no_toca", articulo: "48", razon: "es_por_despido", base: {} },
  );

  // prima de antigüedad: 12 días por año, con el salario topado a 2 mínimos; al renunciar, solo desde 15 años
  const sinDerecho = !despido && anios < 15;
  const prima: Renglon = { clave: "prima_antiguedad", grupo: "despido", monto: null, estado: "falta_dato", articulo: ARTICULOS.prima_antiguedad, razon: null, base: { dias: 12, anios: Math.round(conFraccion * 100) / 100 } };
  if (sinDerecho) {
    prima.monto = 0;
    prima.estado = "no_toca";
    prima.razon = "menos_de_15_anios";
    prima.base.anios = anios;
  } else if (!mxn) prima.razon = "otra_moneda";
  else if (e.salario_minimo === null || e.salario_minimo <= 0) prima.razon = "salario_minimo";
  else {
    const dia = Math.min(diario, 2 * e.salario_minimo);
    prima.monto = r(12 * conFraccion * dia);
    prima.estado = "ok";
    prima.base.por_dia = r(dia);
  }
  renglones.push(prima);

  if (despido) {
    renglones.push({ clave: "veinte_dias", grupo: "aparte", monto: r(20 * conFraccion * integrado), estado: "depende", articulo: ARTICULOS.veinte_dias, razon: "por_caso", base: { dias: 20, anios: Math.round(conFraccion * 100) / 100, por_dia: r(integrado) } });
    renglones.push({ clave: "sueldos_caidos", grupo: "aparte", monto: null, estado: "depende", articulo: ARTICULOS.sueldos_caidos, razon: "juicio", base: {} });
  }

  const suma = (g: GrupoDeRenglon) => renglones.filter((x) => x.grupo === g && x.monto !== null).reduce((a, x) => a + x.monto!, 0);
  const totalSiempre = suma("siempre");
  const totalDespido = suma("despido");
  const no_incluye: string[] = [];
  if (prima.estado === "falta_dato") no_incluye.push("prima_antiguedad");

  let exento: ResultadoSalida["exento"] = null;
  if (despido && mxn && e.uma !== null && e.uma > 0) {
    // LFT/ISR 93-XIII: 90 UMA por año de servicio; una fracción de más de seis meses cuenta como año
    const aniosExento = anios + (resto / 365 > 0.5 ? 1 : 0);
    const limite = 90 * e.uma * aniosExento;
    exento = { limite, monto: Math.min(limite, totalDespido), anios: aniosExento };
  }
  return {
    motivo: e.motivo,
    periodo,
    estado: "ok",
    anios,
    anios_con_fraccion: conFraccion,
    sueldo_diario: r(diario),
    salario_integrado: r(integrado),
    renglones,
    total_siempre: totalSiempre,
    total_despido: despido ? totalDespido : null,
    total: totalSiempre + (despido ? totalDespido : 0),
    no_incluye,
    exento,
    reclamar: plazo(e),
    avisos,
  };
}

// ---------- comparar con lo que ofrecen ----------

export interface Oferta {
  finiquito: number | null;
  tres_meses: number | null;
  prima_antiguedad: number | null;
}
export interface RenglonComparado {
  clave: "finiquito" | "tres_meses" | "prima_antiguedad";
  ofrecen: number;
  /** Lo que el papel no trae. */
  no_viene: boolean;
  estimado: number | null;
  /** Lo que falta; 0 si ofrecen lo mismo o más. */
  falta: number | null;
  sobra: number;
  /** En los tres meses: ofrecen lo que saldría con el sueldo sin prestaciones. */
  sin_prestaciones: boolean;
  articulo: string;
}
export interface Comparacion {
  renglones: RenglonComparado[];
  ofrecen: number;
  estimado: number;
  falta: number;
  resultado: "menos" | "igual_o_mejor";
  mensaje: string | null;
  incompleta: boolean;
}

export function compararOferta(s: ResultadoSalida, o: Oferta): Comparacion {
  const por = (c: ClaveDeRenglon) => s.renglones.find((x) => x.clave === c);
  const filas: { clave: RenglonComparado["clave"]; est: number | null; ofrecen: number | null; articulo: string }[] = [{ clave: "finiquito", est: s.total_siempre, ofrecen: o.finiquito, articulo: "76 a 89" }];
  if (s.motivo === "despido") filas.push({ clave: "tres_meses", est: por("tres_meses")!.monto, ofrecen: o.tres_meses, articulo: ARTICULOS.tres_meses });
  const prima = por("prima_antiguedad");
  if (prima && prima.estado !== "no_toca") filas.push({ clave: "prima_antiguedad", est: prima.monto, ofrecen: o.prima_antiguedad, articulo: "162" });
  const diario = s.salario_integrado ?? 0;
  const renglones: RenglonComparado[] = filas.map((f) => {
    const ofrecen = f.ofrecen ?? 0;
    const estimado = f.est;
    // «usaron tu sueldo diario sin prestaciones»: lo ofrecido entre 90 cae en el sueldo diario, no en el integrado
    const sinPrestaciones = f.clave === "tres_meses" && ofrecen > 0 && estimado !== null && ofrecen < estimado && Math.abs(ofrecen / 90 - (s.sueldo_diario ?? 0)) <= 100 && diario > (s.sueldo_diario ?? 0);
    return { clave: f.clave, ofrecen, no_viene: f.ofrecen === null || f.ofrecen === 0, estimado, falta: estimado === null ? null : Math.max(0, estimado - ofrecen), sobra: estimado === null ? 0 : Math.max(0, ofrecen - estimado), sin_prestaciones: sinPrestaciones, articulo: f.articulo };
  });
  const conCifra = renglones.filter((x) => x.estimado !== null);
  const falta = conCifra.reduce((a, x) => a + (x.falta ?? 0), 0);
  const sobra = conCifra.reduce((a, x) => a + x.sobra, 0);
  const faltantes = renglones.filter((x) => (x.falta ?? 0) > 0);
  const frase = (x: RenglonComparado): { falta: boolean; texto: string } => {
    if (x.clave === "finiquito") return { falta: x.no_viene, texto: x.no_viene ? "no viene el finiquito (artículos 76 a 89)" : "el finiquito sale más bajo de lo que marca la ley (artículos 76 a 89)" };
    if (x.clave === "prima_antiguedad") return x.no_viene ? { falta: true, texto: "no viene la prima de antigüedad (artículo 162)" } : { falta: false, texto: "la prima de antigüedad sale más baja (artículo 162)" };
    if (x.no_viene) return { falta: true, texto: "no vienen los tres meses de sueldo (artículo 48)" };
    return { falta: false, texto: x.sin_prestaciones ? "los tres meses van sin prestaciones (artículos 84 y 89)" : "los tres meses salen más bajos de lo que marca la ley (artículos 48, 84 y 89)" };
  };
  const frases = faltantes.map(frase).sort((a, b) => Number(b.falta) - Number(a.falta)).map((x) => x.texto);
  const lista = frases.length > 1 ? `${frases.slice(0, -1).join(", ")} y ${frases.at(-1)}` : (frases[0] ?? "");
  return {
    renglones,
    ofrecen: conCifra.reduce((a, x) => a + x.ofrecen, 0),
    estimado: conCifra.reduce((a, x) => a + x.estimado!, 0),
    falta,
    resultado: falta > 0 ? "menos" : "igual_o_mejor",
    mensaje: falta > 0 ? `Hola. En el cálculo ${lista}. ¿Lo pueden revisar? Gracias.` : null,
    incompleta: renglones.some((x) => x.estimado === null),
  };
}

// ---------- reglas con su fuente ----------

/** Lo que no cambia por año (la ley). Las cifras de cada año (salario mínimo y UMA) van como datos aprobados, no aquí. */
export const REGLAS = [
  { clave: "ptu_monto", titulo: "Cuánto se reparte", texto: "El 10 % de la utilidad de la empresa, según su declaración", valor: "10 %", fuente: "Comisión Nacional de PTU, Diario Oficial del 18 de septiembre de 2020" },
  { clave: "ptu_reparto", titulo: "Cómo se reparte", texto: "Mitad por días trabajados y mitad por sueldo", valor: "50 y 50", fuente: "Ley Federal del Trabajo, artículos 123 y 124" },
  { clave: "ptu_maximo", titulo: "Lo más que te puede tocar", texto: "3 meses de sueldo o tu promedio de 3 años, lo que te convenga más", valor: null, fuente: "Ley Federal del Trabajo, artículo 127, fracción VIII" },
  { clave: "ptu_confianza", titulo: "Personal de confianza", texto: "Cuenta hasta el sueldo del sindicalizado que más gana, más 20 %", valor: null, fuente: "Ley Federal del Trabajo, artículo 127, fracción II" },
  { clave: "ptu_pago", titulo: "Cuándo se paga", texto: "60 días después de que la empresa debe pagar su impuesto anual: 30 de mayo si es una empresa, 29 de junio si es una persona", valor: null, fuente: "Ley Federal del Trabajo, artículo 122" },
  { clave: "salario_indemnizacion", titulo: "Sueldo para la indemnización", texto: "El diario más su parte de aguinaldo y prima vacacional", valor: null, fuente: "Ley Federal del Trabajo, artículos 84 y 89" },
  { clave: "tres_meses", titulo: "Despido sin causa", texto: "Tres meses de salario con prestaciones", valor: "90 días", fuente: "Ley Federal del Trabajo, artículos 48, 84 y 89" },
  { clave: "prima_antiguedad", titulo: "Prima de antigüedad", texto: "12 días por año con un salario de hasta 2 mínimos; si renuncias, desde 15 años", valor: "12 días por año", fuente: "Ley Federal del Trabajo, artículos 162 y 486" },
  { clave: "veinte_dias", titulo: "20 días por año", texto: "Solo en ciertos casos; no entran al total", valor: "20 días por año", fuente: "Ley Federal del Trabajo, artículos 49 a 52" },
  { clave: "exento_despido", titulo: "Lo que no paga impuesto del despido", texto: "90 UMA por cada año de servicio", valor: "90 UMA", fuente: "Ley del ISR, artículo 93, fracción XIII" },
  { clave: "exento_ptu", titulo: "Lo que no paga impuesto de las utilidades", texto: "15 UMA", valor: "15 UMA", fuente: "Ley del ISR, artículo 93, fracción XIV" },
  { clave: "plazos", titulo: "Para reclamar", texto: "2 meses si te despiden, 1 año en lo demás; la conciliación es gratis y detiene el plazo", valor: null, fuente: "Ley Federal del Trabajo, artículos 516 y 518" },
] as const;
