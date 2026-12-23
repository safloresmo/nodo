// Un lector de XML mínimo y a la defensiva, solo para leer un comprobante timbrado que alguien pegó o subió: elementos, atributos y
// espacios de nombres. No resuelve nada fuera del texto: una declaración de tipo de documento (DTD) o de entidades se rechaza entera,
// no hay red ni archivos, y el tamaño, la profundidad y el número de nodos tienen tope. El contenido de texto no se lee: un recibo
// lleva todo en atributos.

export class ErrorDeXml extends Error {}

export interface NodoXml {
  /** El nombre sin prefijo. */
  nombre: string;
  /** El espacio de nombres resuelto, o null si el prefijo no estaba declarado. */
  ns: string | null;
  atributos: Record<string, string>;
  hijos: NodoXml[];
}

export const TOPES_DE_XML = { bytes: 1_000_000, profundidad: 40, nodos: 20_000, atributos: 100, valor: 4_000 } as const;

// con letras de cualquier idioma: el complemento de nómina trae «Antigüedad» y «Año»
const NOMBRE = /[\p{L}_][\p{L}\p{N}_.\-]*(?::[\p{L}_][\p{L}\p{N}_.\-]*)?/uy;
const ESPACIO = /[ \t\r\n]*/y;
const ENTIDAD = /&(?:#([0-9]{1,7})|#x([0-9a-fA-F]{1,6})|(amp|lt|gt|quot|apos));/y;
const BASICAS: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function decodificar(valor: string, donde: string): string {
  if (!valor.includes("&")) return valor;
  let fuera = "";
  let i = 0;
  while (i < valor.length) {
    const a = valor.indexOf("&", i);
    if (a < 0) return fuera + valor.slice(i);
    fuera += valor.slice(i, a);
    ENTIDAD.lastIndex = a;
    const m = ENTIDAD.exec(valor);
    if (!m) throw new ErrorDeXml(`${donde}: una entidad que no es de las cinco básicas ni un carácter numérico; no se resuelven entidades`);
    if (m[3]) fuera += BASICAS[m[3]];
    else {
      const codigo = m[1] !== undefined ? Number(m[1]) : parseInt(m[2]!, 16);
      if (codigo === 0 || codigo > 0x10ffff || (codigo >= 0xd800 && codigo <= 0xdfff)) throw new ErrorDeXml(`${donde}: un carácter numérico fuera de rango`);
      fuera += String.fromCodePoint(codigo);
    }
    i = a + m[0].length;
  }
  return fuera;
}

/** Lee el texto y devuelve su elemento raíz; lanza `ErrorDeXml` con la razón y la posición ante cualquier cosa rara. */
export function leerXml(entrada: unknown): NodoXml {
  if (typeof entrada !== "string") throw new ErrorDeXml("el XML debe llegar como texto");
  if (new TextEncoder().encode(entrada).length > TOPES_DE_XML.bytes) throw new ErrorDeXml(`el XML pesa más de ${TOPES_DE_XML.bytes / 1_000_000} MB: un recibo no es tan grande`);
  const t = entrada.charCodeAt(0) === 0xfeff ? entrada.slice(1) : entrada;
  if (t.trim() === "") throw new ErrorDeXml("el XML está vacío");
  const en = (i: number) => `en el carácter ${i}`;
  const pila: { nodo: NodoXml; ns: Map<string, string>; nombre: string }[] = [];
  let raiz: NodoXml | null = null;
  let nodos = 0;
  let i = 0;
  while (i < t.length) {
    const a = t.indexOf("<", i);
    const texto = t.slice(i, a < 0 ? t.length : a);
    if (texto.trim() !== "" && pila.length === 0) throw new ErrorDeXml(`texto suelto fuera del elemento raíz ${en(i)}`);
    if (a < 0) break;
    i = a;
    if (t.startsWith("<!--", i)) {
      const f = t.indexOf("-->", i + 4);
      if (f < 0) throw new ErrorDeXml(`un comentario sin cerrar ${en(i)}`);
      i = f + 3;
    } else if (t.startsWith("<![CDATA[", i)) {
      if (pila.length === 0) throw new ErrorDeXml(`un CDATA fuera del elemento raíz ${en(i)}`);
      const f = t.indexOf("]]>", i + 9);
      if (f < 0) throw new ErrorDeXml(`un CDATA sin cerrar ${en(i)}`);
      i = f + 3;
    } else if (t.startsWith("<!", i)) {
      throw new ErrorDeXml(`una declaración «<!» (DTD o entidades) ${en(i)}: no se admite`);
    } else if (t.startsWith("<?", i)) {
      const f = t.indexOf("?>", i + 2);
      if (f < 0) throw new ErrorDeXml(`una instrucción sin cerrar ${en(i)}`);
      i = f + 2;
    } else if (t.startsWith("</", i)) {
      NOMBRE.lastIndex = i + 2;
      const m = NOMBRE.exec(t);
      const tope = pila.pop();
      if (!m || !tope || tope.nombre !== m[0]) throw new ErrorDeXml(`una etiqueta de cierre que no corresponde ${en(i)}`);
      ESPACIO.lastIndex = NOMBRE.lastIndex;
      ESPACIO.exec(t);
      if (t[ESPACIO.lastIndex] !== ">") throw new ErrorDeXml(`una etiqueta de cierre mal formada ${en(i)}`);
      i = ESPACIO.lastIndex + 1;
    } else {
      NOMBRE.lastIndex = i + 1;
      const m = NOMBRE.exec(t);
      if (!m) throw new ErrorDeXml(`una etiqueta sin nombre válido ${en(i)}`);
      if (++nodos > TOPES_DE_XML.nodos) throw new ErrorDeXml(`el XML trae más de ${TOPES_DE_XML.nodos} elementos`);
      if (pila.length >= TOPES_DE_XML.profundidad) throw new ErrorDeXml(`el XML anida más de ${TOPES_DE_XML.profundidad} niveles`);
      if (pila.length === 0 && raiz) throw new ErrorDeXml(`más de un elemento raíz ${en(i)}`);
      const crudos: [string, string][] = [];
      let j = NOMBRE.lastIndex;
      let vacio = false;
      for (;;) {
        ESPACIO.lastIndex = j;
        ESPACIO.exec(t);
        const k = ESPACIO.lastIndex;
        if (t[k] === ">") {
          j = k + 1;
          break;
        }
        if (t[k] === "/" && t[k + 1] === ">") {
          vacio = true;
          j = k + 2;
          break;
        }
        if (k === j && crudos.length > 0) throw new ErrorDeXml(`atributos sin separar ${en(k)}`);
        NOMBRE.lastIndex = k;
        const n = NOMBRE.exec(t);
        if (!n) throw new ErrorDeXml(`una etiqueta mal formada ${en(k)}`);
        ESPACIO.lastIndex = NOMBRE.lastIndex;
        ESPACIO.exec(t);
        if (t[ESPACIO.lastIndex] !== "=") throw new ErrorDeXml(`el atributo «${n[0]}» no tiene valor ${en(k)}`);
        ESPACIO.lastIndex += 1;
        ESPACIO.exec(t);
        const comilla = t[ESPACIO.lastIndex];
        if (comilla !== '"' && comilla !== "'") throw new ErrorDeXml(`el valor de «${n[0]}» no va entre comillas ${en(k)}`);
        const ini = ESPACIO.lastIndex + 1;
        const fin = t.indexOf(comilla, ini);
        if (fin < 0) throw new ErrorDeXml(`un valor sin cerrar ${en(ini)}`);
        if (fin - ini > TOPES_DE_XML.valor) throw new ErrorDeXml(`el valor de «${n[0]}» es demasiado largo`);
        const crudo = t.slice(ini, fin);
        if (crudo.includes("<")) throw new ErrorDeXml(`el valor de «${n[0]}» lleva «<» ${en(ini)}`);
        if (crudos.some(([c]) => c === n[0])) throw new ErrorDeXml(`el atributo «${n[0]}» se repite ${en(k)}`);
        if (crudos.length >= TOPES_DE_XML.atributos) throw new ErrorDeXml(`un elemento con más de ${TOPES_DE_XML.atributos} atributos`);
        crudos.push([n[0], decodificar(crudo, `el valor de «${n[0]}»`)]);
        j = fin + 1;
      }
      // los espacios de nombres: los que declara este elemento más los de sus ancestros
      const ns = new Map(pila.length ? pila[pila.length - 1]!.ns : [["xml", "http://www.w3.org/XML/1998/namespace"]]);
      for (const [c, v] of crudos) {
        if (c === "xmlns") ns.set("", v);
        else if (c.startsWith("xmlns:")) ns.set(c.slice(6), v);
      }
      const [prefijo, local] = m[0].includes(":") ? (m[0].split(":") as [string, string]) : ["", m[0]];
      const atributos: Record<string, string> = {};
      // un atributo con prefijo (xsi:schemaLocation) no es de nadie que Nodo lea: solo se guardan los de la forma simple
      for (const [c, v] of crudos) if (!c.includes(":") && c !== "xmlns") atributos[c] = v;
      const nodo: NodoXml = { nombre: local, ns: ns.get(prefijo) ?? null, atributos, hijos: [] };
      if (pila.length) pila[pila.length - 1]!.nodo.hijos.push(nodo);
      else raiz = nodo;
      if (!vacio) pila.push({ nodo, ns, nombre: m[0] });
      i = j;
    }
  }
  if (pila.length) throw new ErrorDeXml("el XML termina con elementos sin cerrar");
  if (!raiz) throw new ErrorDeXml("el XML no trae ningún elemento");
  return raiz;
}
