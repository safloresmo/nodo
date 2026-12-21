import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { compacto, corto } from "../src/bloques/graficas/util.ts";
import { cifraTexto, monedaTexto, montoTexto, numero, pesos, pesosEnteros, valorTexto } from "../src/lib/formato.ts";
import { PALABRA, estaOculto, ponerOculto, taparImportes, taparKilosEnTexto } from "../src/lib/oculto.ts";

afterEach(() => ponerOculto(false));

test("el dinero visible se escribe y, oculto, deja de existir", () => {
  assert.equal(pesos(123456), "$1,234.56");
  assert.equal(pesosEnteros(123400), "$1,234");
  assert.equal(monedaTexto(100, "USD"), "$1.00 USD");
  assert.equal(montoTexto("1234.56"), "$1,234.56");
  assert.equal(montoTexto("no es un monto"), "no es un monto");
  assert.equal(numero(1234.56), new Intl.NumberFormat("es-MX", { maximumFractionDigits: 2 }).format(1234.56));
  assert.notEqual(numero(1234.56), PALABRA);
  ponerOculto(true);
  assert.equal(pesos(123456), PALABRA);
  assert.equal(pesosEnteros(123456), PALABRA);
  assert.equal(monedaTexto(100, "USD"), PALABRA);
  assert.equal(montoTexto("1234.56"), PALABRA);
  assert.equal(montoTexto("no es un monto"), "no es un monto");
  assert.equal(numero(1234.56), new Intl.NumberFormat("es-MX", { maximumFractionDigits: 2 }).format(1234.56));
  assert.equal(cifraTexto(3, "numero"), numero(3));
});

test("una medida se tapa y un conteo no", () => {
  const fecha = valorTexto("fecha", "2020-12-14");
  assert.equal(cifraTexto(70.5, "medida"), numero(70.5));
  assert.equal(valorTexto("medida", 70.5), numero(70.5));
  assert.equal(valorTexto("numero", 4), numero(4));
  ponerOculto(true);
  assert.equal(cifraTexto(70.5, "medida"), PALABRA);
  assert.equal(valorTexto("medida", 70.5), PALABRA);
  assert.equal(cifraTexto(70.5, "numero"), numero(70.5));
  assert.equal(valorTexto("numero", 4), numero(4));
  assert.equal(valorTexto("fecha", "2020-12-14"), fecha);
  assert.notEqual(fecha, PALABRA);
});

test("las marcas de una gráfica pierden el número y conservan un conteo", () => {
  const conteo = compacto(12, "numero");
  assert.notEqual(compacto(123456, "dinero"), PALABRA);
  assert.equal(corto(123456, "dinero"), "$1,234.56");
  assert.equal(compacto(70, "medida"), compacto(70, "numero"));
  ponerOculto(true);
  assert.equal(compacto(123456, "dinero"), PALABRA);
  assert.equal(compacto(70, "medida"), PALABRA);
  assert.equal(corto(123456, "dinero"), PALABRA);
  assert.equal(corto(70.5, "medida"), PALABRA);
  assert.equal(compacto(12, "numero"), conteo);
  assert.notEqual(conteo, PALABRA);
  assert.equal(corto(12, "numero"), numero(12));
  assert.equal(compacto(50, "porcentaje"), `${numero(50)} %`);
});

test("un importe dentro de una frase se sustituye; un nombre, una fecha y un conteo se quedan", () => {
  const frase = "Le debes $300.00 a Ana";
  const meta = "Bajar de 90 a 80 kg";
  assert.equal(taparImportes(frase), frase);
  assert.equal(taparImportes("−$540.00"), "−$540.00");
  assert.equal(taparKilosEnTexto(meta), meta);
  assert.equal(taparKilosEnTexto("3 sesiones"), "3 sesiones");
  ponerOculto(true);
  assert.equal(taparImportes(frase), "Le debes oculto a Ana");
  assert.equal(taparImportes("−$540.00"), PALABRA);
  assert.equal(taparImportes("-$1,234.56 MXN"), PALABRA);
  assert.equal(taparImportes("Ana, 12 de marzo, 3 pendientes"), "Ana, 12 de marzo, 3 pendientes");
  assert.equal(taparKilosEnTexto(meta), "Bajar de oculto a oculto kg");
  assert.equal(taparKilosEnTexto("3 sesiones"), "3 sesiones");
  ponerOculto(false);
  assert.equal(taparKilosEnTexto(meta), meta);
});

test("si el almacenamiento falla, ocultar sigue valiendo durante la visita", () => {
  const anterior = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem() {
        throw new Error("sin almacenamiento");
      },
      setItem() {
        throw new Error("sin almacenamiento");
      },
      removeItem() {
        throw new Error("sin almacenamiento");
      },
    },
  });
  try {
    assert.doesNotThrow(() => ponerOculto(true));
    assert.equal(estaOculto(), true);
    assert.equal(pesos(123456), PALABRA);
  } finally {
    if (anterior) Object.defineProperty(globalThis, "localStorage", anterior);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  }
});
