import type { Postura } from "@nodo/casa/plantas";

// Cada planta se dibuja según su tipo y se ve erguida, cansada o caída según los días que lleva sin agua. Solo variables de diseño
// (ver plantas.css): ningún color se escribe aquí. La maceta es la misma; lo que cambia es lo que sale de ella.

const BASE = { x: 60, y: 92 };
const k = (p: Postura) => (p === "erguida" ? 0 : p === "cansada" ? 1 : 2);
const rad = (g: number) => (g * Math.PI) / 180;

/** Una hoja que sale de (x, y) con un ángulo medido desde la vertical; al caer, se inclina hacia afuera y se vence. */
function Hoja({ x, y, a, l, w, caida, firme = 22, clase = "pl-hoja" }: { x: number; y: number; a: number; l: number; w: number; caida: number; firme?: number; clase?: string }) {
  const lado = a === 0 ? 1 : Math.sign(a);
  const ang = Math.min(112, Math.abs(a) + caida * firme) * lado;
  return <ellipse className={clase} cx={0} cy={-l / 2} rx={w} ry={l / 2 * (caida === 2 ? 0.86 : 1)} transform={`translate(${x} ${y}) rotate(${ang})`} />;
}

const punto = (x: number, y: number, a: number, l: number) => ({ x: x + Math.sin(rad(a)) * l, y: y - Math.cos(rad(a)) * l });

function Tallo({ x, y, a, l, caida, extra = 0 }: { x: number; y: number; a: number; l: number; caida: number; extra?: number }) {
  const ang = a + (a === 0 ? 1 : Math.sign(a)) * caida * (22 + extra);
  const f = punto(x, y, ang, l);
  const medio = punto(x, y, a, l / 2);
  return <path className="pl-tallo" d={`M${x} ${y}Q${medio.x} ${medio.y} ${f.x} ${f.y}`} fill="none" />;
}

function Hojas({ tipo, p }: { tipo: string; p: Postura }) {
  const c = k(p);
  const { x, y } = BASE;
  switch (tipo) {
    case "suculenta":
      return (
        <g>
          {[-62, -34, 34, 62].map((a) => <Hoja key={a} x={x} y={y} a={a} l={24} w={8} caida={c} firme={8} />)}
          {[-16, 16].map((a) => <Hoja key={a} x={x} y={y} a={a} l={30} w={9} caida={c} firme={7} />)}
          <Hoja x={x} y={y} a={0} l={26} w={8} caida={0} />
        </g>
      );
    case "cactus": {
      const t = c * 7;
      return (
        <g transform={`rotate(${t} ${x} ${y})`}>
          <rect className="pl-hoja" x={x - 11} y={36 + c * 4} width={22} height={58 - c * 4} rx={11} />
          <path className="pl-hoja" d={`M${x - 11} 66Q${x - 26} 66 ${x - 26} ${54 + c * 8}V${46 + c * 9}Q${x - 26} 40 ${x - 20} 40Q${x - 14} 40 ${x - 14} ${46 + c * 9}`} />
          <path className="pl-hoja" d={`M${x + 11} 74Q${x + 24} 74 ${x + 24} ${64 + c * 6}V${58 + c * 8}Q${x + 24} 52 ${x + 18} 52Q${x + 13} 52 ${x + 13} ${58 + c * 8}`} />
          <path className="pl-fino" d={`M${x} ${44 + c * 4}V90M${x - 5} ${52 + c * 3}V88M${x + 5} ${52 + c * 3}V88`} />
        </g>
      );
    }
    case "colgante": {
      const largos = [[-46, 30, -34], [40, 34, 28], [-18, 26, -8], [18, 24, 12]] as const;
      return (
        <g>
          {largos.map(([a, l, b], i) => {
            const lado = a < 0 ? -1 : 1;
                        const fin = c === 2 ? { x: x + lado * (36 + i * 3), y: y + 8 + l * 0.55 } : c === 1 ? { x: x + lado * (28 + i * 3), y: y - 10 + l * 0.4 } : { x: x + lado * (30 + i * 2), y: y - 30 - l * 0.3 };
            const ctrl = { x: x + lado * (c === 2 ? 40 : 22), y: c === 2 ? y - 12 : y - 40 };
            const pts = [0.3, 0.55, 0.8, 1].map((t) => ({ x: (1 - t) * (1 - t) * x + 2 * (1 - t) * t * ctrl.x + t * t * fin.x, y: (1 - t) * (1 - t) * y + 2 * (1 - t) * t * ctrl.y + t * t * fin.y }));
            return (
              <g key={i}>
                <path className="pl-tallo" d={`M${x} ${y}Q${ctrl.x} ${ctrl.y} ${fin.x} ${fin.y}`} fill="none" />
                {pts.map((q, j) => <ellipse key={j} className="pl-hoja" cx={q.x} cy={q.y} rx={6.5 - j * 0.4} ry={4.6} transform={`rotate(${b + (j % 2 ? 40 : -30)} ${q.x} ${q.y})`} />)}
              </g>
            );
          })}
        </g>
      );
    }
    case "hoja_grande":
      return (
        <g>
          {[-34, 34, 0].map((a, i) => (
            <g key={a}>
              <Tallo x={x} y={y} a={a} l={i === 2 ? 26 : 20} caida={c} />
              <Hoja x={punto(x, y, a + (a === 0 ? 1 : Math.sign(a)) * c * 22, i === 2 ? 26 : 20).x} y={punto(x, y, a + (a === 0 ? 1 : Math.sign(a)) * c * 22, i === 2 ? 26 : 20).y} a={a} l={i === 2 ? 40 : 34} w={i === 2 ? 15 : 13} caida={c} firme={20} />
            </g>
          ))}
        </g>
      );
    case "hierba":
      return (
        <g>
          {[-64, -42, -20, 0, 20, 42, 64].map((a, i) => <Hoja key={a} x={x + (i - 3) * 3} y={y} a={a} l={i % 2 ? 22 : 28} w={5.5} caida={c} firme={18} />)}
        </g>
      );
    case "flor": {
      const a = c * 14;
      const f = punto(x, y, a, 52 - c * 6);
      const cabeza = { x: f.x + (c === 2 ? 8 : 0), y: f.y + c * 7 };
      return (
        <g>
          <path className="pl-tallo" d={`M${x} ${y}Q${x + a * 0.4} ${y - 26} ${cabeza.x} ${cabeza.y}`} fill="none" />
          <Hoja x={x} y={y - 12} a={-52} l={20} w={6} caida={c} firme={14} />
          <Hoja x={x} y={y - 22} a={50} l={20} w={6} caida={c} firme={14} />
          <g transform={`translate(${cabeza.x} ${cabeza.y}) rotate(${c * 26})`}>
            {[0, 72, 144, 216, 288].map((g) => <ellipse key={g} className="pl-petalo" cx={0} cy={-8} rx={5.5} ry={8} transform={`rotate(${g})`} />)}
            <circle className="pl-centro" r={4.2} />
          </g>
        </g>
      );
    }
    default: {
      // árbol en maceta: tronco y copa; al caer, la copa se achica y se hunde
      const r = [20, 18, 15][c]!;
      const bajo = c * 7;
      return (
        <g>
          <path className="pl-tronco" d={`M${x - 3.5} ${y}L${x - 2.5} ${54 + bajo}H${x + 2.5}L${x + 3.5} ${y}Z`} />
          <circle className="pl-hoja" cx={x - 12} cy={46 + bajo} r={r - 4} />
          <circle className="pl-hoja" cx={x + 12} cy={46 + bajo} r={r - 4} />
          <circle className="pl-hoja" cx={x} cy={36 + bajo} r={r} />
        </g>
      );
    }
  }
}

/** La planta en su maceta: `tipo` la dibuja y `postura` dice si está erguida, cansada o caída. */
export function PlantaDibujo({ tipo, postura = "erguida", nombre, clase = "" }: { tipo: string; postura?: Postura; nombre?: string; clase?: string }) {
  return (
    <svg className={`pl-dibujo ${clase}`.trim()} viewBox="0 0 120 124" role="img" aria-label={nombre ? `${nombre}: ${postura}` : `Planta ${postura}`} data-postura={postura}>
      <ellipse className="pl-sombra" cx={60} cy={121} rx={30} ry={3.4} />
      <Hojas tipo={tipo} p={postura} />
      <path className="pl-tierra" d="M39 91h42v3H39Z" />
      <path className="pl-maceta" d="M37 93h46l-5 26a3 3 0 0 1-3 2.4H45a3 3 0 0 1-3-2.4Z" />
      <rect className="pl-borde" x={34} y={89} width={52} height={9} rx={3.5} />
    </svg>
  );
}
