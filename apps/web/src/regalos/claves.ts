// Las palabras del nombre que eligen el dibujo de una cosa sin foto, por familia. El orden manda: gana la primera que coincide.
// Lo que no se reconoce se dibuja como regalo envuelto («caja»).
export const PALABRAS: [string, RegExp][] = [
  ["teclado", /teclado|keyboard/],
  ["monitor", /monitor|pantalla|television|\btele\b|\btv\b/],
  ["computadora", /computadora|laptop|portatil|macbook|\bpc\b|mouse|raton|tablet|ipad|notebook/],
  ["telefono", /telefono|celular|iphone|smartphone|movil/],
  ["silla", /silla|sillon|banco alto|taburete/],
  ["lampara", /lampara|foco|luminaria|quinque/],
  ["tenis", /tenis|zapatill|sneaker|calzado|botas?\b|zapato/],
  ["reloj", /reloj|smartwatch|\bwatch\b/],
  ["bicicleta", /bicicleta|\bbici\b|ciclismo|patineta|scooter/],
  ["videojuego", /videojuego|consola|gamepad|playstation|xbox|nintendo|\bswitch\b|control remoto/],
  ["camara", /camara|fotograf|gopro|videocamara/],
  ["herramienta", /herramienta|martillo|taladro|desarmador|destornillador|llave inglesa|sierra|alicate|pinza|atornillador/],
  ["cama", /\bcama\b|colchon|almohada|sabana|edredon|cobertor/],
  ["libro", /libro|novela|cuaderno|revista|agenda|diario|manga|comic/],
  ["cocina", /cocina|olla|sarten|licuadora|batidora|freidora|airfryer|estufa|horno|microondas|cuchillo|vajilla|utensilio|tostador/],
  ["planta", /planta|maceta|flor|cactus|suculent|ramo|orquidea|helecho|bonsai/],
  ["tetera", /tetera|\bte\b|infusion|barro/],
  ["taza", /taza|cafe|vaso|termo|jarra|cafetera|chocolate caliente|mug/],
  ["ropa", /bufanda|camisa|playera|camiseta|sudadera|sueter|chamarra|abrigo|gorro|guante|calcet|pantal|vestido|zapat|tenis|ropa|bata|pijama|falda|chaleco|cobija/],
  ["audifonos", /audifon|bocina|auricular|parlante|radio|musica|vinil|disco|microfono|bluetooth/],
  ["juego", /juego|consola|videojuego|rompecabez|lego|carta|ajedrez|dado|domino|puzzle|control/],
  // después de lámpara, reloj y juego: «juego de mesa» o «lámpara de mesa» no son una mesa
  ["escritorio", /escritorio|\bmesa\b|mesita|librero|estante/],
  ["mochila", /mochila|bolsa|cartera|bolso|maleta|backpack|monedero|portafolio|lonchera|paraguas/],
  ["joya", /anillo|collar|pulsera|arete|joya|reloj|cadena|dije|diamante|broche/],
  ["comida", /vino|cerveza|pastel|galleta|dulce|comida|botella|licor|queso|mermelada|miel|tequila|whisky|canasta|chocolate|cena|pan\b/],
  ["boleto", /boleto|entrada|concierto|viaje|cine|teatro|experiencia|spa|curso|vuelo|pase|masaje|clase|suscripcion|membresia/],
];

const sinAcentos = (t: string) => t.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** La clave del dibujo de una idea: la primera familia cuya palabra aparece en el nombre; «caja» si ninguna. */
export function claveDeDibujo(nombre: string): string {
  const n = sinAcentos(nombre);
  return PALABRAS.find(([, r]) => r.test(n))?.[0] ?? "caja";
}
