import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { ErrorDeAccion, accion } from "../src/lib/api.ts";
import { MENSAJE_DE_TOPE, type Reloj, cicloDeLectura, esTopeDeMinuto, mirar, programar, segundosDeRetryAfter } from "../src/lib/reintento.ts";

const flush = () => new Promise((r) => setImmediate(r));

function relojFalso(inicio = 0): Reloj & { avanzar(ms: number): void } {
  let ahora = inicio;
  const pendientes: { en: number; fn: () => void; vivo: boolean }[] = [];
  return {
    ahora: () => ahora,
    dentro(ms, fn) {
      const item = { en: ahora + ms, fn, vivo: true };
      pendientes.push(item);
      return () => {
        item.vivo = false;
      };
    },
    avanzar(ms) {
      const hasta = ahora + ms;
      for (;;) {
        const proximo = pendientes
          .filter((p) => p.vivo && p.en <= hasta)
          .sort((a, b) => a.en - b.en)[0];
        if (!proximo) break;
        ahora = proximo.en;
        proximo.vivo = false;
        proximo.fn();
      }
      ahora = hasta;
    },
  };
}

test("la escala espera 2, 5, 10 y 20 s y Retry-After solo alarga", () => {
  assert.deepEqual(programar(0, 1_000, null), { hechos: 1, hasta: 3_000 });
  assert.deepEqual(programar(0, 1_000, 1), { hechos: 1, hasta: 3_000 });
  assert.deepEqual(programar(1, 1_000, null), { hechos: 2, hasta: 6_000 });
  assert.deepEqual(programar(2, 1_000, null), { hechos: 3, hasta: 11_000 });
  assert.deepEqual(programar(3, 1_000, null), { hechos: 4, hasta: 21_000 });
  assert.equal(programar(4, 1_000, null), null);
  assert.deepEqual(programar(0, 1_000, 30), { hechos: 1, hasta: 31_000 });
});

test("Retry-After lee segundos o una fecha, e ignora el cero", () => {
  const ahora = Date.parse("2026-01-01T00:00:00Z");
  assert.equal(segundosDeRetryAfter("12", ahora), 12);
  assert.equal(segundosDeRetryAfter(" 30 ", ahora), 30);
  assert.equal(segundosDeRetryAfter("0", ahora), null);
  assert.equal(segundosDeRetryAfter("no-es-fecha", ahora), null);
  assert.equal(segundosDeRetryAfter(null, ahora), null);
  assert.equal(segundosDeRetryAfter("Thu, 01 Jan 2026 00:00:35 GMT", ahora), 35);
  assert.equal(segundosDeRetryAfter("Wed, 31 Dec 2025 23:59:00 GMT", ahora), null);
});

test("la cuenta atrás redondea hacia arriba y llega a cero al cumplirse", () => {
  const espera = { hechos: 1, hasta: 2_500 };
  assert.deepEqual(mirar(espera, 0), { segundos: 3, listo: false });
  assert.deepEqual(mirar(espera, 1_600), { segundos: 1, listo: false });
  assert.deepEqual(mirar(espera, 2_500), { segundos: 0, listo: true });
});

test("una lectura con tope se reintenta sola y respeta Retry-After", async () => {
  const reloj = relojFalso(0);
  const vistas: (number | null)[] = [];
  const intentos: number[] = [];
  let topes = 0;
  let exito: string | undefined;
  const ciclo = cicloDeLectura({
    reloj,
    pedir: (intento) => {
      intentos.push(intento);
      if (topes < 2) {
        topes += 1;
        throw new Error("tope");
      }
      return "listo";
    },
    esTope: () => (topes === 1 ? 1 : 30),
    alEspera: (s) => vistas.push(s),
    alExito: (datos) => {
      exito = datos;
    },
    alFallo: () => {
      throw new Error("no debía rendirse");
    },
  });
  await flush();
  assert.deepEqual(intentos, [0]);
  assert.equal(vistas[0], null);
  assert.equal(vistas.at(-1), 2);
  reloj.avanzar(2_000);
  await flush();
  assert.deepEqual(intentos, [0, 1]);
  assert.equal(vistas.at(-1), 30);
  reloj.avanzar(29_999);
  await flush();
  assert.deepEqual(intentos, [0, 1]);
  reloj.avanzar(1);
  await flush();
  assert.deepEqual(intentos, [0, 1, 2]);
  assert.equal(exito, "listo");
  await ciclo.hecho;
});

test("adelantar el reintento no gasta el siguiente hueco de la escala", async () => {
  const reloj = relojFalso(0);
  let llamadas = 0;
  const ciclo = cicloDeLectura({
    reloj,
    pedir: () => {
      llamadas += 1;
      if (llamadas < 3) throw new Error("tope");
      return "ok";
    },
    esTope: () => null,
    alEspera: () => {},
    alExito: () => {},
    alFallo: () => {
      throw new Error("no debía rendirse");
    },
  });
  await flush();
  assert.equal(llamadas, 1);
  ciclo.ya();
  await flush();
  assert.equal(llamadas, 2);
  reloj.avanzar(4_999);
  await flush();
  assert.equal(llamadas, 2);
  reloj.avanzar(1);
  await flush();
  assert.equal(llamadas, 3);
  await ciclo.hecho;
});

test("al quinto tope se rinde", async () => {
  const reloj = relojFalso(0);
  let llamadas = 0;
  let rendido = false;
  cicloDeLectura({
    reloj,
    pedir: () => {
      llamadas += 1;
      throw new Error("tope");
    },
    esTope: () => null,
    alEspera: () => {},
    alExito: () => {
      throw new Error("no debía llegar");
    },
    alFallo: () => {
      rendido = true;
    },
  });
  await flush();
  for (const pausa of [2_000, 5_000, 10_000, 20_000]) {
    reloj.avanzar(pausa);
    await flush();
  }
  assert.equal(llamadas, 5);
  assert.equal(rendido, true);
  reloj.avanzar(60_000);
  await flush();
  assert.equal(llamadas, 5);
});

test("un fallo que no es el tope no se reintenta", async () => {
  const reloj = relojFalso(0);
  let llamadas = 0;
  let mensaje = "";
  const ciclo = cicloDeLectura({
    reloj,
    pedir: () => {
      llamadas += 1;
      throw new Error("caído");
    },
    esTope: () => false,
    alEspera: () => {},
    alExito: () => {},
    alFallo: (e) => {
      mensaje = e instanceof Error ? e.message : "";
    },
  });
  await flush();
  reloj.avanzar(60_000);
  await flush();
  assert.equal(llamadas, 1);
  assert.equal(mensaje, "caído");
  await ciclo.hecho;
});

test("cancelar corta la espera", async () => {
  const reloj = relojFalso(0);
  let llamadas = 0;
  const ciclo = cicloDeLectura({
    reloj,
    pedir: () => {
      llamadas += 1;
      throw new Error("tope");
    },
    esTope: () => null,
    alEspera: () => {},
    alExito: () => {},
    alFallo: () => {},
  });
  await flush();
  ciclo.cancelar();
  reloj.avanzar(60_000);
  await flush();
  assert.equal(llamadas, 1);
  await ciclo.hecho;
});

const fetchOriginal = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = fetchOriginal;
});

test("una escritura con tope no se repite y dice cuánto esperar", async () => {
  let n = 0;
  globalThis.fetch = async () => {
    n += 1;
    return new Response(JSON.stringify({ error: "limite", mensaje: "demasiadas acciones en un minuto: espera un momento" }), {
      status: 429,
      headers: { "content-type": "application/json", "retry-after": "9" },
    });
  };
  await assert.rejects(accion("nucleo.crear_registro", { a: 1 }), (e: unknown) => {
    assert.ok(e instanceof ErrorDeAccion);
    assert.equal(e.codigo, "limite");
    assert.equal(e.message, MENSAJE_DE_TOPE);
    assert.equal(e.reintentoEn, 9);
    return true;
  });
  assert.equal(n, 1);
});

test("otro limite conserva su explicación y tampoco se repite", async () => {
  let n = 0;
  globalThis.fetch = async () => {
    n += 1;
    return new Response(JSON.stringify({ error: "limite", mensaje: "ya tienes 5 webhooks: elimina alguno" }), {
      status: 429,
      headers: { "content-type": "application/json", "retry-after": "60" },
    });
  };
  await assert.rejects(accion("nucleo.crear_webhook", {}), (e: unknown) => {
    assert.ok(e instanceof ErrorDeAccion);
    assert.equal(e.message, "Ya tienes 5 webhooks: elimina alguno.");
    assert.equal(esTopeDeMinuto(e.message), false);
    return true;
  });
  assert.equal(n, 1);
});
