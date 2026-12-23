export interface Caja {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Reparte un rectángulo entre valores (de mayor a menor) en cajas cuya área es proporcional a cada uno, procurando que sean casi cuadradas. */
export function mosaico(valores: number[], ancho: number, alto: number): Caja[] {
  const total = valores.reduce((a, v) => a + Math.max(v, 0), 0);
  if (valores.length === 0 || total <= 0) return valores.map(() => ({ x: 0, y: 0, w: 0, h: 0 }));
  const areas = valores.map((v) => (Math.max(v, 0) / total) * ancho * alto);
  const salida: Caja[] = new Array(valores.length);
  let x = 0;
  let y = 0;
  let w = ancho;
  let h = alto;
  let i = 0;
  const peor = (fila: number[], lado: number) => {
    const s = fila.reduce((a, v) => a + v, 0);
    return Math.max(...fila.map((a) => Math.max((lado * lado * a) / (s * s), (s * s) / (lado * lado * a))));
  };
  while (i < areas.length) {
    const lado = Math.min(w, h);
    let fin = i + 1;
    while (fin < areas.length && peor(areas.slice(i, fin + 1), lado) <= peor(areas.slice(i, fin), lado)) fin++;
    const fila = areas.slice(i, fin);
    const s = fila.reduce((a, v) => a + v, 0);
    if (w >= h) {
      // la fila es una columna a la izquierda
      const ancho1 = s / h;
      let yy = y;
      fila.forEach((a, k) => {
        const alto1 = a / ancho1;
        salida[i + k] = { x, y: yy, w: ancho1, h: alto1 };
        yy += alto1;
      });
      x += ancho1;
      w -= ancho1;
    } else {
      const alto1 = s / w;
      let xx = x;
      fila.forEach((a, k) => {
        const ancho1 = a / alto1;
        salida[i + k] = { x: xx, y, w: ancho1, h: alto1 };
        xx += ancho1;
      });
      y += alto1;
      h -= alto1;
    }
    i = fin;
  }
  return salida;
}
