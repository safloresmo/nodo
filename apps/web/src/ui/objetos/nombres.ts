// Qué objeto va con cada área y con cada movimiento. Sin pantalla: se prueba aparte.

export type NombreDeObjeto =
  | "cartera" | "monedas" | "casa" | "taza" | "auto" | "corazon" | "maletin" | "pata" | "maleta" | "libro"
  | "control" | "plato" | "carrito" | "autobus" | "foco" | "nota" | "portapapeles" | "regalo" | "olla" | "documento" | "bolsa" | "caja";

const POR_MODULO: Record<string, NombreDeObjeto> = {
  finanzas: "cartera",
  casa: "casa",
  salud: "corazon",
  trabajo: "maletin",
  auto: "auto",
  mascotas: "pata",
  viajes: "maleta",
  estudio: "libro",
  ver: "control",
  proyectos: "portapapeles",
  deseados: "regalo",
  recetario: "olla",
  impuestos: "documento",
  documentos: "documento",
};

/** El objeto de un área; un área libre (sin módulo) lleva una caja. */
export const objetoDeModulo = (modulo: string | null | undefined): NombreDeObjeto => POR_MODULO[modulo ?? ""] ?? "caja";

// primero lo que dice el concepto (es más preciso), luego la categoría; el orden importa: «Viaje en Uber» es transporte, no viaje
const PALABRAS: [RegExp, NombreDeObjeto][] = [
  [/traspaso|cajero|transferencia|retiro de efectivo/, "monedas"],
  [/uber|didi|taxi|cabify|gasolin|estacionamiento|caseta|verificaci|llanta|auto\b|coche/, "auto"],
  [/metro|cami[oó]n|autob[uú]s|transporte|pasaje/, "autobus"],
  [/m[uú]sica|spotify|concierto/, "nota"],
  [/caf[eé]|starbucks/, "taza"],
  [/s[uú]per|mercado|tianguis|despensa|walmart|soriana|costco|oxxo/, "carrito"],
  [/farmacia|doctor|consulta|m[eé]dic|hospital|dentista|gimnasio|salud/, "corazon"],
  [/\bluz\b|internet|agua|\bgas\b|tel[eé]fono|celular|servicio/, "foco"],
  [/renta|hipoteca|predial|limpieza|casa|hogar|mueble/, "casa"],
  [/n[oó]mina|sueldo|salario|honorario|aguinaldo|trabajo/, "maletin"],
  [/libro|curso|colegiatura|escuela|educaci/, "libro"],
  [/viaje|vuelo|hotel|avi[oó]n/, "maleta"],
  [/veterinari|mascota|croqueta/, "pata"],
  [/regalo/, "regalo"],
  [/impuesto|\bsat\b|declaraci/, "documento"],
  [/pel[ií]cula|cine|netflix|juego|videojuego|streaming|ocio|entretenimiento|suscripci/, "control"],
  [/ropa|zapato|compra|tienda/, "bolsa"],
  [/comida|restaur|taco|cena|desayuno|almuerzo|panader|antojo|pizza/, "plato"],
];

/** El objeto de un movimiento por su concepto o su categoría; si nada se parece, unas monedas. */
export function objetoDeMovimiento(categoria: string | null | undefined, concepto: string | null | undefined): NombreDeObjeto {
  for (const texto of [concepto, categoria]) {
    const t = (texto ?? "").toLocaleLowerCase("es-MX");
    if (!t) continue;
    const hallado = PALABRAS.find(([re]) => re.test(t));
    if (hallado) return hallado[1];
  }
  return "monedas";
}
