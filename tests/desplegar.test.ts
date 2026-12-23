import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, beforeEach, test } from "node:test";

// Ensayo de infra/desplegar.sh sin servidor: los guiones y el rsync de verdad sobre una copia pequeña del proyecto y carpetas
// temporales. ssh corre aquí mismo; sudo, systemd, npm y curl son de mentira y dejan anotado lo que se les pidió.
const infra = join(import.meta.dirname, "..", "infra");
const raices: string[] = [];
let raiz: string, repo: string, bin: string, opt: string, nodo: string, versiones: string;
let segundo = 0;

const orden = (nombre: string, cuerpo: string) => {
  writeFileSync(join(bin, nombre), `#!/usr/bin/env bash\n${cuerpo}\n`);
  chmodSync(join(bin, nombre), 0o755);
};
const escribir = (ruta: string, texto: string) => {
  mkdirSync(join(ruta, ".."), { recursive: true });
  writeFileSync(ruta, texto);
};
const lee = (ruta: string) => readFileSync(ruta, "utf8");
const lista = () => (existsSync(versiones) ? readdirSync(versiones).sort() : []);
const anotado = () => (existsSync(join(raiz, "diario")) ? lee(join(raiz, "diario")) : "");

function desplegar(args: string[] = [], entorno: Record<string, string> = {}) {
  rmSync(join(raiz, "diario"), { force: true });
  segundo++;
  const r = spawnSync("bash", [join(repo, "infra/desplegar.sh"), "yo@servidor", ...args], { encoding: "utf8", env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, RAIZ: raiz, NODO_RAIZ: opt, SEGUNDO: String(segundo).padStart(2, "0"), ...entorno } });
  return { codigo: r.status, salida: r.stdout + r.stderr };
}
const publicar = (texto: string, entorno?: Record<string, string>) => {
  escribir(join(repo, "app.txt"), texto);
  return desplegar([], entorno);
};
const sirve = () => lee(join(nodo, "app.txt"));

beforeEach(() => {
  raiz = mkdtempSync(join(tmpdir(), "nodo-desplegar-"));
  raices.push(raiz);
  [repo, bin, opt] = [join(raiz, "repo"), join(raiz, "bin"), join(raiz, "opt")];
  [nodo, versiones] = [join(opt, "nodo"), join(opt, "nodo-versiones")];
  mkdirSync(bin);
  for (const f of ["desplegar.sh", "version.sh"]) escribir(join(repo, "infra", f), lee(join(infra, f)));
  escribir(join(repo, "infra/respaldo.sh"), "x");
  escribir(join(repo, "igual.txt"), "no cambia");
  escribir(join(repo, ".oculta/secreto"), "x");
  escribir(join(repo, "node_modules/local"), "x");
  // el servidor de hoy: /opt/nodo es una carpeta de verdad
  escribir(join(nodo, "app.txt"), "v0");
  escribir(join(nodo, "infra/respaldo.sh"), "x");
  escribir(join(nodo, "node_modules/instalado"), "v0");
  escribir(join(nodo, "igual.txt"), "no cambia");
  // rsync lo llama con «-l usuario servidor»; el guion, con «usuario@servidor»
  orden("ssh", '[[ $1 != -l ]] || shift 2; shift; exec bash -c "$*"');
  orden("sudo", 'exec "$@"');
  orden("git", "echo abc1234");
  orden("date", 'echo "20260101T0000${SEGUNDO}Z"');
  orden("npm", '[[ $1 == run ]] && exit; [[ -z ${FALLA_NPM:-} ]] || { echo "npm roto" >&2; exit 1; }; mkdir -p node_modules && echo nuevo > node_modules/instalado');
  orden("systemctl", 'echo "systemctl $* con $(cat "$NODO_RAIZ/nodo/app.txt" 2>/dev/null)" >> "$RAIZ/diario"; [[ "$1" != start || -z ${FALLA_RESPALDO:-} ]]');
  orden("systemd-run", 'echo "systemd-run $* con $(cat "$NODO_RAIZ/nodo/app.txt" 2>/dev/null)" >> "$RAIZ/diario"; [[ -z ${FALLA_MIGRAR:-} ]]');
  orden("curl", '[[ -z ${FALLA_ESTADO:-} ]] && echo "{ok}"');
  orden("sleep", "");
});
after(() => raices.forEach((r) => rmSync(r, { recursive: true, force: true })));

test("la primera vez convierte la carpeta en enlace sin perder nada, y se vuelve atrás con una orden", () => {
  const r = publicar("v1");
  assert.equal(r.codigo, 0, r.salida);
  assert.ok(lstatSync(nodo).isSymbolicLink());
  assert.equal(sirve(), "v1");
  assert.deepEqual(lista(), ["0-original-20260101T000001Z-abc1234", "20260101T000001Z-abc1234"]);
  const original = join(versiones, lista()[0]!);
  assert.deepEqual([lee(join(original, "app.txt")), lee(join(original, "node_modules/instalado"))], ["v0", "v0"], "la carpeta de antes, entera");
  // ni las carpetas ocultas ni los módulos de esta máquina viajan; lo que no cambió es un enlace duro
  assert.ok(!existsSync(join(nodo, ".oculta")) && !existsSync(join(nodo, "node_modules/local")));
  assert.equal(statSync(join(nodo, "igual.txt")).ino, statSync(join(original, "igual.txt")).ino);
  // respaldo y migración con la versión de antes sirviendo; el reinicio, ya con la nueva
  const pasos = anotado().trim().split("\n");
  assert.match(pasos[0]!, /^systemctl start nodo-respaldo con v0$/);
  assert.match(pasos[1]!, /^systemd-run .*-p User=postgres -p EnvironmentFile=\/etc\/nodo\/env .*20260101T000001Z-abc1234 .*apps\/api\/migrar\.ts con v0$/);
  assert.match(pasos[2]!, /^systemctl restart nodo con v1$/);
  assert.equal(pasos.length, 3);

  const v = desplegar(["--volver"]);
  assert.equal(v.codigo, 0, v.salida);
  assert.equal(sirve(), "v0");
  assert.match(anotado(), /^systemctl restart nodo con v0\n$/, "volver no toca la base");
  assert.equal(desplegar(["--volver"]).codigo, 1, "no hay nada más atrás");
  assert.equal(sirve(), "v0");
  // y se puede publicar otra vez: la versión que se dejó atrás se quita
  assert.equal(publicar("v2").codigo, 0);
  assert.equal(sirve(), "v2");
  assert.equal(lista().length, 2);
});

for (const [paso, falla] of [["la instalación", "FALLA_NPM"], ["el respaldo", "FALLA_RESPALDO"], ["la migración", "FALLA_MIGRAR"]] as const) {
  test(`si falla ${paso}, sigue la versión de antes sin reiniciar, la primera vez y las siguientes`, () => {
    const r = publicar("rota", { [falla]: "1" });
    assert.equal(r.codigo, 1, r.salida);
    assert.match(r.salida, /NO se publicó/);
    assert.ok(!lstatSync(nodo).isSymbolicLink(), "ni siquiera se convirtió la carpeta");
    assert.deepEqual([sirve(), lee(join(nodo, "node_modules/instalado")), lista()], ["v0", "v0", []]);
    assert.doesNotMatch(anotado(), /restart/);

    assert.equal(publicar("v1").codigo, 0);
    const [antes, enlace] = [lista(), readlinkSync(nodo)];
    assert.equal(publicar("rota", { [falla]: "1" }).codigo, 1);
    assert.deepEqual([sirve(), lista(), readlinkSync(nodo)], ["v1", antes, enlace]);
    assert.doesNotMatch(anotado(), /restart/);
  });
}

test("conserva la que sirve y las 2 anteriores, y volver atrás va de una en una", () => {
  for (const v of ["v1", "v2", "v3", "v4"]) assert.equal(publicar(v).codigo, 0);
  assert.deepEqual(lista().map((v) => lee(join(versiones, v, "app.txt"))), ["v2", "v3", "v4"]);
  for (const v of ["v3", "v2"]) {
    assert.equal(desplegar(["--volver"]).codigo, 0);
    assert.equal(sirve(), v);
  }
  assert.equal(desplegar(["--volver"]).codigo, 1);
});

test("si la nueva no responde lo dice y falla; volver atrás no elige una copia que quedó a medias", () => {
  publicar("v1");
  mkdirSync(join(versiones, "20260101T000001Z-zzz-a-medias"));
  const r = publicar("muerta", { FALLA_ESTADO: "1" });
  assert.equal(r.codigo, 1);
  assert.match(r.salida, /no responde bien[\s\S]*--volver/);
  assert.equal(desplegar(["--volver"]).codigo, 0);
  assert.equal(sirve(), "v1");
});

test("en una máquina nueva, sin /opt/nodo o con la carpeta vacía, publica sin pedir un respaldo que no existe", () => {
  for (const vacia of [false, true]) {
    rmSync(opt, { recursive: true, force: true });
    mkdirSync(vacia ? nodo : opt, { recursive: true });
    const r = publicar("v1");
    assert.equal(r.codigo, 0, r.salida);
    assert.equal(sirve(), "v1");
    assert.doesNotMatch(anotado(), /nodo-respaldo/);
    assert.ok(realpathSync(nodo).startsWith(realpathSync(versiones)));
  }
});

test("una orden que no existe no publica nada, y volver sin haber publicado lo dice", () => {
  const v = desplegar(["--volver"]);
  assert.deepEqual([v.codigo, /no hay una versión anterior/.test(v.salida)], [1, true]);
  assert.equal(desplegar(["--vover"]).codigo, 2);
  assert.equal(sirve(), "v0");
  assert.deepEqual(lista(), []);
});
