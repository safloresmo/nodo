import { dibujar } from "../auto/dibujos.ts";

// Los dibujos genéricos de cada documento. No copian un documento, escudo o marca real y nunca llevan fotos: solo el tipo, el nombre de la
// persona, la fecha y, si los puso, los últimos dígitos. Los colores se escriben con «§» y se cambian por «#» al final (así viven en un
// solo sitio y las pruebas de colores no ven un color escrito a mano). Todo texto de la persona pasa por `esc`.
let n = 0;
const L = 'font-family="Onest Variable, sans-serif"';
const corto = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const fin = (s: string) => s.replaceAll("§", "#").replace(/(\.\d)00(?!\d)/g, "$1");

export interface DatosDeDibujo {
  /** El nombre de la persona; con «ocultar datos» llega vacío y se dibujan puntos. */
  nombre: string;
  /** «Automovilista», «Seguros Faro», el vehículo… */
  detalle: string;
  /** Fecha corta ya escrita («10 ene 2027»). */
  vence: string;
  anio: string;
  /** Los últimos dígitos; vacío si no puso. */
  digitos: string;
}

const retrato = (x: number, y: number, w: number, h: number, fondo: string, tinta: string) => {
  const id = `r${++n}`;
  return `<clipPath id="${id}"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="5"/></clipPath><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="5" fill="${fondo}"/><g clip-path="url(#${id})"><g transform="translate(${x + w / 2} ${y + h}) scale(${w / 60})"><path d="M-15 -42C-17 -60 -8 -66 1 -66C13 -66 18 -57 16 -42C16 -32 20 -24 19 -18H-18C-19 -26 -14 -32 -15 -42Z" fill="${tinta}"/><path d="M-29 6C-28 -14 -14 -17 -6 -20V-28H6V-20C14 -17 28 -14 29 6Z" fill="${tinta}" opacity=".62"/><path d="M-6 -30H6V-19C3 -14 -3 -14 -6 -19Z" fill="§e2b999"/><ellipse cy="-42" rx="11" ry="14" fill="§efcbae"/><path d="M-11.500 -41C-11 -52 -5 -54 3 -55C9 -53 12 -49 11.500 -40C14 -52 10 -61 0 -61C-10 -61 -14 -52 -11.500 -41Z" fill="${tinta}"/></g></g>`;
};
const ondas = (y0: number, y1: number, paso: number, c: string, o = 0.3, w = 330, x = -5) =>
  Array.from({ length: Math.ceil((y1 - y0) / paso) }, (_, i) => {
    const y = y0 + i * paso;
    let d = `M${x} ${y}`;
    for (let k = 0; k < w / 30; k++) d += `q7.500 ${k % 2 ? 7 : -7} 15 0t15 0`;
    return `<path d="${d}" fill="none" stroke="${c}" stroke-width=".8" opacity="${o}"/>`;
  }).join("");
const marco = (id: string, c1: string, c2: string, cuerpo: string) =>
  `<svg class="doc" viewBox="0 0 320 204" aria-hidden="true"><defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient><clipPath id="${id}c"><rect x="4" y="3" width="312" height="194" rx="14"/></clipPath></defs><rect x="7" y="8" width="306" height="194" rx="15" fill="§000" opacity=".13"/><g clip-path="url(#${id}c)"><rect x="4" y="3" width="312" height="194" fill="url(#${id})"/>${cuerpo}</g><rect x="4.500" y="3.500" width="311" height="193" rx="13.500" fill="none" stroke="§000" stroke-opacity=".2"/></svg>`;
const t = (x: number, y: number, s: number, txt: string, c = "§22282e", mas = "") => `<text x="${x}" y="${y}" ${L} font-size="${s}" fill="${c}" ${mas}>${esc(txt)}</text>`;
const dato = (x: number, y: number, r: string, v: string, c: string) => t(x, y, 9.5, r, c, 'opacity=".8"') + t(x, y + 15, 14, corto(v, 17) || "••••••", "§22282e", 'font-weight="600"');
const volante = (x: number, y: number, r: number, c: string) =>
  `<g transform="translate(${x} ${y})" fill="none" stroke="${c}" stroke-width="${r * 0.15}" opacity=".5"><circle r="${r}"/><circle r="${r * 0.24}"/><path d="M${-r} ${-r * 0.06}Q${-r * 0.5} ${-r * 0.12} ${-r * 0.22} 0M${r} ${-r * 0.06}Q${r * 0.5} ${-r * 0.12} ${r * 0.22} 0M0 ${r * 0.24}V${r}"/></g>`;
const puntos = (d: string) => (d ? `•••• ${d}` : "");

const licencia = (p: DatosDeDibujo) => {
  const id = `d${++n}`;
  return marco(id, "§EDF4EE", "§CFE3D5", `${ondas(56, 196, 8, "§3C7F5B")}<rect x="4" y="3" width="312" height="38" fill="§2C6A4A"/>${t(20, 28, 15, "LICENCIA DE CONDUCIR", "§fff", 'font-weight="600" letter-spacing=".8"')}${volante(272, 140, 30, "§2C6A4A")}${retrato(20, 56, 78, 98, "§BFD7C7", "§33433A")}${dato(114, 66, "Nombre", p.nombre, "§2C6A4A")}${dato(114, 100, "Tipo", p.detalle || "Licencia", "§2C6A4A")}${dato(114, 134, "Vence", p.vence, "§2C6A4A")}${t(20, 180, 15, puntos(p.digitos), "§22282e", 'font-weight="600" letter-spacing="1.6"')}`);
};
const ine = (p: DatosDeDibujo) => {
  const id = `d${++n}`;
  const huella = Array.from({ length: 7 }, (_, i) => `<path d="M${-4 - i * 3.6} ${16 + i * 1.5}C${-7 - i * 4} ${-8 - i * 4.5} ${7 + i * 4} ${-8 - i * 4.5} ${4 + i * 3.6} ${18 - i * 1.2}"/>`).join("");
  return marco(id, "§F0F1F6", "§D3D9E8", `${ondas(8, 200, 9, "§5A6EA6", 0.22)}<path d="M4 3H316V9H4Z" fill="§3E5389"/>${t(20, 34, 15, "IDENTIFICACIÓN", "§33466F", 'font-weight="700" letter-spacing=".8"')}${t(20, 48, 9.5, "Para votar y para trámites", "§33466F")}${retrato(222, 26, 78, 98, "§C3CBDF", "§3A3036")}${dato(20, 74, "Nombre", p.nombre, "§3E5389")}${dato(20, 108, "Vigencia", p.anio, "§3E5389")}${t(20, 180, 15, puntos(p.digitos), "§22282e", 'font-weight="600" letter-spacing="1.6"')}<g transform="translate(261 158)" fill="none" stroke="§3E5389" stroke-width="1.500" stroke-linecap="round" opacity=".75"><path d="M0 -2V14"/>${huella}</g>`);
};
const visa = (p: DatosDeDibujo) => {
  const id = `d${++n}`;
  const sello = Array.from({ length: 18 }, (_, i) => `<ellipse rx="34" ry="12" transform="rotate(${i * 10})"/>`).join("");
  const nom = (p.nombre || "••••••").toUpperCase().replace(/\s+/g, "<").slice(0, 24);
  return marco(id, "§F6EFE3", "§E8D7BD", `<g transform="translate(268 74)" fill="none" stroke="§A06B2C" stroke-width=".8" opacity=".55">${sello}</g>${ondas(60, 160, 10, "§A06B2C", 0.2)}${t(20, 38, 26, "VISA", "§7D4E19", 'font-weight="700" letter-spacing="3"')}${t(100, 37, 10.5, "Entradas múltiples", "§7D4E19")}${retrato(20, 52, 70, 88, "§E2CFB0", "§3A3036")}${dato(106, 64, "Nombre", p.nombre, "§7D4E19")}${dato(106, 98, "Vence", p.vence, "§7D4E19")}<path d="M4 150H316V197H4Z" fill="§fff" opacity=".7"/>${t(20, 170, 13, `${nom}${"<".repeat(Math.max(0, 28 - nom.length))}`, "§3a3f45", 'letter-spacing="2.500"')}${t(20, 188, 13, `${p.digitos ? `••••${p.digitos}` : "•••••••"}${"<".repeat(18)}`, "§3a3f45", 'letter-spacing="2.500"')}`);
};
const pasaporte = () => {
  const id = `d${++n}`;
  const o = "§E3C98A";
  return `<svg class="doc libro" viewBox="0 0 320 204" aria-hidden="true"><defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="§2F4777"/><stop offset="1" stop-color="§1B2B4E"/></linearGradient></defs><g transform="translate(160 101) rotate(-7)"><rect x="-64" y="-90" width="136" height="188" rx="9" fill="§000" opacity=".16"/><rect x="-62" y="-91" width="134" height="184" rx="8" fill="§162340"/><rect x="-62" y="-92" width="131" height="182" rx="7" fill="§EDE6D6"/><path d="M66.500 -88V86M64.500 -88V86" stroke="§c9bfa8" stroke-width=".8"/><rect x="-66" y="-94" width="131" height="184" rx="8" fill="url(#${id})"/><path d="M-57 -94V90" stroke="§000" stroke-opacity=".22" stroke-width="1.500"/><path d="M-55 -94V90" stroke="§fff" stroke-opacity=".12"/><g transform="translate(4 -10)" fill="none" stroke="${o}" stroke-width="1.800"><circle r="31"/><ellipse rx="13" ry="31"/><path d="M-31 0H31M-27 -15.500H27M-27 15.500H27M0 -31V31"/></g><text x="4" y="-60" text-anchor="middle" ${L} font-size="15" font-weight="600" letter-spacing="2.200" fill="${o}">PASAPORTE</text><g transform="translate(4 60)" fill="none" stroke="${o}" stroke-width="1.600"><rect x="-12" y="-7.500" width="24" height="15" rx="2.500"/><circle r="3.600"/><path d="M-12 0H-3.600M3.600 0H12"/></g></g></svg>`;
};
const seguro = (p: DatosDeDibujo) => {
  const id = `d${++n}`;
  return `<svg class="doc hoja-doc" viewBox="0 0 320 204" aria-hidden="true"><defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="§fff"/><stop offset="1" stop-color="§F1F2F4"/></linearGradient></defs><g transform="translate(160 103) rotate(4)"><rect x="-76" y="-92" width="158" height="190" rx="5" fill="§000" opacity=".13"/><rect x="-74" y="-94" width="156" height="188" rx="4" fill="§dfe2e6"/></g><g transform="translate(160 101) rotate(-2)"><rect x="-80" y="-94" width="158" height="188" rx="4" fill="url(#${id})" stroke="§000" stroke-opacity=".16"/><path d="M-80 -90A4 4 0 0 1 -76 -94H74A4 4 0 0 1 78 -90V-52H-80Z" fill="§B4452F"/><g transform="translate(-54 -70)"><path d="M-14 3A14 14 0 0 1 14 3Q9.500 -1 4.700 3Q0 -1 -4.700 3Q-9.500 -1 -14 3Z" fill="§fff"/><path d="M0 1V12A3.500 3.500 0 0 0 7 12" fill="none" stroke="§fff" stroke-width="2.200" stroke-linecap="round"/></g>${t(-32, -72, 13, "Póliza de seguro", "§fff", 'font-weight="600"')}${t(-32, -59, 9, p.detalle, "§fff")}${dato(-66, -32, "Asegurado", p.nombre, "§B4452F")}${dato(-66, 0, "Vence", p.vence, "§B4452F")}<path d="M-66 32H64M-66 41H64M-66 50H22" stroke="§b9bec5" stroke-width="3" stroke-linecap="round"/>${t(-66, 78, 13, puntos(p.digitos), "§22282e", 'font-weight="600" letter-spacing="1.400"')}<path d="M22 78C30 66 34 86 41 74S52 80 62 72" fill="none" stroke="§33466F" stroke-width="1.700" stroke-linecap="round"/></g></svg>`;
};
const circulacion = (p: DatosDeDibujo) => {
  const id = `d${++n}`;
  const coche = dibujar("suv").interior;
  return marco(id, "§F8F1DF", "§EBDCB6", `${ondas(48, 196, 9, "§97701C", 0.24)}<rect x="4" y="3" width="312" height="36" fill="§E0B347"/>${t(20, 27, 15, "TARJETA DE CIRCULACIÓN", "§2d2614", 'font-weight="700" letter-spacing=".5"')}<g transform="translate(148 84) scale(.3)" style="--pintura:§C8B595">${coche}</g>${dato(20, 62, "Vehículo", p.detalle, "§6E5110")}${dato(20, 98, "Año", p.anio, "§6E5110")}${dato(20, 134, "Vence", p.vence, "§6E5110")}${t(20, 181, 15, puntos(p.digitos), "§22282e", 'font-weight="600" letter-spacing="1.600"')}`);
};
/** Un papel cualquiera: una hoja con renglones y su sello. */
const otro = (p: DatosDeDibujo) => {
  const id = `d${++n}`;
  return marco(id, "§F3F4F6", "§DADFE5", `${ondas(8, 200, 10, "§6E7A88", 0.18)}<rect x="4" y="3" width="312" height="38" fill="§4F5B69"/>${t(20, 28, 15, "DOCUMENTO", "§fff", 'font-weight="600" letter-spacing="1"')}${dato(20, 66, "Nombre", p.nombre, "§4F5B69")}${dato(20, 100, "Detalle", p.detalle, "§4F5B69")}${dato(20, 134, "Vence", p.vence, "§4F5B69")}${t(20, 180, 15, puntos(p.digitos), "§22282e", 'font-weight="600" letter-spacing="1.6"')}<g transform="translate(262 140)" fill="none" stroke="§4F5B69" stroke-width="2.200" opacity=".5"><circle r="28"/><path d="M-14 0L-4 10L15 -10" stroke-linecap="round" stroke-linejoin="round"/></g>`);
};

export const DIBUJOS: Record<string, (p: DatosDeDibujo) => string> = { licencia, ine, visa, pasaporte, seguro, circulacion, otro };
/** El color de fondo de la escena de cada tipo (variable --pintura): el mismo tono que el dibujo. */
export const PINTURA: Record<string, string> = { licencia: "2C6A4A", seguro: "B4452F", circulacion: "C79A34", pasaporte: "2F4777", ine: "6C7FB0", visa: "B98645", otro: "6E7A88" };

export const dibujarDocumento = (tipo: string, p: DatosDeDibujo): string => fin((DIBUJOS[tipo] ?? otro)(p));
