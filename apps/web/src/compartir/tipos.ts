export type Nivel = "leer" | "datos" | "definicion";

export const NIVELES: [Nivel, string][] = [
  ["leer", "Leer"],
  ["datos", "Leer y editar datos"],
  ["definicion", "Todo, incluida la estructura"],
];
export const NOMBRE_DE_NIVEL: Record<Nivel, string> = { leer: "Leer", datos: "Leer y editar datos", definicion: "Todo, incluida la estructura" };

export interface Persona {
  usuario: string;
  nombre: string;
  nombre_de_usuario: string;
  rol: "dueno" | "administrador" | "miembro" | "invitado";
  nivel: Nivel | null;
  areas?: { area: string; nivel: Nivel }[];
}
export interface InvitacionACuenta {
  invitacion: string;
  para: string;
  alcance: "area" | "espacio";
  area: string | null;
  rol: "administrador" | "miembro";
  nivel: Nivel | null;
  areas: { area: string; nivel: Nivel }[];
  estado: "pendiente" | "caducada";
  caduca: string;
  por: string;
}
export interface Acceso {
  personas: Persona[];
  invitaciones: InvitacionACuenta[];
  enlaces: { invitacion: string; nivel: Nivel; caduca: string }[];
}
export interface Recibida {
  invitacion: string;
  de: { nombre: string; usuario: string };
  espacio: string;
  alcance: "area" | "espacio";
  area: { area: string; nombre: string } | null;
  rol: "administrador" | "miembro";
  nivel: Nivel | null;
  areas: { area: string; nombre: string; nivel: Nivel }[];
  caduca: string;
}

export const fecha = (iso: string) => new Date(iso).toLocaleDateString("es-MX", { day: "numeric", month: "short" });
