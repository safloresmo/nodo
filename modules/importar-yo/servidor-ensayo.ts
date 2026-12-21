import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { createPool, withActor } from "@nodo/db";
import { startDatabase } from "@nodo/db/testing";

// node modules/importar-yo/servidor-ensayo.ts <carpeta privada>
// Un PostgreSQL desechable que vive hasta que lo apagan (SIGTERM) y una cuenta de prueba. Deja en <carpeta>/base.json
// los datos de conexión; con ENSAYO_BASE=<carpeta>/base.json, los ensayos de Finanzas y del resto de las áreas corren
// sobre la misma base y la misma cuenta. TMPDIR debe apuntar a una carpeta privada: ahí vive la base.

const carpeta = process.argv[2];
if (!carpeta) {
  console.error("uso: TMPDIR=<carpeta privada> node modules/importar-yo/servidor-ensayo.ts <carpeta privada>");
  process.exit(2);
}
mkdirSync(carpeta, { recursive: true, mode: 0o700 });
const base = await startDatabase();
const pool = createPool(base.appUrl, 2, 0);
const usuario = randomUUID();
await withActor(pool, null, (tx) => tx.query("select app.register_user($1, 'ensayo', 'Ensayo')", [usuario]));
await pool.end();
const archivo = join(carpeta, "base.json");
writeFileSync(archivo, JSON.stringify({ appUrl: base.appUrl, adminUrl: base.adminUrl, usuario }), { mode: 0o600 });
chmodSync(archivo, 0o600);
console.log(`listo: ${archivo}`);
const parar = async () => {
  await base.stop();
  process.exit(0);
};
process.on("SIGTERM", parar);
process.on("SIGINT", parar);
setInterval(() => {}, 1 << 30);
