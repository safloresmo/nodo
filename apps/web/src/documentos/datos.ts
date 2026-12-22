import { AVISOS_EN_DIAS, diasEntre, type EtapaDeAviso, type PasoDeLista, type Renovacion, type TipoDeDocumento } from "@nodo/core";

export interface EtapaLeida {
  etapa: EtapaDeAviso;
  antes: number;
  fecha: string;
  ya: boolean;
}
export interface Documento {
  id: string;
  version: number;
  tipo: TipoDeDocumento;
  nombre: string;
  detalle: string | null;
  ultimos: string | null;
  expedido: string | null;
  vence: string;
  dias: number;
  falta: string;
  avance: number | null;
  avisar_dias: number;
  agenda: boolean;
  avisos: EtapaLeida[];
  nota?: string;
  lista: PasoDeLista[];
  renovaciones: Renovacion[];
}
export interface DeAuto {
  tramite: string;
  area: string;
  auto: string | null;
  vence: string;
  dias: number;
  falta: string;
  quien: string | null;
}
export interface Lectura {
  hoy: string;
  documentos: Documento[];
  de_auto: DeAuto[];
}

const f = (o: Intl.DateTimeFormatOptions, iso: string) => new Intl.DateTimeFormat("es-MX", { ...o, timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
/** «10 ene 2027». */
export const fechaCorta = (iso: string) => f({ day: "numeric", month: "short", year: "numeric" }, iso).replace(/\./g, "");
/** «10 de enero». */
export const diaMes = (iso: string) => f({ day: "numeric", month: "long" }, iso);
/** «10 ene». */
export const diaMesCorto = (iso: string) => f({ day: "numeric", month: "short" }, iso).replace(/\./g, "");
/** «domingo 10 de enero». */
export const diaLargo = (iso: string) => f({ weekday: "long", day: "numeric", month: "long" }, iso).replace(",", "");
export const anio = (iso: string) => iso.slice(0, 4);

/** «30 días», «3 meses»: lo que se ofrece con un toque se dice en meses cuando son meses completos. */
export const plazoTexto = (dias: number): string => (dias >= 60 && dias % 30 === 0 ? `${dias / 30} meses` : dias === 30 ? "30 días" : `${dias} ${dias === 1 ? "día" : "días"}`);
export const OPCIONES_DE_AVISO = AVISOS_EN_DIAS.map((d) => ({ dias: d, texto: plazoTexto(d) }));

/** El nombre de cada tipo, tal como lo ve la persona al elegirlo. */
export const NOMBRE_DE_TIPO: Record<TipoDeDocumento, string> = { licencia: "Licencia", ine: "INE", pasaporte: "Pasaporte", visa: "Visa", seguro: "Seguro", circulacion: "Circulación", otro: "Otro" };

/** Lo que dice el pie de una tarjeta sobre el aviso: «ya avisó», «el 20 feb» o «en 2029» si falta más de un año. */
export function cuandoAvisa(d: Pick<Documento, "avisos">, hoy: string): string {
  const primero = d.avisos[0]!;
  if (primero.ya) return d.avisos.every((e) => e.ya) ? "ya pasó" : "ya avisó";
  return diasEntre(hoy, primero.fecha) > 365 ? `en ${anio(primero.fecha)}` : `el ${diaMesCorto(primero.fecha)}`;
}

/** Lo que va después de la fecha: «vence el domingo 10 de enero» o cuánto hace que venció. */
export const venceTexto = (d: Pick<Documento, "dias" | "vence">): string => (d.dias < 0 ? `venció el ${diaMes(d.vence)}` : `vence el ${diaLargo(d.vence)}`);

/** El primer aviso, el segundo y el del mismo día, como se dicen en la ficha. */
export const ETAPA_TEXTO: Record<EtapaDeAviso, (antes: number) => string> = {
  primero: (antes) => `${plazoTexto(antes)} antes`,
  segundo: () => "7 días antes",
  dia: () => "El mismo día",
};

/** «Para renovar la licencia», «Para renovar el seguro». */
export const ARTICULO: Record<TipoDeDocumento, string> = { licencia: "la licencia", ine: "la INE", pasaporte: "el pasaporte", visa: "la visa", seguro: "el seguro", circulacion: "la tarjeta de circulación", otro: "este documento" };
export const yaLoRenove = (tipo: TipoDeDocumento): string => (ARTICULO[tipo].startsWith("la ") ? "Ya la renové" : "Ya lo renové");

/** Ideas para «Es otro documento»: solo nombres, sin plazos ni reglas oficiales (cada dependencia manda en los suyos). */
export const SUGERIDOS = ["e.firma (SAT)", "Constancia de situación fiscal", "Tarjeta de residente", "Cédula profesional", "Verificación del auto", "Tenencia o refrendo", "Seguro de gastos médicos", "Seguro de vida", "Seguro de la casa", "Seguro del auto", "Tarjeta de crédito", "Tarjeta de débito", "Visa para otro país", "Permiso de trabajo", "Carnet de vacunación", "Credencial del trabajo", "Credencial de estudiante", "Membresía", "Contrato de renta", "Garantía de un aparato", "Dominio o hosting", "Certificado médico"];
