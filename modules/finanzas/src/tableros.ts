// El tablero «Finanzas» que trae cada área: arriba lo esencial, después las gráficas y al fondo las listas.
// Lo calculado llega por «resumen»; las gráficas se pueden cambiar de forma desde el tablero. Inversiones, deudas,
// ingresos y proyecciones son tableros del área, a la vista junto al principal.

/** Los bloques del tablero de antes de las gráficas: un tablero igual a este nunca se editó y se puede reemplazar. */
export const BLOQUES_ANTERIORES = ["disponible", "mes", "saldos", "vence", "categorias", "movimientos", "por-confirmar", "metas"];

/** Los bloques del primer tablero con gráficas, en su orden: uno igual a este tampoco se editó y se puede reemplazar por el de ahora. */
export const BLOQUES_CON_GRAFICAS_ANTERIORES = ["disponible", "gasto-vs", "vence", "mes", "categorias", "saldo", "metas", "deudas", "inversiones", "proyeccion", "flujo", "gasto-mensual", "dias", "saldos", "movimientos", "por-confirmar"];

/** El bloque que distingue a cada tablero: si un tablero ya lo tiene, el área está al día. */
export const MARCAS: Record<string, string> = { Finanzas: "patrimonio", Inversiones: "crec-valor", Deudas: "deu-total", Ingresos: "ing-mes", Proyecciones: "pro-minimo" };

/** La definición de «Finanzas» antes del patrimonio: un tablero igual a esta (salvo los ids de colección de cada área) nunca se editó y se puede reemplazar. */
export const finanzasAnterior = (ids: Record<string, string>): unknown => {
  const movimientos = ids.movimientos!;
  const porConfirmar = ids.por_confirmar!;
  return {
      bloques: [
        { id: "disponible", tipo: "cifra", ancho: 4, opciones: { titulo: "Disponible", foco: true, resumen: { clave: "disponible" }, tendencia: { resumen: { clave: "saldo_serie" } }, frase: { texto: "{vence.total} {vence.total?pago vence|pagos vencen} en los próximos 30 días", sin: "Tu dinero disponible, hoy." } } },
        { id: "gasto-vs", tipo: "comparacion", ancho: 4, opciones: { titulo: "Gastado este mes", resumen: { clave: "gasto_dia" }, periodo: "mes" } },
        { id: "vence", tipo: "lista", ancho: 4, opciones: { titulo: "Lo que vence pronto", resumen: { clave: "vence_30" }, campos: ["concepto", "fecha", "monto"], limite: 5 } },
        { id: "metas", tipo: "progreso", ancho: 4, opciones: { titulo: "Metas", resumen: { clave: "metas" }, campo_etiqueta: "nombre", campo_valor: "guardado", campo_meta: "objetivo" } },
        { id: "categorias", tipo: "composicion", ancho: 4, opciones: { titulo: "Gasto por categoría", resumen: { clave: "categorias" }, campo_etiqueta: "nombre", campo_valor: "gasto_mes" } },
        { id: "saldos", tipo: "lista", ancho: 4, opciones: { titulo: "Cuentas", resumen: { clave: "saldos" }, campos: ["nombre", "saldo"], limite: 8 } },
        { id: "movimientos", tipo: "lista", ancho: 8, opciones: { titulo: "Últimos movimientos", coleccion: movimientos, campos: ["concepto", "fecha", "cuenta", "importe"], orden: { campo: "fecha", sentido: "desc" }, limite: 6 } },
        { id: "por-confirmar", tipo: "lista", ancho: 4, opciones: { titulo: "Por confirmar", coleccion: porConfirmar, campos: ["concepto", "monto"], limite: 5 } },
        { id: "resumen-mes", tipo: "tira", ancho: 12, plegado: true, opciones: { cifras: [{ titulo: "Ingreso del mes", resumen: { clave: "ingreso_mes" } }, { titulo: "Deuda", resumen: { clave: "deuda" } }, { titulo: "Patrimonio neto", resumen: { clave: "neto" } }] } },
        { id: "saldo", tipo: "linea", ancho: 7, plegado: true, opciones: { titulo: "Saldo, semana a semana", resumen: { clave: "saldo_serie" }, agrupar: "semana", forma: "area", desde_cero: false } },
        { id: "gasto-mensual", tipo: "linea", ancho: 5, plegado: true, opciones: { titulo: "Gasto por mes", resumen: { clave: "gasto_mensual" }, agrupar: "mes", forma: "barras" } },
        { id: "deudas", tipo: "composicion", ancho: 4, plegado: true, opciones: { titulo: "Lo que debes", resumen: { clave: "deudas" }, campo_etiqueta: "nombre", campo_valor: "deuda", forma: "filas" } },
        { id: "inversiones", tipo: "composicion", ancho: 4, plegado: true, opciones: { titulo: "Inversiones", resumen: { clave: "inversiones" }, campo_etiqueta: "nombre", campo_valor: "valor", forma: "filas" } },
        { id: "proyeccion", tipo: "linea", ancho: 4, plegado: true, opciones: { titulo: "Saldo previsto", resumen: { clave: "saldo_proyectado" }, agrupar: "mes", forma: "area", desde_cero: false } },
        { id: "dias", tipo: "mapa", ancho: 12, plegado: true, opciones: { titulo: "Días de gasto", resumen: { clave: "gasto_dia" }, semanas: 15 } },
      ],
      // en el teléfono: lo esencial en las dos primeras pantallas; lo demás, detrás de «Más gráficas»
      orden_movil: ["disponible", "vence", "gasto-vs", "metas", "categorias", "saldos", "movimientos", "por-confirmar", "resumen-mes", "saldo", "gasto-mensual", "deudas", "inversiones", "proyeccion", "dias"],
    };
};

/**
 * El tablero «Ingresos». `fuentes` es el resumen de «De dónde viene»: por categoría (el de ahora, estable aunque el mismo ingreso
 * se escriba de otro modo) o por concepto (el de antes, que sirve para reconocer un tablero sin editar).
 */
const tableroDeIngresos = (ids: Record<string, string>, fuentes: "ingreso_categorias" | "ingreso_fuentes", conTendencia = true, claro = true) => {
  const recurrentes = ids.ingresos_recurrentes;
  return {
    bloques: [
      { id: "ing-mes", tipo: "cifra", ancho: 4, opciones: { titulo: claro ? "Ingreso de este mes, hasta hoy" : "Ingreso del mes", foco: true, resumen: { clave: "ingreso_mes" }, ...(conTendencia ? { tendencia: { resumen: { clave: "ingreso_mensual" } } } : {}) } },
      { id: "ing-vs", tipo: "comparacion", ancho: 8, opciones: { titulo: "Ingreso este mes contra el anterior", resumen: { clave: "ingreso_dia" }, periodo: "mes" } },
      { id: "ing-meses", tipo: "linea", ancho: 5, opciones: { titulo: "Ingreso por mes", resumen: { clave: "ingreso_mensual" }, agrupar: "mes", forma: "barras" } },
      { id: "ing-fuentes", tipo: "composicion", ancho: 7, opciones: { titulo: "De dónde viene (90 días)", resumen: { clave: fuentes }, campo_etiqueta: "fuente", campo_valor: "monto" } },
      { id: "ing-esperado", tipo: "barras", ancho: recurrentes ? 6 : 12, opciones: { titulo: claro ? "Lo que se espera cobrar por mes (solo ingresos recurrentes)" : "Lo que se espera cobrar", resumen: { clave: "flujo" }, campo_etiqueta: "mes", campo_valor: "entradas" } },
      ...(recurrentes ? [{ id: "ing-lista", tipo: "lista", ancho: 6, opciones: { titulo: "Ingresos recurrentes", coleccion: recurrentes, campos: ["nombre", "monto", "siguiente_fecha"], limite: 8 } }] : []),
    ],
  };
};

/** La definición de «Ingresos» antes de agrupar por categoría: un tablero igual a esta (salvo los ids de colección) nunca se editó y se puede reemplazar. */
export const ingresosAnterior = (ids: Record<string, string>): unknown => tableroDeIngresos(ids, "ingreso_fuentes", false, false);

/** La definición de «Ingresos» antes de dar a su cifra principal la tendencia por mes (llenaba una hoja alta con un solo número). */
export const ingresosAnteriorAlReparto = (ids: Record<string, string>): unknown => tableroDeIngresos(ids, "ingreso_categorias", false, false);

/** El tablero «Finanzas» con patrimonio y antes de los rendimientos: uno igual a este (salvo los ids de colección) nunca se editó y se puede reemplazar. */
/** «Ingresos» de antes de decir el periodo de cada cifra («hasta hoy», «solo recurrentes»): uno igual a este nunca se editó y se puede reemplazar. */
export const ingresosSinPeriodo = (ids: Record<string, string>): unknown => tableroDeIngresos(ids, "ingreso_categorias", true, false);

export const finanzasSinRendimientos = (ids: Record<string, string>) => {
  const movimientos = ids.movimientos!;
  const porConfirmar = ids.por_confirmar!;
  return {
    bloques: [
      { id: "patrimonio", tipo: "cifra", ancho: 5, opciones: { titulo: "Patrimonio neto", foco: true, resumen: { clave: "patrimonio" }, tendencia: { resumen: { clave: "patrimonio_serie" } }, frase: { texto: "Tienes {desglose.primero} y debes {desglose.segundo}", sin: "Lo que tienes menos lo que debes." } } },
      { id: "desglose", tipo: "tira", ancho: 7, opciones: { cifras: [{ titulo: "Tienes", resumen: { clave: "patrimonio_tienes" } }, { titulo: "Debes", resumen: { clave: "patrimonio_debes" } }, { titulo: "Disponible", resumen: { clave: "patrimonio_disponible" } }] } },
      { id: "partes", tipo: "lista", ancho: 4, opciones: { titulo: "De qué se compone", resumen: { clave: "patrimonio_partes" }, campos: ["nombre", "monto"], limite: 6 } },
      { id: "vence", tipo: "lista", ancho: 4, opciones: { titulo: "Lo que vence pronto", resumen: { clave: "vence_30" }, campos: ["concepto", "fecha", "monto"], limite: 5 } },
      { id: "gasto-vs", tipo: "comparacion", ancho: 4, opciones: { titulo: "Gastado este mes", resumen: { clave: "gasto_dia" }, periodo: "mes" } },
      { id: "metas", tipo: "progreso", ancho: 4, opciones: { titulo: "Metas", resumen: { clave: "metas" }, campo_etiqueta: "nombre", campo_valor: "guardado", campo_meta: "objetivo" } },
      { id: "categorias", tipo: "composicion", ancho: 4, opciones: { titulo: "Gasto por categoría", resumen: { clave: "categorias" }, campo_etiqueta: "nombre", campo_valor: "gasto_mes" } },
      { id: "saldos", tipo: "lista", ancho: 4, opciones: { titulo: "Cuentas", resumen: { clave: "saldos" }, campos: ["nombre", "saldo"], limite: 8 } },
      { id: "movimientos", tipo: "lista", ancho: 8, opciones: { titulo: "Últimos movimientos", coleccion: movimientos, campos: ["concepto", "fecha", "cuenta", "importe"], orden: { campo: "fecha", sentido: "desc" }, limite: 6 } },
      { id: "por-confirmar", tipo: "lista", ancho: 4, opciones: { titulo: "Por confirmar", coleccion: porConfirmar, campos: ["concepto", "monto"], limite: 5 } },
      { id: "resumen-mes", tipo: "tira", ancho: 12, plegado: true, opciones: { cifras: [{ titulo: "Ingreso del mes", resumen: { clave: "ingreso_mes" } }, { titulo: "Gasto del mes", resumen: { clave: "gasto_mes" } }] } },
      { id: "saldo", tipo: "linea", ancho: 7, plegado: true, opciones: { titulo: "Saldo, semana a semana", resumen: { clave: "saldo_serie" }, agrupar: "semana", forma: "area", desde_cero: false } },
      { id: "gasto-mensual", tipo: "linea", ancho: 5, plegado: true, opciones: { titulo: "Gasto por mes", resumen: { clave: "gasto_mensual" }, agrupar: "mes", forma: "barras" } },
      { id: "deudas", tipo: "composicion", ancho: 4, plegado: true, opciones: { titulo: "Lo que debes", resumen: { clave: "deudas" }, campo_etiqueta: "nombre", campo_valor: "deuda", forma: "filas" } },
      { id: "inversiones", tipo: "composicion", ancho: 4, plegado: true, opciones: { titulo: "Inversiones", resumen: { clave: "inversiones" }, campo_etiqueta: "nombre", campo_valor: "valor", forma: "filas" } },
      { id: "proyeccion", tipo: "linea", ancho: 4, plegado: true, opciones: { titulo: "Saldo previsto", resumen: { clave: "saldo_proyectado" }, agrupar: "mes", forma: "area", desde_cero: false } },
      { id: "dias", tipo: "mapa", ancho: 12, plegado: true, opciones: { titulo: "Días de gasto", resumen: { clave: "gasto_dia" }, semanas: 15 } },
    ],
    // en el teléfono: el patrimonio y su desglose en la primera pantalla y lo esencial en las dos primeras; lo demás, detrás de «Más gráficas»
    orden_movil: ["patrimonio", "desglose", "partes", "vence", "gasto-vs", "metas", "categorias", "saldos", "movimientos", "por-confirmar", "resumen-mes", "saldo", "gasto-mensual", "deudas", "inversiones", "proyeccion", "dias"],
  };
};

/** Los bloques de rendimientos: lo estimado de cada cuenta, siempre dicho como estimado, y el interés real contra el estimado. */
export const bloquesDeRendimientos = (ids: Record<string, string>) => [
  { id: "rendimientos", tipo: "barras", ancho: 8, opciones: { titulo: "Lo que rinde este mes (estimado)", resumen: { clave: "rendimientos_cuentas" }, campo_etiqueta: "nombre", campo_valor: "mes", forma: "filas" } },
  { id: "rendimiento-mes", tipo: "cifra", ancho: 4, opciones: { titulo: "Rinde este mes (estimado)", resumen: { clave: "rendimiento_mes" } } },
  { id: "rendimiento-resumen", tipo: "tira", ancho: 12, plegado: true, opciones: { titulo: "Interés neto de retención", cifras: [{ titulo: "Hoy (estimado)", resumen: { clave: "rendimiento_dia" } }, { titulo: "Este año (estimado)", resumen: { clave: "rendimiento_anio" } }, { titulo: "Real contra estimado", resumen: { clave: "rendimiento_diferencia" } }] } },
  // las cuentas, para abrir la ficha de una y ver o cambiar sus condiciones
  { id: "rendimiento-cuentas", tipo: "fichas", ancho: 12, plegado: true, opciones: { titulo: "Tus cuentas: toca una para ver o cambiar su rendimiento", coleccion: ids.cuentas!, campo_titulo: "nombre", campos: ["clase", "moneda"], limite: 12 } },
];

/** «Finanzas» con los bloques de rendimientos completos justo después de «Por confirmar» (como estuvo antes de pasarlos a «Inversiones»): sirve para reconocer ese tablero sin editar. */
export const conRendimientos = (def: { bloques: { id: string }[]; orden_movil: string[] }, ids: Record<string, string>) => {
  const poner = <T,>(lista: T[], llave: (x: T) => string, nuevos: T[]) => {
    const k = lista.findIndex((x) => llave(x) === "por-confirmar");
    return [...lista.slice(0, k + 1), ...nuevos, ...lista.slice(k + 1)];
  };
  const nuevos = bloquesDeRendimientos(ids);
  return { ...def, bloques: poner(def.bloques, (b) => b.id, nuevos as { id: string }[]), orden_movil: poner(def.orden_movil, (x) => x, nuevos.map((b) => b.id)) };
};

/** «Finanzas» con «Libre después de deudas» donde decía «Disponible», que repetía lo que tienes sin descontar nada. */
export const conLibre = (def: { bloques: { id: string; opciones?: unknown }[] }) => ({
  ...def,
  bloques: def.bloques.map((b) => (b.id === "desglose" ? { ...b, opciones: { cifras: [{ titulo: "Tienes", resumen: { clave: "patrimonio_tienes" } }, { titulo: "Debes", resumen: { clave: "patrimonio_debes" } }, { titulo: "Libre después de deudas", resumen: { clave: "patrimonio_libre" } }] } } : b)),
});

/** «Finanzas» con una sola cifra de rendimientos, en la tira del mes: el detalle vive en «Inversiones». */
export const conRendimientoBreve = (def: { bloques: { id: string; opciones?: any }[] }) => ({
  ...def,
  bloques: def.bloques.map((b) => (b.id === "resumen-mes" ? { ...b, opciones: { cifras: [...b.opciones.cifras, { titulo: "Rinde este mes (estimado)", resumen: { clave: "rendimiento_mes" } }] } } : b)),
});

/** El tablero aparte «Rendimientos» de antes de juntar lo que crece: uno igual a este nunca se editó y se archiva. */
export const tableroDeRendimientos = (ids: Record<string, string>) => ({ bloques: bloquesDeRendimientos(ids) });

/** El tablero «Inversiones» de antes de juntar lo que crece (solo clases inversión y retiro): uno igual a este (salvo los ids de colección) nunca se editó y se puede reemplazar. */
export const inversionesAnterior = (ids: Record<string, string>) => ({
  bloques: [
    { id: "inv-valor", tipo: "cifra", ancho: 4, opciones: { titulo: "Vale hoy", foco: true, resumen: { clave: "inversion_valor" }, tendencia: { resumen: { clave: "inversion_valor_serie" } } } },
    { id: "inv-tira", tipo: "tira", ancho: 8, opciones: { titulo: "Lo aportado y lo ganado", cifras: [{ titulo: "Aportado", resumen: { clave: "inversion_aportado" } }, { titulo: "Ganado", resumen: { clave: "inversion_rendimiento" } }, { titulo: "Ganado, %", resumen: { clave: "inversion_rendimiento_pct" } }] } },
    { id: "inv-evolucion", tipo: "linea", ancho: 7, opciones: { titulo: "Lo aportado contra lo que vale", resumen: { clave: "inversion_valor_serie" }, nombre: "Vale", referencia: { resumen: { clave: "inversion_aportado_serie" }, nombre: "Aportado" }, agrupar: "mes", forma: "area", desde_cero: false } },
    { id: "inv-composicion", tipo: "composicion", ancho: 5, opciones: { titulo: "De qué se compone", resumen: { clave: "inversiones" }, campo_etiqueta: "nombre", campo_valor: "valor" } },
    { id: "inv-rendimiento", tipo: "barras", ancho: 6, opciones: { titulo: "Rendimiento por inversión", resumen: { clave: "inversion_rendimientos" }, campo_etiqueta: "nombre", campo_valor: "rendimiento", forma: "filas" } },
    { id: "inv-lista", tipo: "lista", ancho: 6, opciones: { titulo: "Posiciones", resumen: { clave: "inversiones" }, campos: ["nombre", "valor"], limite: 8 } },
  ],
});

/**
 * Las dos primeras versiones del tablero «Inversiones»: la del principio (la tira decía «Rendimiento» dos veces) y la que ya decía «Ganado»;
 * ambas con la evolución sin fijar el eje. Un tablero igual a una de ellas (salvo los ids de colección) nunca se editó y se puede reemplazar.
 */
export const inversionesAntiguas = (ids: Record<string, string>): unknown[] => {
  const sinEje = structuredClone(inversionesAnterior(ids)) as { bloques: { id: string; opciones: any }[] };
  delete sinEje.bloques.find((b) => b.id === "inv-evolucion")!.opciones.desde_cero;
  const primera = structuredClone(sinEje);
  for (const c of primera.bloques.find((b) => b.id === "inv-tira")!.opciones.cifras as { titulo: string }[]) if (c.titulo.startsWith("Ganado")) c.titulo = "Rendimiento";
  return [sinEje, primera];
};

/** El tablero «Retiro» de antes de juntar lo que crece: uno igual a este nunca se editó y se archiva. */
export const retiroAnterior = (ids: Record<string, string>) => ({
  bloques: [
    // sin cuentas de retiro, la hoja dice cómo empezar (la frase «sin» sale cuando la lista no trae ninguna)
    { id: "retiro-valor", tipo: "cifra", ancho: 5, opciones: { titulo: "Tu retiro, hoy", foco: true, resumen: { clave: "retiro_valor" }, frase: { texto: "{retiro-lista.total} {retiro-lista.total?cuenta|cuentas} de retiro, empezando por {retiro-lista.primero}", sin: "Aún no tienes cuenta de retiro: añade una de clase «retiro» o pide «definir_retiro» a tu agente.", pie: "Estimado con lo que anotaste; no es asesoría fiscal." } } },
    { id: "retiro-tira", tipo: "tira", ancho: 7, opciones: { cifras: [{ titulo: "Aportado", resumen: { clave: "retiro_aportado" } }, { titulo: "Ganado", resumen: { clave: "retiro_rendimiento" } }] } },
    { id: "retiro-lista", tipo: "lista", ancho: 12, opciones: { titulo: "Tus cuentas de retiro", resumen: { clave: "retiro_cuentas" }, campos: ["nombre", "valor", "rendimiento", "retiro_desde"], limite: 8 } },
    // las cuentas de retiro, para abrir la ficha de una: ver y editar sus datos, aportar y anotar su valor
    { id: "retiro-cuentas", tipo: "fichas", ancho: 12, opciones: { titulo: "Toca una cuenta para aportar, anotar su valor o editar sus datos", coleccion: ids.cuentas!, filtro: [{ campo: "clase", op: "igual", valor: "retiro" }], campo_titulo: "nombre", campos: ["retiro_tipo", "banco"], limite: 12 } },
    { id: "retiro-deducibles", tipo: "lista", ancho: 12, plegado: true, opciones: { titulo: "Deducible del ejercicio contra su tope (estimado)", resumen: { clave: "retiro_deducibles" }, campos: ["nombre", "aportado", "tope", "queda"], limite: 6 } },
  ],
  orden_movil: ["retiro-valor", "retiro-tira", "retiro-lista", "retiro-cuentas", "retiro-deducibles"],
});

/**
 * El tablero «Inversiones» unido de antes de quitar de los títulos el rótulo de su sección («Con rendimiento: …», «Retiro: …»): uno igual a este
 * (salvo los ids de colección) nunca se editó y se puede reemplazar.
 */
export const inversionesUnidoAnterior = (ids: Record<string, string>) => {
return {
  bloques: [
    { id: "crec-valor", tipo: "cifra", ancho: 5, opciones: { titulo: "Lo que tienes creciendo", foco: true, resumen: { clave: "creciendo_valor" } } },
    { id: "crec-tira", tipo: "tira", ancho: 7, opciones: { titulo: "De dónde sale y lo ganado (estimado)", cifras: [{ titulo: "Con rendimiento", resumen: { clave: "creciendo_tasa" } }, { titulo: "Inversiones", resumen: { clave: "creciendo_inversion" } }, { titulo: "Retiro", resumen: { clave: "creciendo_retiro" } }, { titulo: "Ganado (estimado)", resumen: { clave: "creciendo_ganado" } }] } },
    // con rendimiento: las cuentas y cajitas con tasa
    { id: "rend-barras", tipo: "barras", ancho: 8, opciones: { titulo: "Con rendimiento: lo que rinde cada cuenta este mes (estimado)", resumen: { clave: "rendimientos_cuentas" }, campo_etiqueta: "nombre", campo_valor: "mes", forma: "filas" } },
    { id: "rend-mes", tipo: "cifra", ancho: 4, opciones: { titulo: "Rinde este mes (estimado)", resumen: { clave: "rendimiento_mes" } } },
    { id: "rend-resumen", tipo: "tira", ancho: 12, plegado: true, opciones: { titulo: "Con rendimiento: interés neto de retención", cifras: [{ titulo: "Hoy (estimado)", resumen: { clave: "rendimiento_dia" } }, { titulo: "Este año (estimado)", resumen: { clave: "rendimiento_anio" } }, { titulo: "Real contra estimado", resumen: { clave: "rendimiento_diferencia" } }] } },
    // las cuentas, para abrir la ficha de una y ver o cambiar sus condiciones
    { id: "rend-cuentas", tipo: "fichas", ancho: 12, plegado: true, opciones: { titulo: "Tus cuentas: toca una para ver o cambiar su rendimiento", coleccion: ids.cuentas!, campo_titulo: "nombre", campos: ["clase", "moneda"], limite: 12 } },
    // inversiones: solo la clase inversión
    { id: "inv-valor", tipo: "cifra", ancho: 4, opciones: { titulo: "Inversiones: vale hoy", resumen: { clave: "inversion_solo_valor" }, tendencia: { resumen: { clave: "inversion_solo_valor_serie" } } } },
    { id: "inv-tira", tipo: "tira", ancho: 8, opciones: { titulo: "Inversiones: lo aportado y lo ganado", cifras: [{ titulo: "Aportado", resumen: { clave: "inversion_solo_aportado" } }, { titulo: "Ganado", resumen: { clave: "inversion_solo_rendimiento" } }, { titulo: "Ganado, %", resumen: { clave: "inversion_solo_rendimiento_pct" } }] } },
    { id: "inv-evolucion", tipo: "linea", ancho: 7, opciones: { titulo: "Lo aportado contra lo que vale", resumen: { clave: "inversion_solo_valor_serie" }, nombre: "Vale", referencia: { resumen: { clave: "inversion_solo_aportado_serie" }, nombre: "Aportado" }, agrupar: "mes", forma: "area", desde_cero: false } },
    { id: "inv-composicion", tipo: "composicion", ancho: 5, opciones: { titulo: "Inversiones: de qué se compone", resumen: { clave: "inversiones_solo" }, campo_etiqueta: "nombre", campo_valor: "valor" } },
    { id: "inv-rendimiento", tipo: "barras", ancho: 6, opciones: { titulo: "Rendimiento por inversión", resumen: { clave: "inversion_solo_rendimientos" }, campo_etiqueta: "nombre", campo_valor: "rendimiento", forma: "filas" } },
    { id: "inv-lista", tipo: "lista", ancho: 6, opciones: { titulo: "Inversiones: posiciones", resumen: { clave: "inversiones_solo" }, campos: ["nombre", "valor"], limite: 8 } },
    // retiro: Afore y PPR
    { id: "retiro-valor", tipo: "cifra", ancho: 5, opciones: { titulo: "Retiro: lo que vale hoy", resumen: { clave: "retiro_valor" } } },
    { id: "retiro-tira", tipo: "tira", ancho: 7, opciones: { titulo: "Retiro: lo aportado y lo ganado", cifras: [{ titulo: "Aportado", resumen: { clave: "retiro_aportado" } }, { titulo: "Ganado", resumen: { clave: "retiro_rendimiento" } }] } },
    { id: "retiro-lista", tipo: "lista", ancho: 12, opciones: { titulo: "Tus cuentas de retiro", resumen: { clave: "retiro_cuentas" }, campos: ["nombre", "valor", "rendimiento", "retiro_desde"], limite: 8 } },
    // las cuentas de retiro, para abrir la ficha de una: ver y editar sus datos, aportar y anotar su valor
    { id: "retiro-cuentas", tipo: "fichas", ancho: 12, opciones: { titulo: "Toca una cuenta para aportar, anotar su valor o editar sus datos", coleccion: ids.cuentas!, filtro: [{ campo: "clase", op: "igual", valor: "retiro" }], campo_titulo: "nombre", campos: ["retiro_tipo", "banco"], limite: 12 } },
    { id: "retiro-deducibles", tipo: "lista", ancho: 12, plegado: true, opciones: { titulo: "Deducible del ejercicio contra su tope (estimado)", resumen: { clave: "retiro_deducibles" }, campos: ["nombre", "aportado", "tope", "queda"], limite: 6 } },
  ],
  orden_movil: ["crec-valor", "crec-tira", "rend-mes", "rend-barras", "rend-resumen", "rend-cuentas", "inv-valor", "inv-tira", "inv-evolucion", "inv-composicion", "inv-rendimiento", "inv-lista", "retiro-valor", "retiro-tira", "retiro-lista", "retiro-cuentas", "retiro-deducibles"],
};
};

/**
 * El tablero «Inversiones»: lo que crece, junto. Arriba la suma y sus tres partes; luego tres secciones, cada una con el prefijo de sus ids
 * (rend-, inv-, retiro-) para que la página las agrupe y diga cómo empezar si una está vacía. Cada título omite el rótulo de su sección.
 */
/** El tablero «Inversiones» de antes de partir las barras en lo llevado este mes y lo que rinde al mes: uno igual a este (salvo los ids de colección) nunca se editó y se puede reemplazar. */
export const inversionesSinTitulosAnterior = (ids: Record<string, string>) => {
  const unido = inversionesUnidoAnterior(ids);
  return { ...unido, bloques: unido.bloques.map((b) => ({ ...b, opciones: { ...b.opciones, ...(b.opciones.titulo ? { titulo: sinRotulo(b.opciones.titulo) } : {}) } })) };
};

export const inversionesSinPeriodo = (ids: Record<string, string>) => {
  const unido = inversionesUnidoAnterior(ids);
  const sinTitulos = inversionesSinTitulosAnterior(ids).bloques;
  // lo que rinde este mes era una hoja alta con una sola cifra junto a las barras: pasa a la primera casilla de la tira del interés y las barras se parten en lo llevado este mes y lo que rinde al mes con el saldo de hoy
  const delMes = { titulo: "Este mes (estimado)", resumen: { clave: "rendimiento_mes" } };
  const bloques = sinTitulos
    .filter((b) => b.id !== "rend-mes")
    .flatMap((b): object[] => (b.id === "rend-barras" ? [{ ...b, ancho: 6, opciones: { ...b.opciones, titulo: "Lo que llevas ganado este mes (estimado)" } }, { ...b, id: "rend-al-mes", ancho: 6, opciones: { ...b.opciones, titulo: "Al mes con el saldo de hoy (estimado)", campo_valor: "al_mes" } }] : [b.id === "rend-resumen" ? { ...b, opciones: { ...b.opciones, cifras: [delMes, ...(b.opciones as { cifras: object[] }).cifras] } } : b])) as unknown as typeof unido.bloques;
  return { ...unido, bloques, orden_movil: unido.orden_movil.filter((id) => id !== "rend-mes").flatMap((id) => (id === "rend-barras" ? [id, "rend-al-mes"] : [id])) };
};
/** «Inversiones» de ahora: cada cifra dice hasta cuándo cuenta (hoy, el año hasta hoy, el total) y que es estimada. */
export const tableroDeInversiones = (ids: Record<string, string>) => {
  const antes = inversionesSinPeriodo(ids);
  const nuevo: Record<string, string> = { "Ganado (estimado)": "Ganado en total (estimado)", "Hoy (estimado)": "Ganado hoy (estimado)", "Este año (estimado)": "Ganado en el año, hasta hoy (estimado)" };
  return { ...antes, bloques: antes.bloques.map((b) => (b.tipo === "tira" ? { ...b, opciones: { ...b.opciones, cifras: (b.opciones as { cifras: { titulo: string }[] }).cifras.map((c) => ({ ...c, titulo: nuevo[c.titulo] ?? c.titulo })) } } : b)) };
};
const sinRotulo = (titulo: string) => {
  const t = titulo.replace(/^(Con rendimiento|Inversiones|Retiro): /, "");
  return t === titulo ? t : t[0]!.toUpperCase() + t.slice(1);
};

/** El tablero «Finanzas» de antes de repartir mejor las hojas por alto (listas cortas junto a gráficas altas): uno igual a este (salvo los ids de colección) nunca se editó y se puede reemplazar. */
export const finanzasAnteriorAlReparto = (ids: Record<string, string>) => conLibre(conRendimientoBreve(finanzasSinRendimientos(ids)));

/**
 * El tablero «Finanzas» de ahora: las mismas hojas, pero juntas las de alto parecido. Tres listas cortas, luego tres hojas de gráfica
 * (gasto, categorías y metas) y al final las cuentas con los últimos movimientos, que llevan los mismos renglones.
 */
export const finanzasAhora = (ids: Record<string, string>) => {
  const antes = finanzasAnteriorAlReparto(ids);
  const hoja = (id: string) => antes.bloques.find((b) => b.id === id)!;
  const con = (id: string, ancho: number, opciones: object = {}) => {
    const b = hoja(id) as { opciones: object };
    return { ...b, ancho, opciones: { ...b.opciones, ...opciones } };
  };
  const arriba = ["patrimonio", "desglose"].map((id) => hoja(id));
  // «Inversiones» ya tiene su tablero: sin inversiones era una hoja vacía junto a las deudas y el saldo previsto
  const resto = antes.bloques.filter((b) => !["patrimonio", "desglose", "partes", "vence", "por-confirmar", "gasto-vs", "categorias", "metas", "saldos", "movimientos", "inversiones"].includes(b.id)).map((b) => (b.id === "deudas" ? { ...b, ancho: 5 } : b.id === "proyeccion" ? { ...b, ancho: 7 } : b));
  return {
    ...antes,
    orden_movil: finanzasSinRendimientos(ids).orden_movil.filter((id) => id !== "inversiones"),
    bloques: [...arriba, con("partes", 4), con("vence", 4, { limite: 6 }), con("por-confirmar", 4), con("gasto-vs", 4), con("categorias", 4), con("metas", 4), con("saldos", 4), con("movimientos", 8, { limite: 8 }), ...resto],
  };
};

/** El tablero «Deudas» de antes de unir «Quién se lleva tu deuda» con la lista de deudas: uno igual a este nunca se editó y se puede reemplazar. */
export const deudasAnterior = () => ({
  bloques: [
    { id: "deu-total", tipo: "cifra", ancho: 4, opciones: { titulo: "Debes", foco: true, resumen: { clave: "deuda" } } },
    { id: "deu-uso", tipo: "progreso", ancho: 8, opciones: { titulo: "Cuánto usas de cada tarjeta", resumen: { clave: "uso_credito" }, campo_etiqueta: "nombre", campo_valor: "usado", campo_meta: "limite" } },
    { id: "deu-composicion", tipo: "composicion", ancho: 5, opciones: { titulo: "Quién se lleva tu deuda", resumen: { clave: "deudas" }, campo_etiqueta: "nombre", campo_valor: "deuda" } },
    { id: "deu-pagos", tipo: "barras", ancho: 7, opciones: { titulo: "Lo que pagarás por mes", resumen: { clave: "pagos_deuda" }, campo_etiqueta: "mes", campo_valor: "pagos" } },
      { id: "deu-vence", tipo: "lista", ancho: 6, opciones: { titulo: "Lo que vence pronto", resumen: { clave: "vence_30" }, campos: ["concepto", "fecha", "monto"], limite: 6 } },
      { id: "deu-cuentas", tipo: "lista", ancho: 6, opciones: { titulo: "Deudas", resumen: { clave: "deudas" }, campos: ["nombre", "deuda"], limite: 8 } },
  ],
});

/**
 * El tablero «Deudas» de ahora: «Quién se lleva tu deuda» ya trae cada deuda con su cifra y su barra de proporción, así que
 * la lista aparte, que repetía las mismas cantidades, se quita.
 */
export const tableroDeDeudas = () => {
  const antes = deudasAnterior();
  return {
    bloques: antes.bloques
      .filter((b) => b.id !== "deu-cuentas")
      // una barra de proporción en cada renglón (la deuda contra el total), aunque sean solo dos deudas
      .map((b) => (b.id === "deu-composicion" ? { ...b, tipo: "progreso", opciones: { ...b.opciones, campo_meta: "total" } } : b.id === "deu-vence" ? { ...b, ancho: 12 } : b)),
  };
};

export function tableroFinanzas(ids: Record<string, string>): { nombre: string; definicion: unknown }[] {
  return [
    {
      nombre: "Finanzas",
      definicion: finanzasAhora(ids),
    },
    { nombre: "Inversiones", definicion: tableroDeInversiones(ids) },
    { nombre: "Deudas", definicion: tableroDeDeudas() },
    { nombre: "Ingresos", definicion: tableroDeIngresos(ids, "ingreso_categorias") },
    { nombre: "Proyecciones", definicion: tableroDeProyecciones() },
  ];
}

/** «Proyecciones»: lo que queda libre hoy y cómo se mueve tu dinero en los próximos días. */
export const tableroDeProyecciones = () => ({
  bloques: [
    { id: "pro-minimo", tipo: "cifra", ancho: 4, opciones: { titulo: "Libre después de deudas", foco: true, resumen: { clave: "patrimonio_libre" } } },
    { id: "pro-saldo", tipo: "linea", ancho: 8, opciones: { titulo: "Tu dinero, día por día", resumen: { clave: "saldo_proyectado" }, agrupar: "dia", forma: "area", desde_cero: false } },
    { id: "pro-flujo", tipo: "barras", ancho: 6, opciones: { titulo: "Lo que te quedaría cada mes", resumen: { clave: "flujo" }, campo_etiqueta: "mes", campo_valor: "neto" } },
    { id: "pro-pagos", tipo: "barras", ancho: 6, opciones: { titulo: "Pagos de deudas por mes", resumen: { clave: "pagos_deuda" }, campo_etiqueta: "mes", campo_valor: "pagos" } },
    { id: "pro-proximos", tipo: "lista", ancho: 12, opciones: { titulo: "Lo que viene", resumen: { clave: "proximos" }, campos: ["concepto", "fecha", "monto"], limite: 10 } },
  ],
});

/** Los «Proyecciones» de antes: con lo libre por mes, y con el punto más bajo (con el eje ajustado y, antes, desde cero). Uno igual nunca se editó. */
export const proyeccionesAnteriores = () => {
  const [minimo, saldo, flujo, ...resto] = tableroDeProyecciones().bloques;
  const { desde_cero: _, ...diario } = saldo!.opciones as Record<string, unknown>;
  const deSaldo = { ...diario, agrupar: "mes" };
  return [
    { bloques: [minimo!, { ...saldo!, opciones: { ...deSaldo, titulo: "Lo que tendrías libre", desde_cero: false } }, flujo!, ...resto] },
    ...[{ desde_cero: false }, {}].map((eje) => ({
      bloques: [
        { ...minimo!, opciones: { titulo: "Punto más bajo previsto", foco: true, resumen: { clave: "minimo_previsto" } } },
        { ...saldo!, opciones: { ...deSaldo, titulo: "Saldo previsto", ...eje } },
        { ...flujo!, opciones: { ...flujo!.opciones, titulo: "Entra menos sale, por mes" } },
        ...resto,
      ],
    })),
  ];
};
