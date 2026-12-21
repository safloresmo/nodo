import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { crearCola, estadoDeTrabajos } from "../src/cola.ts";

let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
const ENDPOINT = (n: string) => `https://fcm.googleapis.com/fcm/send/${n}`;
const P256DH = "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4";
const AUTH = "BTBZMqHH6r4Tts7J_aSIgg";

const sql = async <T = any>(texto: string, args: unknown[] = []): Promise<T[]> => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, args)).rows;
  } finally {
    await admin.end();
  }
};
const encolar = (quien: Actor, kind: string, key: string) => sql("insert into jobs (kind, user_id, key) values ($1, $2, $3) returning id", [kind, quien.userId, key]).then((r) => r[0].id as string);
const estado = async (id: string) => (await sql("select state, attempts, run_at, last_error from jobs where id = $1", [id]))[0];
const reloj = (inicio: string) => {
  let ahora = new Date(inicio);
  const f = () => new Date(ahora);
  f.avanzar = (segundos: number) => (ahora = new Date(ahora.getTime() + segundos * 1000));
  return f;
};

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  await withActor(pool, null, async (tx) => {
    for (const [a, n] of [[ana, "ana"], [beto, "beto"]] as const) await tx.query("select app.register_user($1, $2, $2)", [a.userId, n]);
  });
  await sql("create table ejecuciones (job uuid not null, pid int not null)");
  await sql("grant insert on ejecuciones to nodo_app");
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("dos procesos a la vez hacen cada trabajo una sola vez", async () => {
  const N = 60;
  // el reparto da a cada persona a lo más dos trabajos en curso: para que dos procesos trabajen a la vez hacen falta varias personas
  const personas: Actor[] = [ana, beto, ...Array.from({ length: 4 }, () => ({ userId: randomUUID() }))];
  await withActor(pool, null, async (tx) => {
    for (const p of personas.slice(2)) await tx.query("select app.register_user($1, $2, $2)", [p.userId, `p${p.userId.slice(0, 8)}`]);
  });
  for (let i = 0; i < N; i++) await encolar(personas[i % personas.length]!, "contar", `k${i}`);
  const arrancar = Date.now() + 2500;
  const hijo = () =>
    new Promise<number>((resolve, reject) => {
      const p = spawn(process.execPath, [new URL("./proceso.ts", import.meta.url).pathname], { env: { ...process.env, URL_APP: base.appUrl, ARRANCAR_A: String(arrancar) }, stdio: ["ignore", "inherit", "inherit"] });
      p.on("exit", (codigo) => (codigo === 0 ? resolve(p.pid!) : reject(new Error(`salió con ${codigo}`))));
    });
  await Promise.all([hijo(), hijo()]);
  const filas = await sql("select job, pid from ejecuciones");
  assert.equal(filas.length, N, "ni de más ni de menos");
  assert.equal(new Set(filas.map((f) => f.job)).size, N, "ningún trabajo se hizo dos veces");
  assert.equal(new Set(filas.map((f) => f.pid)).size, 2, "los dos procesos trabajaron");
  assert.equal((await sql("select count(*)::int as n from jobs where kind = 'contar' and state = 'done'"))[0].n, N);
});

test("un fallo se reintenta con espera creciente y, agotados los intentos, queda como fallido sin reintentarse más", async () => {
  const ahora = reloj(new Date(Date.now() + 5000).toISOString());
  let llamadas = 0;
  const cola = crearCola({ pool, reloj: ahora, manejadores: { flojo: async () => { llamadas++; throw new Error("el servicio no contesta"); } } });
  const id = await encolar(ana, "flojo", "a");
  const antes = console.error;
  console.error = () => {};
  try {
    assert.deepEqual(await cola.procesar(), { hechos: 0, fallidos: 1 });
    assert.equal((await estado(id)).state, "pending");
    assert.deepEqual(await cola.procesar(), { hechos: 0, fallidos: 0 }, "aún no toca");
    ahora.avanzar(61); // espera de 1 minuto
    assert.equal((await cola.procesar()).fallidos, 1);
    ahora.avanzar(4 * 60); // 5 minutos desde el segundo fallo: todavía no
    assert.equal((await cola.procesar()).fallidos, 0);
    ahora.avanzar(61);
    assert.equal((await cola.procesar()).fallidos, 1);
    ahora.avanzar(25 * 60 + 1); // 25 minutos tras el tercero
    assert.equal((await cola.procesar()).fallidos, 1);
  } finally {
    console.error = antes;
  }
  const fin = await estado(id);
  assert.equal(fin.state, "failed");
  assert.equal(fin.attempts, 4);
  assert.match(fin.last_error, /el servicio no contesta/);
  ahora.avanzar(86_400);
  assert.deepEqual(await cola.procesar(), { hechos: 0, fallidos: 0 });
  assert.equal(llamadas, 4);
  assert.deepEqual(await estadoDeTrabajos(pool), { pendientes: 0, fallidos: 1 });
});

test("un trabajo que falla una vez y luego sale bien queda hecho", async () => {
  const ahora = reloj(new Date(Date.now() + 5000).toISOString());
  let n = 0;
  const cola = crearCola({ pool, reloj: ahora, manejadores: { raro: async () => { if (++n === 1) throw new Error("una vez"); } } });
  const id = await encolar(ana, "raro", "a");
  const antes = console.error;
  console.error = () => {};
  await cola.procesar();
  console.error = antes;
  ahora.avanzar(61);
  assert.deepEqual(await cola.procesar(), { hechos: 1, fallidos: 0 });
  assert.deepEqual({ ...(await estado(id)) }, { ...(await estado(id)), state: "done", attempts: 2, last_error: null });
});

test("un proceso que muere a media ejecución suelta el trabajo al vencer su arrendamiento, y el intento viejo ya no lo cierra", async () => {
  const ahora = reloj(new Date(Date.now() + 5000).toISOString());
  const hechos: string[] = [];
  const cola = crearCola({ pool, reloj: ahora, arrendamientoMs: 300_000, manejadores: { largo: async (t) => { hechos.push(`${t.key}:${t.intento}`); } } });
  const id = await encolar(ana, "largo", "a");
  // el proceso que murió: tomó el trabajo y no volvió
  const tomar = () => withActor(pool, null, (tx) => tx.query("select * from app.claim_jobs($1, 5, '300 seconds', array['largo'])", [ahora()]));
  assert.equal((await tomar()).rowCount, 1);
  assert.equal((await estado(id)).state, "running");
  ahora.avanzar(299);
  assert.deepEqual(await cola.procesar(), { hechos: 0, fallidos: 0 }, "sigue arrendado");
  ahora.avanzar(2);
  assert.deepEqual(await cola.procesar(), { hechos: 1, fallidos: 0 });
  assert.deepEqual(hechos, ["a:2"], "lo recoge otro proceso como segundo intento");
  const tarde = await withActor(pool, null, (tx) => tx.query("select app.finish_job($1, 1, $2) as ok", [id, ahora()]));
  assert.equal(tarde.rows[0].ok, false, "el intento viejo no puede cerrar nada");
  assert.equal((await estado(id)).state, "done");
});

test("un trabajo que se interrumpe en todos sus intentos queda como fallido", async () => {
  const ahora = reloj(new Date(Date.now() + 5000).toISOString());
  const cola = crearCola({ pool, reloj: ahora, manejadores: { interrumpido: async () => {} } });
  const id = await encolar(ana, "interrumpido", "a");
  for (let i = 0; i < 4; i++) {
    assert.equal((await withActor(pool, null, (tx) => tx.query("select * from app.claim_jobs($1, 5, '60 seconds', array['interrumpido'])", [ahora()]))).rowCount, 1);
    ahora.avanzar(61);
  }
  assert.deepEqual(await cola.procesar(), { hechos: 0, fallidos: 0 });
  assert.equal((await estado(id)).state, "failed");
});

test("cada trabajo corre con la identidad de su persona y no ve a nadie más", async () => {
  for (const [quien, n] of [[ana, "ana"], [beto, "beto"]] as const) {
    await sql("insert into push_subscriptions (user_id, endpoint, p256dh, auth) values ($1, $2, $3, $4)", [quien.userId, ENDPOINT(n), P256DH, AUTH]);
  }
  await encolar(ana, "quien", "a");
  await encolar(beto, "quien", "b");
  const vistos: Record<string, { yo: string; dispositivos: string[]; trabajos: number }> = {};
  const cola = crearCola({
    pool,
    manejadores: {
      quien: (t) =>
        t.actuar(async (tx) => {
          vistos[t.key] = {
            yo: (await tx.query("select app.user_id() as yo")).rows[0].yo,
            dispositivos: (await tx.query("select endpoint from push_subscriptions order by endpoint")).rows.map((r) => r.endpoint),
            trabajos: (await tx.query("select count(*)::int as n from jobs where kind = 'quien'")).rows[0].n,
          };
        }),
    },
  });
  assert.equal((await cola.procesar()).hechos, 2);
  assert.deepEqual(vistos.a, { yo: ana.userId, dispositivos: [ENDPOINT("ana")], trabajos: 1 });
  assert.deepEqual(vistos.b, { yo: beto.userId, dispositivos: [ENDPOINT("beto")], trabajos: 1 });
});

test("las funciones de trabajos se niegan con una persona puesta, y una persona solo ve y pide lo suyo", async () => {
  for (const consulta of ["select * from app.due_notifications(now())", "select app.schedule_jobs(now())", "select * from app.claim_jobs(now(), 5, '60 seconds', array['x'])", "select * from app.job_stats()", "select app.prune_jobs(now())"]) {
    await assert.rejects(withActor(pool, ana, (tx) => tx.query(consulta)), /solo el proceso de trabajos/, consulta);
  }
  const propios = await withActor(pool, ana, (tx) => tx.query("select distinct user_id from jobs"));
  assert.deepEqual(propios.rows.map((r) => r.user_id), [ana.userId]);
  await assert.rejects(withActor(pool, ana, (tx) => tx.query("insert into jobs (kind, user_id, key) values ('resumen', $1, 'x')", [ana.userId])), /row-level security/);
  await assert.rejects(withActor(pool, ana, (tx) => tx.query("insert into jobs (kind, user_id, key) values ('prueba', $1, 'x')", [beto.userId])), /row-level security/);
  await assert.rejects(withActor(pool, ana, (tx) => tx.query("update jobs set state = 'done'")), /permission denied/);
  await withActor(pool, ana, (tx) => tx.query("insert into jobs (kind, user_id, key) values ('prueba', $1, 'prueba:mia')", [ana.userId]));
  const conLlave = await sql("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'k', 'llave', $2, 'nodo_xxxxx') returning id", [ana.userId, randomUUID()]);
  const agente = { userId: ana.userId, keyId: conLlave[0].id as string };
  assert.equal((await withActor(pool, agente, (tx) => tx.query("select * from jobs"))).rowCount, 0, "una llave de agente no ve los trabajos");
  assert.equal((await withActor(pool, agente, (tx) => tx.query("select * from push_subscriptions"))).rowCount, 0, "ni los dispositivos");
});

test("un proceso solo toma los tipos de trabajo que sabe hacer; uno desconocido se reporta sin tumbar nada", async () => {
  const id = await encolar(ana, "extranjero", "a");
  const cola = crearCola({ pool, manejadores: { otro: async () => {} } });
  assert.deepEqual(await cola.procesar(), { hechos: 0, fallidos: 0 });
  assert.equal((await estado(id)).state, "pending");
});

test("el bucle trabaja solo, se apaga con orden y no toma nada después", async () => {
  const hechos: string[] = [];
  let terminar!: () => void;
  const largo = new Promise<void>((r) => (terminar = r));
  const cola = crearCola({
    pool,
    cadaMs: 20,
    programarCadaMs: 3_600_000,
    manejadores: {
      auto: async (t) => { hechos.push(t.key); },
      lento: async (t) => { hechos.push(`${t.key}:inicio`); await largo; hechos.push(`${t.key}:fin`); },
    },
  });
  const a = await encolar(ana, "auto", "a");
  cola.iniciar();
  for (let i = 0; i < 100 && (await estado(a)).state !== "done"; i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal((await estado(a)).state, "done");
  const l = await encolar(ana, "lento", "l");
  for (let i = 0; i < 100 && !hechos.includes("l:inicio"); i++) await new Promise((r) => setTimeout(r, 20));
  const apagado = cola.detener(5000);
  setTimeout(terminar, 100);
  await apagado;
  assert.ok(hechos.includes("l:fin"), "esperó al trabajo en curso");
  assert.equal((await estado(l)).state, "done");
  const b = await encolar(ana, "auto", "b");
  await new Promise((r) => setTimeout(r, 120));
  assert.equal((await estado(b)).state, "pending", "apagada, ya no toma nada");
});

test("si la base no contesta el bucle no tumba el proceso: avisa y espera", async (t) => {
  const registros: string[] = [];
  t.mock.method(console, "error", (m: string) => registros.push(m));
  const rota = { connect: () => Promise.reject(new Error("sin base")) } as unknown as Pool;
  const cola = crearCola({ pool: rota, cadaMs: 10, manejadores: { x: async () => {} } });
  cola.iniciar();
  await new Promise((r) => setTimeout(r, 100));
  await cola.detener();
  assert.ok(registros.some((m) => /sin base/.test(m)));
});

test("lo terminado se poda a la semana y lo fallido al mes; /estado solo cuenta", async () => {
  const hoy = new Date();
  const dia = (n: number) => new Date(hoy.getTime() - n * 86_400_000);
  const viejo = await encolar(ana, "poda", "hecho-viejo");
  const nuevo = await encolar(ana, "poda", "hecho-nuevo");
  const roto = await encolar(ana, "poda", "roto-reciente");
  await sql("update jobs set state = 'done', finished_at = $2 where id = $1", [viejo, dia(8)]);
  await sql("update jobs set state = 'done', finished_at = $2 where id = $1", [nuevo, dia(6)]);
  await sql("update jobs set state = 'failed', finished_at = $2 where id = $1", [roto, dia(20)]);
  await withActor(pool, null, (tx) => tx.query("select app.prune_jobs($1)", [hoy]));
  const quedan = (await sql("select id from jobs where kind = 'poda'")).map((r) => r.id);
  assert.deepEqual(quedan.sort(), [nuevo, roto].sort());
  const cuentas = await estadoDeTrabajos(pool);
  assert.deepEqual(Object.keys(cuentas).sort(), ["fallidos", "pendientes"]);
  assert.ok(cuentas.fallidos >= 2);
});

test("el reparto es justo: una persona no llena la toma ni un tipo ocupa todos los turnos", async () => {
  await sql("delete from jobs");
  const tipos = "array['logo', 'resumen', 'prueba']";
  // beto tiene muchos logotipos y una prueba; ana, un logotipo y un resumen
  for (let i = 0; i < 30; i++) await encolar(beto, "logo", `logo:l${i}.ejemplo.com`);
  await encolar(ana, "logo", "logo:a.ejemplo.com");
  await encolar(ana, "resumen", "resumen:2026-12-14");
  await encolar(beto, "prueba", "p1");
  const toma = await sql(`select kind, user_id from app.claim_jobs(now(), 5, interval '5 minutes', ${tipos})`);
  const de = (u: Actor) => toma.filter((t) => t.user_id === u.userId);
  assert.ok(de(beto).length <= 2 && de(ana).length <= 2, "nadie pasa de dos en curso");
  assert.ok(toma.some((t) => t.kind === "prueba") && toma.some((t) => t.kind === "resumen"), "lo que no es logotipo no espera detrás de 30 logotipos");
  assert.equal(de(beto).filter((t) => t.kind === "logo").length, 1);
  // con dos en curso por persona, no se les da más hasta que terminen
  assert.equal((await sql(`select * from app.claim_jobs(now(), 5, interval '5 minutes', ${tipos})`)).length, 0);
  await sql("update jobs set state = 'done', locked_until = null where state = 'running'");
  const sigue = await sql(`select kind, user_id from app.claim_jobs(now(), 5, interval '5 minutes', ${tipos})`);
  assert.equal(sigue.length, 2, "beto con dos logotipos más; ana ya no tiene nada pendiente salvo su logotipo");
  await sql("delete from jobs");
  // un tipo no ocupa todos los turnos: con logotipos de tres personas y un resumen, el resumen entra aunque llegue último
  const otra: Actor = { userId: randomUUID() };
  await withActor(pool, null, (tx) => tx.query("select app.register_user($1, 'otra', 'Otra')", [otra.userId]));
  for (const [quien, n] of [[ana, 3], [beto, 3], [otra, 3]] as const) for (let i = 0; i < n; i++) await encolar(quien, "logo", `logo:${quien === ana ? "a" : quien === beto ? "b" : "c"}${i}.ejemplo.com`);
  await sql("update jobs set run_at = now() - interval '1 hour'");
  await encolar(otra, "resumen", "resumen:2026-12-15");
  const mezcla = await sql(`select kind from app.claim_jobs(now(), 5, interval '5 minutes', ${tipos})`);
  assert.ok(mezcla.some((t) => t.kind === "resumen"));
  await sql("delete from jobs");
});

test("tomas a la vez de muchas conexiones nunca entregan el mismo trabajo dos veces", async () => {
  await sql("delete from jobs");
  const gente: Actor[] = Array.from({ length: 12 }, () => ({ userId: randomUUID() }));
  await withActor(pool, null, async (tx) => {
    for (const p of gente) await tx.query("select app.register_user($1, $2, $2)", [p.userId, `h${p.userId.slice(0, 8)}`]);
  });
  const N = 240;
  for (let i = 0; i < N; i++) await sql("insert into jobs (kind, user_id, key) values ('contar', $1, $2)", [gente[i % gente.length]!.userId, `h${i}`]);
  const ancha = createPool(base.appUrl, 8);
  const tomados: string[] = [];
  try {
    // un trabajador que toma de uno en uno y termina de inmediato: las tomas de los demás se cruzan con sus confirmaciones
    const trabajador = async () => {
      for (;;) {
        const { rows } = await withActor(ancha, null, (tx) => tx.query("select * from app.claim_jobs(now(), 1, interval '5 minutes', array['contar'])"));
        if (!rows.length) {
          if (!(await sql("select 1 from jobs where state in ('pending', 'running') limit 1")).length) return;
          continue;
        }
        for (const r of rows) {
          tomados.push(r.id);
          await withActor(ancha, null, (tx) => tx.query("select app.finish_job($1, $2, now())", [r.id, r.attempts]));
        }
      }
    };
    await Promise.all(Array.from({ length: 8 }, trabajador));
  } finally {
    await ancha.end();
  }
  const veces = new Map<string, number>();
  for (const id of tomados) veces.set(id, (veces.get(id) ?? 0) + 1);
  assert.deepEqual([...veces].filter(([, n]) => n > 1), [], "ninguno se entregó dos veces");
  assert.equal(tomados.length, N);
  await sql("delete from jobs");
});

test("un trabajo que no termina se da por fallido a su plazo, y el motivo no trae datos", async () => {
  await sql("delete from jobs");
  const cola = crearCola({ pool, plazoMs: 150, manejadores: { colgado: () => new Promise(() => {}), datos: async () => { throw Object.assign(new Error('duplicate key "Renta 4500" en https://x.example/y?k=123456'), { name: "error" }); }, propio: async () => { throw new Error('no se pudo con "Luz" 123456 en https://x.example/y'); } } });
  const a = await encolar(ana, "colgado", "k");
  const b = await encolar(ana, "datos", "k");
  const c = await encolar(beto, "propio", "k");
  const antes = console.error;
  console.error = () => {};
  try {
    assert.equal((await cola.procesar()).fallidos, 3);
  } finally {
    console.error = antes;
  }
  assert.match((await estado(a)).last_error, /tiempo agotado/);
  assert.equal((await estado(b)).last_error, "error", "de un error ajeno solo va el nombre");
  const propio = (await estado(c)).last_error as string;
  assert.doesNotMatch(propio, /Luz|123456|https?:/);
  assert.ok(propio.length <= 120);
  await sql("delete from jobs");
});
