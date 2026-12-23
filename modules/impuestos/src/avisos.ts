import type { AvisosDeModulo, Pendiente } from "@nodo/plugin-sdk";

// El aviso de «se publicó una regla»: una sola consulta por área de Impuestos, solo de lo cargado ayer y hoy. Nunca lleva
// cifras: dice qué regla y de qué ejercicio. Quien apaga el tipo («Avisarme cuando se publiquen») no lo recibe.

const DIAS = 1;
const NOMBRES: Record<string, string> = { uma: "El valor de la UMA", tarifa: "La tabla del impuesto", tope_global: "El tope de gastos personales", tope_de_tipo: "Un tope de deducciones", regimen: "Cómo se calcula un régimen", regla_anual: "Una regla del SAT" };

export const avisosImpuestos: AvisosDeModulo = {
  tipos: [{ id: "impuestos_regla", nombre: "Cuando se publica una regla del año", cosa: ["regla", "reglas"] }],

  async hoy({ tx, area, hoy }) {
    const { rows } = await tx.query(
      "select r.id, r.data ->> 'clase' as clase, r.data ->> 'ejercicio' as ejercicio from records r join collections c on c.id = r.collection_id where c.area_id = $1 and c.key = 'parametros' and c.owner_module = 'impuestos' and not r.archived and r.created_at >= (($2::date - $3::int)::timestamp at time zone 'UTC') order by r.id desc limit 10",
      [area, hoy, DIAS],
    );
    return rows.map((r): Pendiente => ({ clave: `impuestos:regla:${r.id}`, tipo: "impuestos_regla", fecha: hoy, texto: `${NOMBRES[r.clase as string] ?? "Una regla"} de ${r.ejercicio} ya está cargada`, detalle: "Ya cuenta en tu estimado." }));
  },
};
