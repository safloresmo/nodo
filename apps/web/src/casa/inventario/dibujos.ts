import { sugerirTipo } from "@nodo/casa/cuartos";
import { CUARTOS_SVG, MANUAL_SVG, OBJETOS_SVG, RECIBO_SVG } from "./dibujos-datos.ts";

// Los dibujos del Inventario: la casa por cuartos, una cosa sin foto y los papeles. Los colores se arman aquí (sin «#» escrito a mano).
const H = "#";
const c = (s: string): string => s.replaceAll("~", H);
const escapar = (t: string) => t.replace(/[&<>"]/g, (x) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[x]!);

/** El fondo de pared de cada cuarto (en oscuro la hoja de estilos lo mezcla con negro). */
export const MURO: Record<string, string> = { cocina: "DDE5CF", bano: "D6E4E8", recamara: "CFDCE2", sala: "EBD5C6", sala_comedor: "EBD5C6", comedor: "EADBC8", lavado: "D3E2E4", patio: "D7E6D2", estudio: "E1DCEA", cochera: "DADDE0", pasillo: "E8DFD0", otro: "E2DED5" };
/** Cómo se dibuja un cuarto: el tipo que la casa le dio o, sin él, el que dice su nombre. */
const tipoDe = (cuarto: string, tipo?: string): string => (tipo && tipo in MURO ? tipo : sugerirTipo(cuarto));
export const muroDe = (cuarto: string, tipo?: string): string => H + MURO[tipoDe(cuarto, tipo)]!;

const envolver = (cuerpo: string) => `<svg viewBox="0 0 224 150" preserveAspectRatio="xMidYMax slice" aria-hidden="true"><rect y="-150" width="224" height="293" class="pared"/><rect y="143" width="224" height="10" class="suelo"/><g transform="translate(112 143) scale(.86) translate(-112 -143)">${cuerpo}</g></svg>`;
const cuadro = (x: number, y: number, w: number, h: number, col: string) => `<g class="adorno"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="2" fill="~fbf8f1" stroke="~7b6449" stroke-width="2.5"/><path d="M${x + 4} ${y + h - 4}L${x + w * 0.4} ${y + h * 0.4}L${x + w * 0.62} ${y + h * 0.66}L${x + w * 0.76} ${y + h * 0.5}L${x + w - 4} ${y + h - 4}Z" fill="~${col}"/></g>`;
const planta = (x: number) => `<g transform="translate(${x} 0)"><path d="M28 143L24 122H44L40 143Z" fill="~D98E73"/><path d="M34 122C32 100 18 98 16 86C30 88 34 98 34 110C34 92 42 84 50 78C52 92 44 104 35 122" fill="~4F8A5B"/></g>`;

/** Los cuartos que no trae la maqueta se dibujan igual de sencillos: pocas formas, los mismos trazos. */
const PROPIOS: Record<string, string> = {
  bano: envolver(`${cuadro(92, 22, 36, 44, "7FA3A8")}<rect x="20" y="96" width="132" height="36" rx="14" fill="~F4F6F7" stroke="~aab2ba" stroke-width="1.5"/><rect x="28" y="104" width="116" height="16" rx="8" fill="~9CC4D0"/><path d="M26 132V143M146 132V143" stroke="~8d969f" stroke-width="5"/><path d="M148 70V96M148 70H132" stroke="~7d8690" stroke-width="4" stroke-linecap="round" fill="none"/><path d="M174 98H206L202 112H178Z" fill="~F4F6F7" stroke="~aab2ba" stroke-width="1.5"/><path d="M190 112V143M180 143H200" stroke="~aab2ba" stroke-width="6"/><path d="M190 98V86" stroke="~7d8690" stroke-width="3"/><rect x="170" y="52" width="40" height="28" rx="3" fill="~CFE3EC" stroke="~fff" stroke-width="4"/><rect x="4" y="60" width="14" height="40" rx="3" fill="~D98E73"/>`),
  comedor: envolver(`<path d="M112 0V34" stroke="~5b5348" stroke-width="2.5"/><path d="M86 56L96 34H128L138 56Z" fill="~F2C75B"/>${cuadro(168, 34, 40, 30, "B4654A")}<rect x="40" y="92" width="144" height="10" rx="3" fill="~B9855A"/><path d="M52 102V143M172 102V143" stroke="~7F5A33" stroke-width="7"/><ellipse cx="112" cy="90" rx="24" ry="5" fill="~F1E7D6"/><path d="M96 90C98 74 126 74 128 90Z" fill="~C9523A"/><rect x="22" y="94" width="14" height="30" rx="4" fill="~8C6239"/><path d="M24 124V143M34 124V143" stroke="~6E4B29" stroke-width="4"/><rect x="188" y="94" width="14" height="30" rx="4" fill="~8C6239"/><path d="M190 124V143M200 124V143" stroke="~6E4B29" stroke-width="4"/>`),
  patio: envolver(`<circle cx="190" cy="34" r="14" fill="~F2C75B"/><rect x="32" y="40" width="8" height="103" fill="~7F5A33"/><circle cx="36" cy="36" r="34" fill="~4F8A5B"/><circle cx="20" cy="52" r="20" fill="~3F7D55"/><circle cx="54" cy="50" r="20" fill="~569A6A"/><path d="M92 143V96M112 143V96M132 143V96M152 143V96M172 143V96M92 104H172M92 130H172" stroke="~B88A5A" stroke-width="5"/><path d="M178 143L174 122H198L194 143Z" fill="~D98E73"/><circle cx="182" cy="114" r="6" fill="~E0B347"/><circle cx="192" cy="110" r="6" fill="~C9523A"/><path d="M187 122V112" stroke="~4F8A5B" stroke-width="3"/>`),
  otro: envolver(`${cuadro(40, 24, 44, 32, "7FA3A8")}<path d="M120 28H178V92H120Z" fill="~CFE3EC" stroke="~fff" stroke-width="5"/><path d="M149 28V92M120 60H178" stroke="~fff" stroke-width="3"/><rect x="40" y="96" width="76" height="8" rx="3" fill="~A97B4B"/><path d="M48 104V143M108 104V143" stroke="~7F5A33" stroke-width="6"/>${planta(130)}`),
};
PROPIOS.sala_comedor = envolver(`${cuadro(26, 24, 44, 32, "7FA3A8")}<rect x="20" y="92" width="84" height="40" rx="12" fill="~2E7D74"/><rect x="28" y="76" width="68" height="26" rx="10" fill="~3C9489"/><rect x="12" y="98" width="16" height="34" rx="7" fill="~26695F"/><rect x="96" y="98" width="16" height="34" rx="7" fill="~26695F"/><path d="M30 132V143M92 132V143" stroke="~7F5A33" stroke-width="5"/><path d="M158 0V30" stroke="~5b5348" stroke-width="2.5"/><path d="M142 50L150 30H166L174 50Z" fill="~F2C75B"/><rect x="132" y="96" width="76" height="9" rx="3" fill="~B9855A"/><path d="M140 105V143M200 105V143" stroke="~7F5A33" stroke-width="6"/><ellipse cx="170" cy="94" rx="14" ry="3.5" fill="~F1E7D6"/><rect x="122" y="108" width="8" height="34" rx="3" fill="~7F5A33"/><rect x="210" y="108" width="8" height="34" rx="3" fill="~7F5A33"/>`);
PROPIOS.cochera = envolver(`<rect x="20" y="20" width="184" height="104" rx="4" fill="~E9E4D8" stroke="~B8B0A0" stroke-width="2.5"/><path d="M20 46H204M20 72H204M20 98H204" stroke="~B8B0A0" stroke-width="2.5"/><path d="M40 134V116C40 106 48 100 60 98L76 80H142L160 98C174 100 186 106 186 116V134Z" fill="~B4452F"/><path d="M82 86H110V98H70ZM116 86H138L152 98H116Z" fill="~CFE3EC"/><circle cx="70" cy="136" r="13" fill="~3a4047"/><circle cx="70" cy="136" r="5" fill="~C9D0D6"/><circle cx="156" cy="136" r="13" fill="~3a4047"/><circle cx="156" cy="136" r="5" fill="~C9D0D6"/>`);
PROPIOS.pasillo = envolver(`<rect x="24" y="30" width="44" height="104" rx="3" fill="~B9855A" stroke="~7F5A33" stroke-width="2.5"/><circle cx="58" cy="84" r="3.5" fill="~F2C75B"/><rect x="156" y="30" width="44" height="104" rx="3" fill="~B9855A" stroke="~7F5A33" stroke-width="2.5"/><circle cx="166" cy="84" r="3.5" fill="~F2C75B"/>${cuadro(88, 40, 48, 36, "7FA3A8")}<path d="M56 143L70 124H154L168 143Z" fill="~B4652F"/><path d="M78 134H146" stroke="~F1E7D6" stroke-width="3"/>`);

const DE_LA_MAQUETA = new Set(["cocina", "recamara", "sala", "lavado", "estudio"]);
/** El dibujo de un cuarto (el SVG completo). */
export const cuartoSvg = (cuarto: string, tipo?: string): string => {
  const t = tipoDe(cuarto, tipo);
  return DE_LA_MAQUETA.has(t) ? CUARTOS_SVG[t]! : c(PROPIOS[t] ?? PROPIOS.otro!);
};

const forma = (cuerpo: string) => c(`<svg class="cosa-dibujo" viewBox="0 0 240 180" aria-hidden="true">${cuerpo}</svg>`);
const sombra = (x: number, y: number, w: number) => `<ellipse cx="${x}" cy="${y}" rx="${w}" ry="${w * 0.09}" fill="~000" opacity=".14"/>`;
const PROPIAS: Record<string, string> = {
  "Televisión": forma(`${sombra(120, 166, 66)}<rect x="30" y="34" width="180" height="104" rx="8" fill="~23282e"/><rect x="36" y="40" width="168" height="92" rx="4" fill="~7FB3C2"/><path d="M36 132L84 82L112 108L142 84L204 132Z" fill="~4E8294"/><circle cx="170" cy="62" r="9" fill="~F2C75B"/><path d="M96 138L88 158M144 138L152 158M76 160H164" stroke="~3a4047" stroke-width="6" stroke-linecap="round"/>`),
  Lavadora: forma(`${sombra(120, 166, 60)}<rect x="62" y="22" width="116" height="140" rx="8" fill="~F1F3F5" stroke="~aab2ba" stroke-width="2"/><path d="M62 52H178" stroke="~c3cad1" stroke-width="2"/><circle cx="84" cy="37" r="5" fill="~7d8690"/><path d="M100 37H122" stroke="~7d8690" stroke-width="4" stroke-linecap="round"/><circle cx="120" cy="106" r="38" fill="~aab2ba"/><circle cx="120" cy="106" r="30" fill="~31424d"/><path d="M92 112C104 100 112 122 124 110S144 108 150 114A30 30 0 0 1 92 112Z" fill="~7FB3C2"/>`),
  Cama: forma(`${sombra(120, 164, 86)}<rect x="30" y="50" width="14" height="108" rx="5" fill="~8C6239"/><rect x="196" y="82" width="12" height="76" rx="5" fill="~8C6239"/><rect x="38" y="108" width="164" height="30" rx="6" fill="~A97B4B"/><rect x="38" y="90" width="164" height="26" rx="10" fill="~F6F1E7"/><path d="M92 86H198A8 8 0 0 1 206 94V116H92Z" fill="~4E7F8C"/><path d="M92 86H110V116H92Z" fill="~86B0BA"/><rect x="46" y="74" width="40" height="20" rx="9" fill="~fff"/><path d="M42 138V156M196 138V156" stroke="~6E4B29" stroke-width="6"/>`),
  "Sillón": forma(`${sombra(120, 164, 84)}<rect x="46" y="62" width="148" height="62" rx="16" fill="~2E7D74"/><rect x="30" y="92" width="32" height="56" rx="12" fill="~26695F"/><rect x="178" y="92" width="32" height="56" rx="12" fill="~26695F"/><rect x="58" y="104" width="124" height="36" rx="8" fill="~3C9489"/><path d="M120 104V140" stroke="~26695F" stroke-width="2"/><rect x="64" y="78" width="32" height="28" rx="8" fill="~F2C75B"/><path d="M50 148V160M190 148V160" stroke="~5b4027" stroke-width="6"/>`),
  Computadora: forma(`${sombra(120, 164, 74)}<rect x="52" y="30" width="136" height="92" rx="6" fill="~23282e"/><rect x="58" y="36" width="124" height="80" rx="3" fill="~7FB3C2"/><path d="M58 116L96 74L120 98L142 80L182 116Z" fill="~4E8294"/><path d="M30 134H210L198 152H42Z" fill="~C9D0D6"/><path d="M96 142H144" stroke="~8d969f" stroke-width="3" stroke-linecap="round"/>`),
  Herramienta: forma(`${sombra(120, 164, 70)}<rect x="42" y="84" width="156" height="72" rx="8" fill="~B4452F"/><path d="M42 106H198" stroke="~8E3422" stroke-width="3"/><rect x="104" y="100" width="32" height="14" rx="3" fill="~E0B347"/><path d="M92 84V68A12 12 0 0 1 104 56H136A12 12 0 0 1 148 68V84" fill="none" stroke="~8E3422" stroke-width="8"/><path d="M60 40L96 76" stroke="~7d8690" stroke-width="7" stroke-linecap="round"/><circle cx="56" cy="36" r="10" fill="~7d8690"/>`),
  Bicicleta: forma(`${sombra(120, 164, 86)}<circle cx="64" cy="124" r="32" fill="none" stroke="~3a4047" stroke-width="6"/><circle cx="176" cy="124" r="32" fill="none" stroke="~3a4047" stroke-width="6"/><path d="M64 124L100 70H150L176 124M100 70L120 124H64M120 124L150 70" fill="none" stroke="~B4452F" stroke-width="6" stroke-linejoin="round"/><path d="M92 62H112M146 62L156 52H170" stroke="~3a4047" stroke-width="6" stroke-linecap="round" fill="none"/><circle cx="120" cy="124" r="6" fill="~3a4047"/>`),
  Otro: forma(`${sombra(120, 164, 62)}<path d="M52 66L120 36L188 66V140L120 164L52 140Z" fill="~C99C63"/><path d="M52 66L120 96L188 66M120 96V164" stroke="~A57A45" stroke-width="3" fill="none"/><path d="M84 52L152 82V104L132 96V80L64 50Z" fill="~E8D5B0" opacity=".9"/><path d="M120 96L188 66V140L120 164Z" fill="~000" opacity=".1"/>`),
};

/** El dibujo de una cosa sin foto, según su tipo (el nombre que da `tipoDe` en el servidor). */
export const cosaSvg = (tipo: string): string => {
  const k = tipo.toLowerCase();
  return OBJETOS_SVG[k] ?? PROPIAS[tipo] ?? PROPIAS.Otro!;
};

/** El papelito de un papel: el recibo con su tienda y total, el manual con el nombre de la cosa, y una hoja lisa para lo demás. */
export function papelSvg(tipo: string, que: string, extra: { tienda?: string | null; total?: string | null; dia?: string | null } = {}): string {
  if (tipo === "Recibo") return RECIBO_SVG.replace("@QUE@", escapar(que.slice(0, 18))).replace(/@TOTAL@/g, escapar(extra.total ?? "")).replace("@DIA@", escapar(extra.dia ?? "")).replace("Casa Hogar", escapar((extra.tienda ?? "Recibo").slice(0, 16)));
  if (tipo === "Manual") return MANUAL_SVG.replace("@QUE@", escapar(que.slice(0, 16)));
  return c(`<svg class="papelito" viewBox="0 0 120 150" aria-hidden="true"><path d="M22 10H102V142H22Z" fill="~000" opacity=".12"/><path d="M18 6H98V136H18Z" fill="~fff"/><path d="M30 30H86M30 46H86M30 62H70M30 78H86M30 94H78" stroke="~9aa1a9" stroke-width="3" stroke-linecap="round"/></svg>`);
}
