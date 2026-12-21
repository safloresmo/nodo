// Los tableros que trae cada área de Impuestos. Todo con los bloques que ya existen. Sin datos no hay ceros: la tarjeta de
// arriba (saldo, lo que falta y cómo se calculó) es de la página; aquí van las fuentes y el tope. Es un estimado con lo que
// la persona cargó; no es asesoría fiscal (la página lo dice aparte).

export interface Tablero {
  nombre: string;
  definicion: unknown;
}

/** `ids` trae el id de cada colección por clave. */
export function tablerosImpuestos(ids: Record<string, string>): Tablero[] {
  return [
    {
      nombre: "Este año",
      definicion: {
        bloques: [
          { id: "fuentes", tipo: "lista", ancho: 12, opciones: { titulo: "Ingresos por fuente", resumen: { clave: "fuentes" }, campos: ["fuente", "regimen", "ingresos", "retenido"], limite: 10 } },
          { id: "tope", tipo: "progreso", ancho: 7, opciones: { titulo: "Deducciones frente al tope", resumen: { clave: "deduccion_tope" }, campo_etiqueta: "nombre", campo_valor: "aplicado", campo_meta: "tope", forma: "barra", limite: 8 } },
          { id: "libres", tipo: "lista", ancho: 5, plegado: true, opciones: { titulo: "Ingresos de Finanzas sin asignar", resumen: { clave: "sin_asignar" }, campos: ["valor", "total", "n"], limite: 8 } },
        ],
        orden_movil: ["fuentes", "tope", "libres"],
      },
    },
    {
      nombre: "Deducciones",
      definicion: {
        bloques: [
          { id: "aplicadas", tipo: "cifra", ancho: 5, opciones: { titulo: "Deducciones aplicadas", foco: true, resumen: { clave: "deducciones_aplicadas" }, frase: { texto: "{valor} de deducciones aplicadas al estimado del ejercicio.", sin: "Todavía no hay deducciones: regístralas con el formulario de esta página." } } },
          { id: "tope", tipo: "progreso", ancho: 7, opciones: { titulo: "Frente al tope", resumen: { clave: "deduccion_tope" }, campo_etiqueta: "nombre", campo_valor: "aplicado", campo_meta: "tope", forma: "barra", limite: 8 } },
          { id: "tipos", tipo: "composicion", ancho: 5, opciones: { titulo: "Por tipo", resumen: { clave: "deducciones_por_tipo" }, campo_etiqueta: "nombre", campo_valor: "total" } },
          { id: "lista", tipo: "lista", ancho: 7, opciones: { titulo: "Lo registrado", coleccion: ids.deducciones, campos: ["fecha", "concepto", "monto", "tipo"], orden: { campo: "fecha", sentido: "desc" }, limite: 15 } },
        ],
        orden_movil: ["aplicadas", "tope", "lista", "tipos"],
      },
    },
    {
      nombre: "Documentos",
      definicion: {
        bloques: [
          { id: "guardados", tipo: "cifra", ancho: 4, opciones: { titulo: "Documentos guardados", foco: true, resumen: { clave: "documentos_n" }, frase: { texto: "{valor} documentos entre constancias, recibos y declaraciones.", sin: "Aquí van tus constancias, recibos y acuses, cada uno con su enlace https: añádelos desde las listas de abajo." } } },
          { id: "constancias", tipo: "lista", ancho: 8, opciones: { titulo: "Constancias", coleccion: ids.constancias, campos: ["ejercicio", "emisor", "retenido", "enlace"], orden: { campo: "ejercicio", sentido: "desc" }, limite: 10 } },
          { id: "recibos", tipo: "lista", ancho: 7, opciones: { titulo: "Recibos", coleccion: ids.recibos, campos: ["fecha", "concepto", "monto", "enlace"], orden: { campo: "fecha", sentido: "desc" }, limite: 10 } },
          { id: "declaraciones", tipo: "lista", ancho: 5, opciones: { titulo: "Declaraciones", coleccion: ids.declaraciones, campos: ["ejercicio", "presentada", "saldo", "acuse"], orden: { campo: "ejercicio", sentido: "desc" }, limite: 8 } },
        ],
        orden_movil: ["guardados", "constancias", "recibos", "declaraciones"],
      },
    },
  ];
}

/** El bloque que distingue a cada tablero: si un tablero ya lo tiene, el área está al día con él. */
export const MARCAS: Record<string, string> = { "Este año": "fuentes", Deducciones: "aplicadas", Documentos: "guardados" };
