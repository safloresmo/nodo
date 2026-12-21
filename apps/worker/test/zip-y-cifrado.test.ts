import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { test } from "node:test";
import { promisify } from "node:util";
import { cifrarArchivo, descifrarArchivo } from "../src/cifrado.ts";
import { ZipEnFlujo } from "../src/zip.ts";
import { leerZip } from "./leer-zip.ts";

const correr = promisify(execFile);

async function zipEnMemoria(armar: (z: ZipEnFlujo) => Promise<void>): Promise<Buffer> {
  const trozos: Buffer[] = [];
  const salida = new Writable({ write: (c, _e, cb) => (trozos.push(c), cb()) });
  const zip = new ZipEnFlujo(salida);
  await armar(zip);
  await zip.cerrar();
  salida.end();
  return Buffer.concat(trozos);
}

test("un zip con varios archivos se lee de vuelta con su contenido, nombres con acentos y archivos vacíos", async () => {
  const grande = randomBytes(300_000);
  const zip = await zipEnMemoria(async (z) => {
    await z.archivo("LEEME.md", async (w) => w("# Tus datos\n"));
    await z.archivo("espacios/personal-ab12cd34/áreas/diario ñ.json", async (w) => {
      await w('{"a":');
      await w(new Uint8Array(Buffer.from("1}")));
    });
    await z.archivo("vacio.csv", async () => {});
    await z.archivo("grande.bin", async (w) => {
      for (let i = 0; i < grande.length; i += 65_536) await w(grande.subarray(i, i + 65_536));
    });
    await z.archivo("repetido.txt", async (w) => w("hola ".repeat(100_000)));
  });
  const leidos = leerZip(zip);
  assert.deepEqual([...leidos.keys()], ["LEEME.md", "espacios/personal-ab12cd34/áreas/diario ñ.json", "vacio.csv", "grande.bin", "repetido.txt"]);
  assert.equal(leidos.get("LEEME.md")!.toString(), "# Tus datos\n");
  assert.equal(leidos.get("espacios/personal-ab12cd34/áreas/diario ñ.json")!.toString(), '{"a":1}');
  assert.equal(leidos.get("vacio.csv")!.length, 0);
  assert.ok(leidos.get("grande.bin")!.equals(grande));
  assert.equal(leidos.get("repetido.txt")!.length, 500_000);
  assert.ok(zip.length < 300_000 + 20_000, "lo repetido se comprime");
});

test("lo lee también una herramienta ajena (unzip) y comprueba los CRC", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nodo-zip-"));
  try {
    const salida = createWriteStream(join(dir, "x.zip"));
    const zip = new ZipEnFlujo(salida);
    await zip.archivo("a/b.json", async (w) => w('{"x": [1, 2, 3]}\n'));
    await zip.archivo("ñandú.csv", async (w) => w("hola,mundo\r\n".repeat(1000)));
    await zip.cerrar();
    await new Promise((r) => salida.end(r));
    const { stdout } = await correr("unzip", ["-t", join(dir, "x.zip")]);
    assert.match(stdout, /No errors detected/);
    const { stdout: texto } = await correr("unzip", ["-p", join(dir, "x.zip"), "a/b.json"]);
    assert.equal(texto, '{"x": [1, 2, 3]}\n');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("rechaza nombres que escapan de la carpeta y no admite archivos después de cerrar", async () => {
  await zipEnMemoria(async (z) => {
    for (const malo of ["", "/etc/passwd", "../fuera.txt", "a/../../b"]) await assert.rejects(z.archivo(malo, async () => {}), /nombre/, malo);
  });
  const z = new ZipEnFlujo(new Writable({ write: (_c, _e, cb) => cb() }));
  await z.cerrar();
  await assert.rejects(z.archivo("tarde.txt", async () => {}), /cerró/);
});

test("respeta la contrapresión: con una salida lenta no acumula lo que produce", async () => {
  let maximo = 0;
  let escrituras = 0;
  const lenta = new Writable({
    highWaterMark: 16 * 1024,
    write(_c, _e, cb) {
      escrituras++;
      setImmediate(cb);
    },
  });
  const zip = new ZipEnFlujo(lenta);
  await zip.archivo("mucho.bin", async (w) => {
    for (let i = 0; i < 400; i++) {
      await w(randomBytes(32 * 1024));
      maximo = Math.max(maximo, lenta.writableLength);
    }
  });
  await zip.cerrar();
  assert.ok(escrituras > 100);
  assert.ok(maximo <= 16 * 1024 * 8, `la salida llegó a tener ${maximo} bytes en espera`);
});

test("si la salida falla a la mitad, el zip lo dice en lugar de quedarse esperando", async () => {
  let n = 0;
  const rota = new Writable({
    highWaterMark: 1024,
    write(_c, _e, cb) {
      cb(++n > 3 ? new Error("disco lleno") : null);
    },
  });
  const zip = new ZipEnFlujo(rota);
  await assert.rejects(
    zip.archivo("a.bin", async (w) => {
      for (let i = 0; i < 100; i++) await w(randomBytes(64 * 1024));
    }),
    /disco lleno/,
  );
});

test("un archivo cifrado en flujo se abre con su clave y con ninguna otra, y no se deja alterar, recortar ni reordenar", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nodo-cifrado-"));
  try {
    const clave = randomBytes(32);
    const prefijo = randomBytes(4);
    for (const largo of [0, 1, 65_535, 65_536, 65_537, 300_000]) {
      const plano = randomBytes(largo);
      const archivo = join(dir, `f${largo}.nex`);
      await pipeline(Readable.from([plano]), cifrarArchivo(clave, prefijo), createWriteStream(archivo));
      const cifrado = await readFile(archivo);
      // con menos de 32 bytes la coincidencia puede ser casual (1 byte aparece al azar en el cifrado una de cada ocho veces)
      if (largo >= 32) assert.ok(!cifrado.includes(plano.subarray(0, 32)), "el texto plano no aparece");
      const abierto: Buffer[] = [];
      await pipeline(createReadStream(archivo), descifrarArchivo(clave), new Writable({ write: (c, _e, cb) => (abierto.push(c), cb()) }));
      assert.ok(Buffer.concat(abierto).equals(plano), `largo ${largo}`);
    }
    const archivo = join(dir, "f300000.nex");
    const cifrado = await readFile(archivo);
    const abrir = (b: Buffer, k = clave) => pipeline(Readable.from([b]), descifrarArchivo(k), new Writable({ write: (_c, _e, cb) => cb() }));
    await assert.rejects(abrir(cifrado, randomBytes(32)), "otra clave");
    const alterado = Buffer.from(cifrado);
    alterado[100] = alterado[100]! ^ 1;
    await assert.rejects(abrir(alterado), "un bit cambiado");
    await assert.rejects(abrir(cifrado.subarray(0, cifrado.length - 20)), "recortado");
    // quitar el último bloque entero: el anterior no está marcado como final y no abre
    const primero = 8 + 4 + 65_536 + 16;
    await assert.rejects(abrir(cifrado.subarray(0, primero * 2)), "sin su final");
    // dos bloques intercambiados
    const b1 = cifrado.subarray(8, 8 + 4 + 65_536 + 16);
    const b2 = cifrado.subarray(8 + 4 + 65_536 + 16, 8 + 2 * (4 + 65_536 + 16));
    await assert.rejects(abrir(Buffer.concat([cifrado.subarray(0, 8), b2, b1, cifrado.subarray(8 + 2 * (4 + 65_536 + 16))])), "reordenado");
    await assert.rejects(abrir(Buffer.from("no es un archivo de Nodo")), "otro formato");
    assert.ok((await stat(archivo)).size > 300_000);
    await writeFile(join(dir, "nada"), "");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
