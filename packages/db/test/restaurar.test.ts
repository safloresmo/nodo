import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { promisify } from "node:util";
import { type Base, startDatabase } from "./base.ts";

// infra/restaurar.sh con un volcado inventado: la base «restaurada» es una base nueva con el área que el respaldo aún
// tiene, y la purga viene de purgas.txt. En esta máquina no hay age, pg_restore ni psql, así que el script corre con
// sustitutos: age copia el archivo, pg_restore no hace nada (la base ya está «restaurada») y psql es un cliente mínimo
// sobre `pg` que entiende lo que el script usa (-v, -1, -c, -tAc, -f y la entrada estándar). El SQL que corre es el real.

const raiz = join(import.meta.dirname, "..", "..", "..");
const correr = promisify(execFile);
const ids = { ana: randomUUID(), hogar: randomUUID(), casa: randomUUID(), otra: randomUUID(), llave: randomUUID(), widgetKey: randomUUID() };

let servidor: Base;
let sustitutos: string;
const destinos: Base[] = [];

const PSQL = (pg: string) => `#!/usr/bin/env node
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
const pg = createRequire(${JSON.stringify(pg)})("pg");
const args = process.argv.slice(2);
const vars = {};
let url, sql, archivo, una = false, solo = false;
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === "-v") { const [k, ...v] = args[++i].split("="); vars[k] = v.join("="); }
  else if (a === "-1") una = true;
  else if (a === "-f") archivo = args[++i];
  else if (a === "-c" || a === "-qc" || a === "-tAc") { sql = args[++i]; solo = a === "-tAc"; }
  else if (!a.startsWith("-") && !url) url = a;
}
if (archivo) sql = readFileSync(archivo, "utf8");
else if (sql === undefined) sql = readFileSync(0, "utf8");
sql = sql.replace(/:'(\\w+)'/g, (_, k) => "'" + String(vars[k] ?? "").replaceAll("'", "''") + "'");
const c = new pg.Client({ connectionString: url });
c.on("notice", (n) => process.stderr.write(n.message + "\\n"));
await c.connect();
try {
  if (una) await c.query("begin");
  const r = await c.query(sql);
  if (una) await c.query("commit");
  if (solo) for (const f of (Array.isArray(r) ? r.at(-1) : r).rows) console.log(Object.values(f).map((v) => (v === true ? "t" : v === false ? "f" : v)).join("|"));
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await c.end();
}
`;

async function sembrar(base: Base, viejo = false) {
  const c = await base.admin();
  try {
    await c.query("select app.register_user($1, 'ana', 'Ana')", [ids.ana]);
    await c.query("insert into workspaces (id, name, kind, owner_id) values ($1, 'Hogar', 'shared', $2)", [ids.hogar, ids.ana]);
    await c.query("insert into memberships (workspace_id, user_id, role) values ($1, $2, 'owner')", [ids.hogar, ids.ana]);
    for (const [id, nombre] of [[ids.casa, "Casa"], [ids.otra, "Otra"]]) {
      await c.query("insert into areas (id, workspace_id, module, name) values ($1, $2, 'libre', $3)", [id, ids.hogar, nombre]);
      const col = (await c.query("insert into collections (workspace_id, area_id, key, name, schema) values ($1, $2, 'compras', 'Compras', '{}') returning id", [ids.hogar, id])).rows[0].id;
      await c.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, '{\"cosa\":\"leche\"}', $4)", [ids.hogar, id, col, ids.ana]);
      await c.query("insert into dashboards (workspace_id, area_id, name, definition) values ($1, $2, 'Hoy', '{\"bloques\":[]}')", [ids.hogar, id]);
    }
    const tablero = (await c.query("select id from dashboards where area_id = $1", [ids.casa])).rows[0].id;
    await c.query("insert into agent_keys (id, user_id, name, kind, token_hash, prefix) values ($1, $2, 'llave', 'llave', 'h1', 'nodo_aaaaa'), ($3, $2, 'widget', 'widget', 'h2', 'nodo_bbbbb')", [ids.llave, ids.ana, ids.widgetKey]);
    await c.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'read'), ($1, $4, $3, 'read'), ($5, $2, $3, 'read')", [ids.llave, ids.casa, ids.hogar, ids.otra, ids.widgetKey]);
    await c.query("insert into widgets (workspace_id, area_id, owner_id, dashboard_id, block_id, nombre, key_id) values ($1, $2, $3, $4, 'b', 'W', $5)", [ids.hogar, ids.casa, ids.ana, tablero, ids.widgetKey]);
    await c.query("insert into invitations (workspace_id, invited_by, role, grants, token_hash, expires_at) values ($1, $2, 'member', $3, 'tok', now() + interval '1 day')", [ids.hogar, ids.ana, JSON.stringify([{ area: ids.casa, level: "read" }, { area: ids.otra, level: "read" }])]);
    if (viejo) await c.query("drop table purges");
  } finally {
    await c.end();
  }
}

const hay = async (base: Base, texto: string, params: unknown[] = []) => {
  const c = await base.admin();
  try {
    return Number((await c.query(`select count(*) as n from ${texto}`, params)).rows[0].n);
  } finally {
    await c.end();
  }
};

before(async () => {
  sustitutos = await mkdtemp(join(tmpdir(), "nodo-restaurar-"));
  await mkdir(join(sustitutos, "bin"));
  await writeFile(join(sustitutos, "bin", "age"), '#!/usr/bin/env bash\nwhile [[ $# -gt 1 ]]; do [[ $1 == -o ]] && salida=$2; shift; done\ncp "$1" "$salida"\n');
  await writeFile(join(sustitutos, "bin", "pg_restore"), "#!/usr/bin/env bash\nexit 0\n");
  await writeFile(join(sustitutos, "bin", "psql"), PSQL(join(raiz, "package.json")));
  for (const f of ["age", "pg_restore", "psql"]) await chmod(join(sustitutos, "bin", f), 0o755);
  await writeFile(join(sustitutos, "identidad"), "sin uso\n");

  // el servidor: la misma área y su eliminación, que anota la purga
  servidor = await startDatabase();
  await sembrar(servidor);
  const c = await servidor.admin();
  try {
    await c.query("update areas set archived = true where id = $1", [ids.casa]);
    await c.query("begin");
    await c.query("select set_config('app.user_id', $1, true)", [ids.ana]);
    await c.query("select app.delete_area($1, 'Casa', 'ya no')", [ids.casa]);
    await c.query("commit");
  } finally {
    await c.end();
  }
});
after(async () => {
  await servidorDeCuentas?.stop();
  await servidor?.stop();
  for (const d of destinos) await d.stop();
  await rm(sustitutos, { recursive: true, force: true });
});

/** Lo que haría respaldo.sh: ids y fecha de lo purgado, junto al respaldo. */
async function purgasDelServidor(): Promise<string> {
  const c = await servidor.admin();
  try {
    return (await c.query("select kind || '|' || target_id || '|' || at as l from purges")).rows.map((r) => r.l).join("\n") + "\n";
  } finally {
    await c.end();
  }
}

async function restaurar(destino: Base, purgas: string | null, confirmo: string | null = "1") {
  const carpeta = await mkdtemp(join(sustitutos, "respaldo-"));
  await writeFile(join(carpeta, "nodo-20261213T000000Z.dump.age"), "volcado inventado\n");
  if (purgas !== null) await writeFile(join(carpeta, "purgas.txt"), purgas);
  const env = { ...process.env, PATH: `${join(sustitutos, "bin")}:${process.env.PATH}`, ...(confirmo === null ? {} : { NODO_CONFIRMO_PURGAS: confirmo }) };
  return correr("bash", [join(raiz, "infra", "restaurar.sh"), join(carpeta, "nodo-20261213T000000Z.dump.age"), join(sustitutos, "identidad"), destino.adminUrl], { env }).then(
    (r) => ({ codigo: 0, ...r }),
    (e) => ({ codigo: e.code as number, stdout: e.stdout as string, stderr: e.stderr as string }),
  );
}

async function destino(viejo = false): Promise<Base> {
  const base = await startDatabase();
  destinos.push(base);
  await sembrar(base, viejo);
  return base;
}

test("la eliminación quedó anotada en el servidor y el respaldo viejo todavía trae el área", async () => {
  assert.equal(await hay(servidor, "areas where id = $1", [ids.casa]), 0);
  assert.equal(await hay(servidor, "purges where kind = 'area' and target_id = $1", [ids.casa]), 1);
  const base = await destino();
  assert.equal(await hay(base, "areas where id = $1", [ids.casa]), 1, "el volcado inventado trae el área eliminada");
});

test("restaurar un respaldo anterior vuelve a eliminar el área, con todo lo suyo, y deja la otra intacta", async () => {
  const base = await destino();
  const r = await restaurar(base, await purgasDelServidor());
  assert.equal(r.codigo, 0, r.stderr);
  assert.match(r.stdout, /restaurado/);
  for (const t of ["areas", "collections", "records", "dashboards", "widgets", "key_grants"]) assert.equal(await hay(base, `${t} where ${t === "areas" ? "id" : "area_id"} = $1`, [ids.casa]), 0, t);
  assert.equal(await hay(base, "agent_keys where id = $1", [ids.widgetKey]), 0, "la llave del widget se fue");
  assert.equal(await hay(base, "agent_keys where id = $1", [ids.llave]), 1, "la llave sigue, sin tope sobre el área");
  assert.equal(await hay(base, "areas where id = $1", [ids.otra]), 1);
  assert.equal(await hay(base, "records where area_id = $1", [ids.otra]), 1);
  assert.equal(await hay(base, "key_grants where key_id = $1 and area_id = $2", [ids.llave, ids.otra]), 1);
  assert.equal(await hay(base, "invitations where grants::text like '%' || $1 || '%'", [ids.casa]), 0, "ni en el JSON de las invitaciones");
  assert.equal(await hay(base, "invitations where grants::text like '%' || $1 || '%'", [ids.otra]), 1);
  assert.equal(await hay(base, "purges where target_id = $1", [ids.casa]), 1, "la purga queda anotada en la base restaurada");
});

test("también con un respaldo anterior a la migración 0012, que no trae la tabla de purgas", async () => {
  const base = await destino(true);
  const r = await restaurar(base, await purgasDelServidor());
  assert.equal(r.codigo, 0, r.stderr);
  assert.equal(await hay(base, "areas where id = $1", [ids.casa]), 0);
  assert.equal(await hay(base, "areas where id = $1", [ids.otra]), 1);
  assert.equal(await hay(base, "purges"), 1);
});

test("purgas.txt no borra nada sin que una persona confirme cuántas áreas se lleva", async () => {
  const base = await destino();
  const sin = await restaurar(base, await purgasDelServidor(), null);
  assert.equal(sin.codigo, 1);
  assert.match(sin.stderr, /1 existen en la base restaurada/);
  assert.match(sin.stderr, /sin confirmar/);
  assert.equal(await hay(base, "areas where id = $1", [ids.casa]), 1, "no se tocó nada");
  // una línea de más, con un área que sí existe, cambia la cuenta y la confirmación de antes ya no vale
  const falsa = `${await purgasDelServidor()}area|${ids.otra}|2026-12-14 00:00:00+00\n`;
  const distinta = await restaurar(base, falsa, "1");
  assert.equal(distinta.codigo, 1);
  assert.match(distinta.stderr, /2 existen/);
  assert.equal(await hay(base, "areas where id = $1", [ids.otra]), 1, "el área ajena no se borró");
  assert.equal((await restaurar(base, await purgasDelServidor(), "1")).codigo, 0);
});

test("una línea ilegible en purgas.txt detiene la restauración en vez de saltarse una purga", async () => {
  const base = await destino();
  const r = await restaurar(base, `${await purgasDelServidor()}area|esto-no-es-un-id|ayer\n`);
  assert.equal(r.codigo, 1);
  assert.match(r.stderr, /no se entienden/);
  assert.equal(await hay(base, "areas where id = $1", [ids.casa]), 1, "no se tocó nada");
});

test("sin purgas.txt avisa y no purga más que lo que trae el propio respaldo", async () => {
  const base = await destino();
  const r = await restaurar(base, null);
  assert.equal(r.codigo, 0, r.stderr);
  assert.match(r.stderr, /no hay .*purgas\.txt/);
  assert.equal(await hay(base, "areas where id = $1", [ids.casa]), 1);
});

test("el guion que hace la lista y el que la lee usan el mismo formato", async () => {
  const lineas = (await purgasDelServidor()).trim().split("\n");
  assert.equal(lineas.length, 1);
  assert.match(lineas[0]!, /^area\|[0-9a-f-]{36}\|\d{4}-\d{2}-\d{2} [\d:.]+[+-]\d+$/);
  assert.match(await readFile(join(raiz, "infra", "respaldo.sh"), "utf8"), /kind \|\| '\|' \|\| target_id \|\| '\|' \|\| at/);
});

// ---------------------------------------------------------------- cuentas (migración 0019)

const c2 = { personal: randomUUID(), ana: randomUUID(), beto: randomUUID(), club: randomUUID(), mesa: randomUUID(), cMesa: randomUUID(), solo: randomUUID(), ficha: randomUUID(), llave: randomUUID(), conexion: randomUUID() };
let servidorDeCuentas: Base;

/** Ana (la que se borrará), Beto (dueño de Club, donde Ana escribió una ficha) y lo de Ana: espacio personal, uno suyo y de nadie más, llave y conexión. */
async function sembrarCuentas(base: Base, viejo = false) {
  const c = await base.admin();
  try {
    await c.query("select app.register_user($1, 'ana', 'Ana'), app.register_user($2, 'beto', 'Beto')", [c2.ana, c2.beto]);
    // el espacio personal de Ana tiene el mismo id en el servidor y en el respaldo, como en la vida real
    await c.query("set session_replication_role = replica");
    await c.query("update workspaces set id = $1 where owner_id = $2 and kind = 'personal'", [c2.personal, c2.ana]);
    await c.query("update memberships set workspace_id = $1 where user_id = $2 and role = 'owner' and workspace_id not in ($3, $4)", [c2.personal, c2.ana, c2.club, c2.solo]);
    await c.query("set session_replication_role = origin");
    await c.query("insert into workspaces (id, name, kind, owner_id) values ($1, 'Club', 'shared', $2), ($3, 'Solo', 'shared', $4)", [c2.club, c2.beto, c2.solo, c2.ana]);
    await c.query("insert into memberships (workspace_id, user_id, role) values ($1, $2, 'owner'), ($1, $3, 'member'), ($4, $3, 'owner')", [c2.club, c2.beto, c2.ana, c2.solo]);
    await c.query("insert into areas (id, workspace_id, module, name) values ($1, $2, 'libre', 'Mesa')", [c2.mesa, c2.club]);
    await c.query("insert into collections (id, workspace_id, area_id, key, name, schema) values ($1, $2, $3, 'cosas', 'Cosas', '{}')", [c2.cMesa, c2.club, c2.mesa]);
    await c.query("insert into records (id, workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, $4, '{\"cosa\":\"ficha\"}', $5)", [c2.ficha, c2.club, c2.mesa, c2.cMesa, c2.ana]);
    await c.query("insert into ledger (workspace_id, area_id, actor_user_id, action, target_type, target_id, after, reason) values ($1, $2, $3, 'create', 'record', $4, $5, 'ficha')", [c2.club, c2.mesa, c2.ana, c2.ficha, JSON.stringify({ responsable: c2.ana })]);
    await c.query("insert into agent_keys (id, user_id, name, kind, token_hash, prefix) values ($1, $2, 'llave', 'llave', 'h9', 'nodo_aaaaa')", [c2.llave, c2.ana]);
    await c.query("insert into connections (id, user_id, connector_id, name, secret_enc, secret_version, last_four) values ($1, $2, 'hevy', 'Hevy', '\\x0102', 'v1', '1234')", [c2.conexion, c2.ana]);
    if (viejo) {
      // un respaldo de antes de la 0019: sin la función de borrar cuentas, sin «Persona eliminada» y con una lista de purgas que solo conoce las áreas
      await c.query("drop function app.purge_person_data(uuid, uuid[])");
      await c.query("delete from profiles where user_id = '00000000-0000-0000-0000-00000000de1e'");
      await c.query("drop table purges");
      await c.query("create table purges (kind text not null check (kind in ('area')), target_id uuid not null, at timestamptz not null default now(), primary key (kind, target_id))");
    }
  } finally {
    await c.end();
  }
}

async function purgasDeCuentas(): Promise<string> {
  const c = await servidorDeCuentas.admin();
  try {
    return (await c.query("select kind || '|' || target_id || '|' || at as l from purges")).rows.map((r) => r.l).join("\n") + "\n";
  } finally {
    await c.end();
  }
}

test("una cuenta borrada después del respaldo vuelve a borrarse al restaurar: ella, lo suyo y lo que se fue con ella; lo escrito en lo ajeno se queda sin su nombre", async () => {
  servidorDeCuentas = await startDatabase();
  await sembrarCuentas(servidorDeCuentas);
  const c = await servidorDeCuentas.admin();
  try {
    await c.query("update profiles set deletion_requested_at = now() - interval '31 days', deletion_purge_at = now() - interval '1 day' where user_id = $1", [c2.ana]);
    assert.equal((await c.query("select app.purge_account($1, now()) as hecho", [c2.ana])).rows[0].hecho, true);
  } finally {
    await c.end();
  }
  const lista = await purgasDeCuentas();
  assert.deepEqual(lista.trim().split("\n").map((l) => l.split("|")[0]).sort(), ["espacio", "espacio", "persona"], "la cuenta y sus dos espacios (el personal y Solo)");

  for (const viejo of [false, true]) {
    const base = await startDatabase();
    destinos.push(base);
    await sembrarCuentas(base, viejo);
    assert.equal(await hay(base, "profiles where user_id = $1", [c2.ana]), 1, "el volcado inventado todavía la trae");
    const sin = await restaurar(base, lista, null);
    assert.equal(sin.codigo, 1);
    assert.match(sin.stderr, /3 existen en la base restaurada/, "la cuenta y sus dos espacios");
    assert.equal(await hay(base, "profiles where user_id = $1", [c2.ana]), 1, "sin confirmar no se tocó nada");

    const r = await restaurar(base, lista, "3");
    assert.equal(r.codigo, 0, r.stderr);
    assert.match(r.stderr, /1 cuentas volvieron a borrarse/);
    for (const [tabla, columna] of [["profiles", "user_id"], ["agent_keys", "user_id"], ["connections", "user_id"], ["memberships", "user_id"]] as const) assert.equal(await hay(base, `${tabla} where ${columna} = $1`, [c2.ana]), 0, tabla);
    assert.equal(await hay(base, "workspaces where id = $1", [c2.solo]), 0, "el espacio que era solo suyo");
    assert.equal(await hay(base, "workspaces where kind = 'personal' and owner_id = $1", [c2.ana]), 0);
    assert.equal(await hay(base, "records where id = $1 and created_by = '00000000-0000-0000-0000-00000000de1e'", [c2.ficha]), 1, "su ficha en Club sigue, sin su nombre");
    assert.equal(await hay(base, "ledger where actor_user_id = $1 or after::text like '%' || $1 || '%'", [c2.ana]), 0);
    assert.equal(await hay(base, "ledger where workspace_id = $1 and action = 'delete_account'", [c2.club]), 1, "Club tiene su constancia");
    assert.equal(await hay(base, "purges where kind = 'persona' and target_id = $1", [c2.ana]), 1);
    assert.equal(await hay(base, "profiles where user_id = $1", [c2.beto]), 1, "Beto y su personal siguen");
    // restaurar dos veces no rompe nada
    assert.equal((await restaurar(base, lista, "0")).codigo, 0);
  }
});

test("el cuerpo de app.purge_person_data es el mismo en la migración 0019 y en infra/purgas.sql", async () => {
  const cuerpo = (t: string) => t.split("-- >>> cuerpo\n")[1]!.split("-- <<< cuerpo")[0]!.trim();
  const migracion = await readFile(join(raiz, "packages", "db", "migrations", "0019_cuenta_y_privacidad.sql"), "utf8");
  const purgas = await readFile(join(raiz, "infra", "purgas.sql"), "utf8");
  // en purgas.sql el cuerpo va con las mismas marcas pegadas por quien lo mantiene: aquí se busca el texto de la función
  const funcion = (t: string) => {
    const desde = t.indexOf("create or replace function app.purge_person_data");
    return t.slice(desde, t.indexOf("end $$;", desde) + 7);
  };
  assert.equal(funcion(purgas), funcion(migracion));
  assert.ok(cuerpo(migracion).includes("create or replace function app.purge_person_data"));
});
