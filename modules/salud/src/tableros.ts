// Los tableros de Salud. Cada uno responde una pregunta que se lee en tres segundos: la hoja principal dice una frase, la
// gráfica de abajo la explica y lo secundario se pliega en el teléfono. Lo calculado llega por «resumen»; solo la agenda
// y las medidas con cinta se leen de su colección. El carácter propio: una línea de tendencia con sus pesajes detrás,
// semanas contra semanas, anillos de hábitos y un mapa de días, no listas de saldos.

export function tablerosDeSalud(ids: Record<string, string>): { nombre: string; definicion: unknown }[] {
  const pesajes = ids.pesajes!;
  const agenda = ids.agenda!;
  return [
    {
      nombre: "Hoy",
      definicion: {
        bloques: [
          { id: "peso", tipo: "cifra", ancho: 4, opciones: { titulo: "Peso (tendencia), kg", foco: true, resumen: { clave: "peso" }, tendencia: { resumen: { clave: "peso_tendencia" } }, frase: { texto: "{cambio.valor} kg por semana en tu tendencia", sin: "Con pesajes de dos semanas se dice cuánto cambias por semana." } } },
          { id: "cambio", tipo: "cifra", ancho: 3, plegado: true, opciones: { titulo: "Por semana, kg", resumen: { clave: "cambio_semanal" } } },
          { id: "semana", tipo: "comparacion", ancho: 5, opciones: { titulo: "Minutos entrenados esta semana", resumen: { clave: "entreno_dia" }, periodo: "semana" } },
          { id: "peso-linea", tipo: "linea", ancho: 8, opciones: { titulo: "Tu peso y su tendencia", resumen: { clave: "peso_tendencia" }, referencia: { resumen: { clave: "peso_pesajes" }, nombre: "Pesajes" }, nombre: "Tendencia", agrupar: "dia", forma: "area", desde_cero: false } },
          { id: "metas", tipo: "progreso", ancho: 4, opciones: { titulo: "Hacia tus metas", resumen: { clave: "metas" }, campo_etiqueta: "nombre", campo_valor: "avanzado", campo_meta: "total" } },
          { id: "ru-hoy", tipo: "progreso", ancho: 4, opciones: { titulo: "Hábitos de esta semana", resumen: { clave: "habitos" }, campo_etiqueta: "nombre", campo_valor: "hechos", campo_meta: "meta", forma: "anillo" } },
          { id: "dias", tipo: "mapa", ancho: 8, opciones: { titulo: "Días que entrené (minutos)", resumen: { clave: "entreno_dia" }, semanas: 16, unidad: "min" } },
          { id: "proximas", tipo: "lista", ancho: 6, opciones: { titulo: "Lo que viene", resumen: { clave: "proximas" }, campos: ["que", "fecha", "hora"], vence: "fecha", limite: 5 } },
          { id: "cal-hoy", tipo: "linea", ancho: 6, plegado: true, opciones: { titulo: "Calorías por día", resumen: { clave: "calorias_dia" }, referencia: { resumen: { clave: "calorias_objetivo" }, nombre: "Objetivo" }, nombre: "Comido", agrupar: "dia", forma: "barras" } },
        ],
        orden_movil: ["peso", "cambio", "semana", "ru-hoy", "peso-linea", "metas", "dias", "proximas", "cal-hoy"],
      },
    },
    {
      nombre: "Cuerpo",
      definicion: {
        bloques: [
          { id: "cu-peso", tipo: "cifra", ancho: 4, opciones: { titulo: "Peso de hoy, kg (tendencia)", foco: true, resumen: { clave: "peso" }, tendencia: { resumen: { clave: "peso_tendencia" } }, frase: { texto: "Tu último pesaje fue de {cu-ultimo.valor} kg", sin: "Aún no hay pesajes: anota el primero." } } },
          { id: "cu-ultimo", tipo: "cifra", ancho: 3, opciones: { titulo: "Último pesaje, kg", resumen: { clave: "peso_ultimo" } } },
          { id: "cu-tira", tipo: "tira", ancho: 5, opciones: { titulo: "Cuánto cambia", cifras: [{ titulo: "Por semana, kg", resumen: { clave: "cambio_semanal" } }, { titulo: "En 30 días, kg", resumen: { clave: "cambio_mensual" } }] } },
          { id: "cu-linea", tipo: "linea", ancho: 12, opciones: { titulo: "Peso y tendencia", resumen: { clave: "peso_tendencia" }, referencia: { resumen: { clave: "peso_pesajes" }, nombre: "Pesajes" }, nombre: "Tendencia", agrupar: "dia", forma: "area", desde_cero: false } },
          { id: "cu-comp", tipo: "composicion", ancho: 5, opciones: { titulo: "De qué se compone, kg", resumen: { clave: "composicion_corporal" }, campo_etiqueta: "parte", campo_valor: "kg" } },
          { id: "cu-metas", tipo: "progreso", ancho: 7, opciones: { titulo: "Hacia tu meta de peso", resumen: { clave: "metas" }, campo_etiqueta: "nombre", campo_valor: "avanzado", campo_meta: "total", forma: "medidor" } },
          {
            id: "cu-medidas",
            tipo: "tira",
            ancho: 12,
            opciones: {
              titulo: "Medidas con cinta",
              cifras: [
                { titulo: "Cintura, cm", coleccion: pesajes, operacion: "ultimo", campo: "cintura", tendencia: { campo_fecha: "fecha", agrupar: "semana" } },
                { titulo: "Cadera, cm", coleccion: pesajes, operacion: "ultimo", campo: "cadera", tendencia: { campo_fecha: "fecha", agrupar: "semana" } },
                { titulo: "Grasa corporal, %", coleccion: pesajes, operacion: "ultimo", campo: "grasa", tendencia: { campo_fecha: "fecha", agrupar: "semana" } },
              ],
            },
          },
        ],
        orden_movil: ["cu-peso", "cu-ultimo", "cu-tira", "cu-linea", "cu-metas", "cu-comp", "cu-medidas"],
      },
    },
    {
      nombre: "Entrenamiento",
      definicion: {
        bloques: [
          { id: "en-semana", tipo: "cifra", ancho: 4, opciones: { titulo: "Sesiones esta semana", foco: true, resumen: { clave: "sesiones_semana" }, tendencia: { resumen: { clave: "sesiones_semanales" } }, frase: { texto: "Llevas {en-racha.valor} {en-racha.valor?semana|semanas} seguidas con tu meta de fuerza", sin: "Anota tus entrenos de fuerza para contar tus semanas." } } },
          { id: "en-racha", tipo: "cifra", ancho: 3, opciones: { titulo: "Semanas seguidas", resumen: { clave: "racha_semanas" } } },
          { id: "en-tira", tipo: "tira", ancho: 5, opciones: { cifras: [{ titulo: "Días activos (7)", resumen: { clave: "dias_activos_7" } }, { titulo: "Minutos esta semana", resumen: { clave: "minutos_semana" } }, { titulo: "Kilos movidos", resumen: { clave: "volumen_semana" } }] } },
          { id: "en-vs", tipo: "comparacion", ancho: 5, opciones: { titulo: "Minutos: esta semana contra la pasada", resumen: { clave: "entreno_dia" }, periodo: "semana", forma: "barras" } },
          { id: "en-vol", tipo: "linea", ancho: 7, opciones: { titulo: "Kilos movidos por semana", resumen: { clave: "volumen_semanal" }, agrupar: "semana", forma: "barras" } },
          { id: "en-dias", tipo: "mapa", ancho: 7, opciones: { titulo: "Constancia: minutos por día", resumen: { clave: "entreno_dia" }, semanas: 20, unidad: "min" } },
          { id: "en-tipos", tipo: "composicion", ancho: 5, opciones: { titulo: "En qué entreno (28 días), minutos", resumen: { clave: "tipos" }, campo_etiqueta: "tipo", campo_valor: "minutos" } },
          { id: "en-grupos", tipo: "composicion", ancho: 5, plegado: true, opciones: { titulo: "Series por músculo (7 días)", resumen: { clave: "grupos" }, campo_etiqueta: "grupo", campo_valor: "series", forma: "filas" } },
          { id: "en-records", tipo: "lista", ancho: 7, plegado: true, opciones: { titulo: "Tus marcas", resumen: { clave: "records" }, campos: ["ejercicio", "rm", "mejor", "fecha"], limite: 8 } },
          { id: "en-esfuerzo", tipo: "linea", ancho: 12, plegado: true, opciones: { titulo: "Esfuerzo percibido por semana (1 a 10)", resumen: { clave: "esfuerzo_semanal" }, agrupar: "semana", forma: "linea" } },
        ],
        orden_movil: ["en-semana", "en-racha", "en-tira", "en-vs", "en-dias", "en-vol", "en-tipos", "en-grupos", "en-records", "en-esfuerzo"],
      },
    },
    {
      nombre: "Alimentación",
      definicion: {
        bloques: [
          { id: "al-hoy", tipo: "cifra", ancho: 4, opciones: { titulo: "Calorías de hoy, kcal", foco: true, resumen: { clave: "calorias_hoy" }, frase: { texto: "Te quedan {al-resta.valor} kcal de tu objetivo", sin: "Pon tu meta de calorías para ver cuánto te queda." } } },
          { id: "al-resta", tipo: "cifra", ancho: 3, opciones: { titulo: "Te quedan, kcal", resumen: { clave: "calorias_restantes" } } },
          { id: "al-tira", tipo: "tira", ancho: 5, opciones: { cifras: [{ titulo: "Proteína hoy, g", resumen: { clave: "proteina_hoy" } }, { titulo: "Promedio de 7 días, kcal", resumen: { clave: "calorias_promedio" } }] } },
          { id: "al-linea", tipo: "linea", ancho: 8, opciones: { titulo: "Calorías por día contra tu objetivo", resumen: { clave: "calorias_dia" }, referencia: { resumen: { clave: "calorias_objetivo" }, nombre: "Objetivo" }, nombre: "Comido", agrupar: "dia", forma: "barras" } },
          { id: "al-macros", tipo: "progreso", ancho: 4, opciones: { titulo: "Hoy contra tu objetivo", resumen: { clave: "macros_hoy" }, campo_etiqueta: "nombre", campo_valor: "consumido", campo_meta: "objetivo" } },
          { id: "al-lista", tipo: "lista", ancho: 12, plegado: true, opciones: { titulo: "Últimas comidas", coleccion: ids.comidas!, campos: ["fecha", "momento", "calorias", "proteina"], orden: { campo: "fecha", sentido: "desc" }, limite: 8 } },
        ],
        orden_movil: ["al-hoy", "al-resta", "al-tira", "al-macros", "al-linea", "al-lista"],
      },
    },
    {
      nombre: "Rutina",
      definicion: {
        bloques: [
          { id: "ru-citas", tipo: "cifra", ancho: 4, opciones: { titulo: "Citas y medicamentos por venir", foco: true, coleccion: agenda, operacion: "cuenta", filtro: [{ campo: "hecho", op: "igual", valor: false }, { campo: "fecha", op: "desde", valor: "hoy" }], frase: { texto: "Sigue: {ru-proximas.primero} ({ru-proximas.cuando})", sin: "Nada agendado por ahora." } } },
          { id: "ru-tira", tipo: "tira", ancho: 8, opciones: { cifras: [{ titulo: "Hábitos hoy", resumen: { clave: "habitos_hoy" } }, { titulo: "Cumplimiento 7 días, %", resumen: { clave: "cumplimiento_7" } }, { titulo: "Sueño (7 noches), h", resumen: { clave: "sueno_promedio" } }, { titulo: "Pasos por día (7)", resumen: { clave: "pasos_promedio" } }] } },
          { id: "ru-habitos", tipo: "progreso", ancho: 5, opciones: { titulo: "Hábitos de esta semana", resumen: { clave: "habitos" }, campo_etiqueta: "nombre", campo_valor: "hechos", campo_meta: "meta", forma: "anillo" } },
          { id: "ru-mapa", tipo: "mapa", ancho: 7, opciones: { titulo: "Hábitos cumplidos cada día", resumen: { clave: "habitos_dia" }, semanas: 16 } },
          { id: "ru-agenda", tipo: "calendario", ancho: 7, opciones: { titulo: "Agenda del mes", coleccion: agenda, campo_fecha: "fecha", campo_titulo: "que", vista: "mes" } },
          { id: "ru-proximas", tipo: "lista", ancho: 5, opciones: { titulo: "Lo que viene", resumen: { clave: "proximas" }, campos: ["que", "fecha", "hora"], vence: "fecha", limite: 6 } },
          { id: "ru-sueno", tipo: "linea", ancho: 6, plegado: true, opciones: { titulo: "Horas de sueño", resumen: { clave: "sueno_serie" }, agrupar: "dia", forma: "barras" } },
          { id: "ru-pasos", tipo: "linea", ancho: 6, plegado: true, opciones: { titulo: "Pasos por día", resumen: { clave: "pasos_serie" }, agrupar: "dia", forma: "area" } },
        ],
        orden_movil: ["ru-citas", "ru-tira", "ru-habitos", "ru-proximas", "ru-mapa", "ru-agenda", "ru-sueno", "ru-pasos"],
      },
    },
  ];
}
