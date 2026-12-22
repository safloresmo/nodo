/** El pasillo del súper se deduce del nombre: sin campos nuevos. Puro, para que la web lo importe sin código de servidor. */

export const PASILLOS = ["Frutas y verduras", "Carnes y pescados", "Lácteos y huevo", "Panadería y tortillas", "Abarrotes", "Bebidas", "Congelados", "Limpieza", "Higiene y farmacia", "Mascotas", "Otros"] as const;
export type Pasillo = (typeof PASILLOS)[number];

// Frases o palabras en singular y sin acentos; el plural simple (s, es) se acepta solo. Gana la frase más larga.
const DICCIONARIO: Record<Exclude<Pasillo, "Otros">, string> = {
  "Frutas y verduras":
    "manzana,platano,naranja,limon,mandarina,uva,fresa,sandia,melon,papaya,mango,pina,pera,durazno,aguacate,jitomate,tomate,cebolla,ajo,papa,zanahoria,chile,calabacita,lechuga,espinaca,cilantro,perejil,pepino,brocoli,coliflor,elote,nopal,chayote,apio,betabel,champinon,verdura,fruta",
  "Carnes y pescados":
    "pollo,pechuga,pierna,muslo,carne,bistec,res,cerdo,chuleta,costilla,arrachera,molida,chorizo,salchicha,jamon,tocino,salami,pavo,pescado,atun fresco,tilapia,salmon,camaron,mojarra,huachinango,longaniza,carne molida",
  "Lácteos y huevo":
    "leche,queso,crema,yogur,yogurt,mantequilla,huevo,requeson,panela,oaxaca,manchego,media crema,leche condensada,leche evaporada",
  "Panadería y tortillas":
    "pan,panque,pan de caja,pan dulce,bolillo,telera,concha,tortilla,tortilla de harina,tostada,baguette,pastel,dona,croissant,cuernito,pan para hamburguesa,pan para hot dog",
  Abarrotes:
    "arroz,pan molido,frijol,lenteja,garbanzo,pasta,spaghetti,sopa,harina,azucar,sal,aceite,vinagre,salsa,catsup,mayonesa,mostaza,atun,sardina,cereal,avena,galleta,papas fritas,botana,chocolate,cafe,te,miel,mermelada,cacahuate,leche de coco,crema de cacahuate,consome,especia,pimienta,comino,canela,elote enlatado,chile en lata,chipotle,gelatina,pure de tomate",
  Bebidas:
    "agua,refresco,jugo,jugo de naranja,cerveza,vino,tequila,mezcal,whisky,ron,vodka,licor,gaseosa,agua mineral,electrolit,gatorade,energetica,limonada",
  Congelados: "helado,nieve,paleta,pizza congelada,nuggets,verdura congelada,papas congeladas,hielo,pizza,empanizado,hamburguesa congelada",
  Limpieza:
    "papel de bano,papel higienico,papel aluminio,papel de cocina,servilleta,detergente,suavizante,cloro,limpiador,fabuloso,pinol,jabon de trastes,jabon para trastes,jabon,lavatrastes,esponja,trapeador,escoba,fibra,bolsa de basura,bolsa para basura,desinfectante,limpiavidrios,blanqueador,trapo,franela,insecticida,ambientador,pastilla de bano,cubeta",
  "Higiene y farmacia":
    "pasta dental,pasta de dientes,crema dental,cepillo de dientes,cepillo dental,hilo dental,enjuague bucal,shampoo,champu,acondicionador,desodorante,jabon de bano,jabon de tocador,rastrillo,panal,toalla sanitaria,tampon,algodon,cotonete,pañal,panales,medicina,paracetamol,ibuprofeno,aspirina,vitamina,sal de uvas,curita,alcohol,gasa,pomada,jarabe,pastilla,antibiotico,protector solar,crema corporal,pañuelo,panuelo,toallita",
  Mascotas: "croqueta,alimento para perro,alimento para gato,comida de perro,comida de gato,arena para gato,arena de gato,whiskas,pedigree,hueso,snack para perro",
};

const sinAcentos = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const palabras = (t: string) => sinAcentos(t).split(/[^a-z0-9]+/).filter(Boolean);

const FRASES = Object.entries(DICCIONARIO)
  .flatMap(([pasillo, lista]) => lista.split(",").map((f) => ({ pasillo: pasillo as Pasillo, palabras: palabras(f) })))
  .sort((a, b) => b.palabras.length - a.palabras.length);

const igual = (palabra: string, clave: string) => palabra === clave || palabra === `${clave}s` || palabra === `${clave}es`;

/** El pasillo de «leches» o «papel de baño»: palabra completa, plural simple y gana la frase más larga y, si empatan, la que va primero («salsa de tomate» es salsa). Lo que no se reconoce es «Otros». */
export function pasilloDe(nombre: string): Pasillo {
  const p = palabras(nombre);
  let mejor: { largo: number; en: number; pasillo: Pasillo } | null = null;
  for (const f of FRASES) {
    const largo = f.palabras.length;
    if (mejor && largo < mejor.largo) break;
    const en = p.findIndex((_, i) => f.palabras.every((w, j) => p[i + j] !== undefined && igual(p[i + j]!, w)));
    if (en >= 0 && (!mejor || en < mejor.en)) mejor = { largo, en, pasillo: f.pasillo };
  }
  return mejor?.pasillo ?? "Otros";
}
