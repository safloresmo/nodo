import assert from "node:assert/strict";
import { test } from "node:test";
import { claveDeDibujo } from "../src/regalos/claves.ts";

test("las cosas más comunes se reconocen por una palabra del nombre", () => {
  const casos: [string, string][] = [
    ["Teclado mecánico", "teclado"], ["Monitor 27 pulgadas", "monitor"], ["Laptop de trabajo", "computadora"], ["Ratón inalámbrico", "computadora"],
    ["Teléfono nuevo", "telefono"], ["Silla de oficina", "silla"], ["Escritorio de pie", "escritorio"], ["Lámpara de lectura", "lampara"],
    ["Tenis para correr", "tenis"], ["Reloj deportivo", "reloj"], ["Bicicleta de montaña", "bicicleta"], ["Consola de videojuegos", "videojuego"],
    ["Cámara mirrorless", "camara"], ["Taladro inalámbrico", "herramienta"], ["Cama king size", "cama"], ["Licuadora", "cocina"],
    ["Sudadera gris", "ropa"], ["Audífonos con cancelación", "audifonos"], ["Mochila de viaje", "mochila"], ["Libro de cocina italiana", "libro"],
    ["Juego de mesa", "juego"], ["Lámpara de mesa", "lampara"], ["Mesa de centro", "escritorio"],
  ];
  for (const [nombre, clave] of casos) assert.equal(claveDeDibujo(nombre), clave, nombre);
});

test("lo desconocido queda como caja", () => {
  assert.equal(claveDeDibujo("Cosa rara"), "caja");
  assert.equal(claveDeDibujo(""), "caja");
});
