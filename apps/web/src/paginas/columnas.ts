/**
 * Reparte las tarjetas del Inicio en dos columnas para que terminen a la par. Cada columna conserva el orden; entre los repartos
 * que dejan menos de `tope` px de diferencia gana el que más se parece a ir poniendo cada tarjeta en la columna más corta.
 * La última tarjeta de la columna corta crece lo que falta (hasta `tope` px). Las alturas ya incluyen el hueco de abajo.
 */
export function repartirEnColumnas(altos: number[], tope = 72): { columna: (0 | 1)[]; crece: number[] } {
  const n = altos.length;
  const sumas = (c: (0 | 1)[]) => {
    const s = [0, 0];
    c.forEach((k, i) => (s[k]! += altos[i]!));
    return s as [number, number];
  };
  const voraz: (0 | 1)[] = [];
  const s = [0, 0];
  for (const a of altos) {
    const k = s[0]! <= s[1]! ? 0 : 1;
    voraz.push(k);
    s[k]! += a;
  }
  let mejor = voraz;
  if (n >= 2 && n <= 14) {
    let puntos = Infinity;
    for (let m = 0; m < 2 ** n; m++) {
      const c = altos.map((_, i) => ((m >> i) & 1) as 0 | 1);
      const [a, b] = sumas(c);
      const dif = Math.abs(a - b);
      const cambios = c.reduce<number>((x, k, i) => x + (k === voraz[i] ? 0 : 1), 0);
      // lo parejo manda; dentro del tope, lo menos movido
      const p = (dif <= tope ? 0 : dif) * 1000 + cambios;
      if (p < puntos) {
        puntos = p;
        mejor = c;
      }
    }
  }
  const [a, b] = sumas(mejor);
  const corta = a <= b ? 0 : 1;
  const crece = altos.map(() => 0);
  const ultima = mejor.map((k, i) => (k === corta ? i : -1)).filter((i) => i >= 0).at(-1);
  if (ultima !== undefined && n >= 2) crece[ultima] = Math.min(Math.abs(a - b), tope);
  return { columna: mejor, crece };
}
