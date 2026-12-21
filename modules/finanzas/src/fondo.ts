import { leerFondo, recibosDeFondo } from "@nodo/core";
import type { Tx } from "@nodo/db";
import type { Cuenta, Reg } from "./leer.ts";

// El fondo de ahorro de nómina de un empleo de Trabajo, visto como una cuenta de Finanzas de clase «inversion»: el empleo la nombra en
// su campo «fondo_cuenta» («ligar_fondo»). Aquí se lee, con el permiso de quien mira, lo que Trabajo guarda de ese empleo y se calcula
// con la misma cuenta que usa Trabajo (@nodo/core): no se copia nada, así que corregir un recibo corrige el fondo. Cada aportación
// suma a lo aportado de la cuenta y cada entrega resta lo que el fondo llevaba; el dinero que entra al cobrarlo es un ingreso normal
// de otra cuenta. Sin acceso a Trabajo (o sin enlace) no hay nada que sumar y la cuenta se queda con lo suyo.

export interface FlujoDeFondo {
  cuenta: string;
  fecha: string;
  monto: number;
}

const CLAVES = ["recibos", "conceptos", "tipos_de_concepto", "fondos_de_ahorro", "entregas_de_fondo"];

export async function fondosLigados(tx: Tx, cuentas: Reg<Cuenta>[]): Promise<FlujoDeFondo[]> {
  const candidatas = cuentas.filter((c) => c.d.clase === "inversion").map((c) => c.id);
  if (!candidatas.length) return [];
  const { rows: empleos } = await tx.query(
    "select r.id, r.area_id, r.data ->> 'fondo_cuenta' as cuenta from records r join collections c on c.id = r.collection_id and c.key = 'empleos' and c.owner_module = 'trabajo' where not r.archived and r.data ->> 'fondo_cuenta' = any($1::text[])",
    [candidatas],
  );
  if (!empleos.length) return [];
  const salida: FlujoDeFondo[] = [];
  for (const emp of empleos) {
    const { rows } = await tx.query("select c.key, r.id, r.data from records r join collections c on c.id = r.collection_id where r.area_id = $1 and c.owner_module = 'trabajo' and c.key = any($2::text[]) and not r.archived", [emp.area_id, CLAVES]);
    const de = (clave: string) => rows.filter((r) => r.key === clave);
    const recibos = de("recibos").filter((r) => r.data.empleo === emp.id);
    const vivos = new Set(recibos.map((r) => r.id as string));
    const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
    const lectura = leerFondo({
      configs: de("fondos_de_ahorro").filter((r) => r.data.empleo === emp.id).map((r) => ({ desde: String(r.data.desde ?? ""), hasta: typeof r.data.hasta === "string" ? r.data.hasta : null, porcentaje_trabajador: num(r.data.porcentaje_trabajador), empresa_iguala: r.data.empresa_iguala === true, porcentaje_empresa: num(r.data.porcentaje_empresa), tope_anual: num(r.data.tope_anual), entrega_mes: num(r.data.entrega_mes), entrega_dia: num(r.data.entrega_dia) })),
      recibos: recibosDeFondo(
        recibos.map((r) => ({ id: r.id as string, fecha_pago: String(r.data.fecha_pago ?? "") })),
        de("conceptos").filter((r) => vivos.has(String(r.data.recibo))).map((r) => ({ recibo: String(r.data.recibo), clase: String(r.data.clase), tipo: String(r.data.tipo), grupo: typeof r.data.grupo === "string" ? r.data.grupo : null, importe: num(r.data.importe) ?? 0 })),
        de("tipos_de_concepto").map((r) => ({ clase: String(r.data.clase), clave: String(r.data.clave), grupo: typeof r.data.grupo === "string" ? r.data.grupo : null })),
      ),
      entregas: de("entregas_de_fondo").filter((r) => r.data.empleo === emp.id).map((r) => ({ fecha: String(r.data.fecha ?? ""), monto: num(r.data.monto) ?? 0 })),
      // los flujos llevan su fecha y no dependen de hoy: quien los suma dice hasta cuándo
      hoy: "9999-12-31",
    });
    for (const f of lectura.flujos) salida.push({ cuenta: emp.cuenta as string, ...f });
  }
  return salida;
}
