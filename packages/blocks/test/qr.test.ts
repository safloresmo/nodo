import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { capacidad, qrMatriz } from "../src/index.ts";

// Los vectores salen de libqrencode 4.1.1 (qrencode -l M -8): un código completo y los hashes de los demás.
const NODO = `XXXXXXX....X..XXXXXXX
X.....X.X.X.X.X.....X
X.XXX.X...XXX.X.XXX.X
X.XXX.X..XXX..X.XXX.X
X.XXX.X.XXXXX.X.XXX.X
X.....X...XX..X.....X
XXXXXXX.X.X.X.XXXXXXX
.....................
X.X.X.X...X.X...X..X.
X.X.....XXXX.X.X..XXX
..X.X.XX..XX.XXX.X.XX
.X.X.X.XXX.XXX.XX..XX
XXX..XX....X.XXX...X.
........XXX...X....XX
XXXXXXX.....X...X.XXX
X.....X.......X....X.
X.XXX.X.XXX.X.X.X..XX
X.XXX.X....X.X.X..XX.
X.XXX.X.XXXX.XXX.X..X
X.....X...XXXX.XXX.X.
XXXXXXX.X..X.XXX..XXX`;

const imprimir = (m: boolean[][]) => m.map((f) => f.map((o) => (o ? "##" : "  ")).join("")).join("\n");
const relleno = (v: number, n: number) => Array.from({ length: n }, (_, i) => String.fromCharCode(97 + ((i * 7 + v) % 26))).join("");

test("«nodo» da el código de la versión 1 de libqrencode, módulo a módulo", () => {
  assert.equal(qrMatriz("nodo", 0).map((f) => f.map((o) => (o ? "X" : ".")).join("")).join("\n"), NODO);
});

test("enlaces reales coinciden con libqrencode", () => {
  const casos: [string, number, string][] = [
    ["https://nodo.example.com/w/nodo_w_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcd.json", 6, "b4fa0f4ff283b7328c511d0daaf2ad52e233727491bfe644f697b5a6d7732253"],
    ["https://nodo.ejemplo.test/w/nodo_w_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcd.ics?x=ñ", 3, "6fce0b38fcb2fb23302e52d45bf3a5a54bb6165037082c6aa165bb2300d3a718"],
  ];
  for (const [texto, mascara, hash] of casos) assert.equal(createHash("sha256").update(imprimir(qrMatriz(texto, mascara))).digest("hex"), hash, texto);
});

// versión, máscara que eligió libqrencode (desempata distinto) y hash de su código con ese texto lleno
const LLENOS: [number, number, string][] = [
  [1, 2, "4da3a98bea39c6e16c43e9cce39434d54efd346cbe5b74776cc0b1e11d0f52a9"],
  [2, 2, "44b86c8fa1631cc51c93722c0904aca7c4598712ca5aecba75abbd8a892df277"],
  [3, 2, "c4978e342d4a8a322b99fdda4c2f57bf2684b156eff82201da033598858434c1"],
  [4, 2, "a8ed455addff7beb8ec84591caed1280e3bdeb70fe633ea5f131e78a21135c29"],
  [5, 2, "c1f39d0bbc66e0db0d989e95f1fb65c0816b9b2b87248eb7db3157182380e487"],
  [6, 2, "c9c64aa3254ec3967f7eb95a788ecac3587bb1a4af1000d756b209d6c0ec8923"],
  [7, 2, "0a03808005586fac6d879829db9bd6820c4c043a81df185d3e6b1ffea7d843f5"],
  [8, 5, "4075b7ff58d893000b209d1ca5261191b663524d433130b9f744b399ba3be52e"],
  [9, 2, "4e36dce5e05c67c3dbf77554963f87d6f9eddd2b71747c6d241745e34ed388d5"],
  [10, 2, "260e78a3ace9369da7f3984f866e6ca16388a4de30ba0e47a74c576a5882e110"],
  [11, 2, "a03699663be8f83e1341946dfd94142d6e39bd3616945e15ae0857c2ae2aa546"],
  [12, 2, "e99e758f1cc98595ddaf185476c0405dddf7d8a397671b31ee6af9d4a7a76e4f"],
  [13, 2, "72ef5124fa50b1ad06adb22b1e6e9e4605864bfc849848d593a154ba4c52ac43"],
  [14, 2, "d4917656c8f12bbddb9bb534f9968e8946e14f90056b7aa9b6f6d3a51780058b"],
  [15, 2, "1c250686e7641404ee9ae49e6932936fb7e2601706b0ea3ba7c492061921baa5"],
];

test("cada versión llena al tope (con su corrección por bloques) coincide con libqrencode", () => {
  for (const [v, mascara, hash] of LLENOS) {
    const m = qrMatriz(relleno(v, capacidad(v)), mascara);
    assert.equal(m.length, v * 4 + 17);
    assert.equal(createHash("sha256").update(imprimir(m)).digest("hex"), hash, `versión ${v}`);
  }
});

test("sin forzar la máscara el código cambia de máscara pero no de tamaño", () => {
  const automatica = qrMatriz("nodo");
  assert.notDeepEqual(automatica, qrMatriz("nodo", 0), "la norma puntúa distinto que libqrencode, por eso se fuerza arriba");
  assert.equal(automatica.length, 21);
});

test("las capacidades del nivel M son las de la norma y un byte más sube de versión", () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15].map(capacidad), [14, 26, 42, 62, 84, 106, 122, 152, 180, 213, 251, 287, 331, 362, 412]);
  assert.equal(qrMatriz("a".repeat(14)).length, 21);
  assert.equal(qrMatriz("a".repeat(15)).length, 25);
  assert.throws(() => qrMatriz("a".repeat(413)), RangeError);
});

let hayZbar = true;
try {
  execFileSync("zbarimg", ["--version"], { stdio: "ignore" });
} catch {
  hayZbar = false;
}
test("un lector independiente (zbarimg) decodifica todas las versiones, también las que eligen otra máscara", { skip: !hayZbar && "zbarimg no está instalado" }, () => {
  for (let v = 1; v <= 15; v++)
    for (const n of [capacidad(v), capacidad(v) - 7, 5]) {
      if (n < 1) continue;
      const texto = relleno(v, n);
      const m = qrMatriz(texto);
      const z = 4, k = 6, N = m.length + 2 * z;
      const filas = Array.from({ length: N * k }, (_, y) => Array.from({ length: N * k }, (_, x) => (m[Math.floor(y / k) - z]?.[Math.floor(x / k) - z] ? "1" : "0")).join(""));
      const archivo = join(process.env.TMPDIR ?? tmpdir(), `qr-${process.pid}.pbm`);
      writeFileSync(archivo, `P1\n${N * k} ${N * k}\n${filas.join("\n")}\n`);
      assert.equal(execFileSync("zbarimg", ["-q", "--raw", archivo]).toString().trim(), texto, `versión ${v}, ${n} bytes`);
    }
});
