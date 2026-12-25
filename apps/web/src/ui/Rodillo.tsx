import "./rodillo.css";

/** Una cifra que rueda: cada dígito es una columna de 0 a 9 que sube o baja hasta su número; lo demás (signo, coma, punto) se queda quieto.
 * Es solo dibujo (aria-hidden): quien lo use debe dar el texto aparte, por ejemplo en una región aria-live. Con movimiento reducido cambia sin rodar. */
export function Rodillo({ texto }: { texto: string }) {
  const letras = [...texto];
  return (
    <span className="rodillo" aria-hidden="true">
      {letras.map((c, i) =>
        /\d/.test(c) ? (
          // la llave cuenta desde la derecha: al cambiar de largo, cada columna sigue siendo la misma unidad, decena, centena
          <span key={letras.length - i} className="rodillo-col">
            <span className="rodillo-tira" style={{ transform: `translateY(${-Number(c) * 10}%)` }}>
              {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => (
                <span key={d}>{d}</span>
              ))}
            </span>
          </span>
        ) : (
          <span key={letras.length - i} className="rodillo-fijo">
            {c}
          </span>
        ),
      )}
    </span>
  );
}
