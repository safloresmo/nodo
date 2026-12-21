import { datosAsociados, datosAsociadosApp, datosAsociadosWebhook, type Llavero } from "./secretos.ts";
import { type Pool, withActor } from "./index.ts";

/**
 * Vuelve a cifrar con la clave actual lo que se cifró con una anterior. Se corre al arrancar el servidor cuando hay
 * `NODO_CLAVE_CONECTORES_ANTERIOR`; una fila cuya clave ya no existe se cuenta como fallida y se deja como está.
 */
export async function reencriptarConexiones(pool: Pool, llavero: Llavero, tanda = 50): Promise<{ hechas: number; fallidas: number }> {
  let hechas = 0;
  let fallidas = 0;
  // las credenciales de la aplicación del operador se rotan igual
  const { rows: apps } = await withActor(pool, null, (tx) => tx.query("select * from app.connector_apps_to_rekey($1)", [llavero.version]));
  for (const a of apps) {
    try {
      const aad = datosAsociadosApp(a.out_connector);
      const nuevo = llavero.cifrar(llavero.abrir(a.out_secret, a.out_version, aad), aad);
      const cambiada = await withActor(pool, null, (tx) => tx.query("select app.connector_app_rekey($1, $2, $3, $4) as ok", [a.out_connector, a.out_version, nuevo.enc, nuevo.version]));
      if (cambiada.rows[0].ok) hechas++;
    } catch {
      fallidas++;
    }
  }
  let despues = "00000000-0000-0000-0000-000000000000";
  // los secretos de firma de los webhooks viajan con la misma clave
  let desdeWebhook = despues;
  for (;;) {
    const { rows } = await withActor(pool, null, (tx) => tx.query("select * from app.webhooks_to_rekey($1, $2, $3)", [llavero.version, desdeWebhook, tanda]));
    if (rows.length === 0) break;
    for (const r of rows) {
      desdeWebhook = r.out_id;
      try {
        const aad = datosAsociadosWebhook(r.out_user, r.out_id);
        const nuevo = llavero.cifrar(llavero.abrir(r.out_secret, r.out_version, aad), aad);
        const cambiada = await withActor(pool, null, (tx) => tx.query("select app.webhook_rekey($1, $2, $3, $4) as ok", [r.out_id, r.out_version, nuevo.enc, nuevo.version]));
        if (cambiada.rows[0].ok) hechas++;
      } catch {
        fallidas++;
      }
    }
  }
  for (;;) {
    const { rows } = await withActor(pool, null, (tx) => tx.query("select * from app.connections_to_rekey($1, $2, $3)", [llavero.version, despues, tanda]));
    if (rows.length === 0) return { hechas, fallidas };
    for (const r of rows) {
      despues = r.out_id;
      try {
        const aad = datosAsociados(r.out_user, r.out_connector, r.out_id);
        const nuevo = llavero.cifrar(llavero.abrir(r.out_secret, r.out_version, aad), aad);
        const cambiada = await withActor(pool, null, (tx) => tx.query("select app.connection_rekey($1, $2, $3, $4) as ok", [r.out_id, r.out_version, nuevo.enc, nuevo.version]));
        if (cambiada.rows[0].ok) hechas++;
      } catch {
        fallidas++;
      }
    }
  }
}
