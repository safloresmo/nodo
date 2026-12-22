import { type Marca, dominioDeEntrada, proponerMarca } from "@nodo/core";

// Las marcas de autos que se venden en México, solo con su sitio: el logotipo lo trae el sistema de logotipos del propio servidor
// (/api/logo/<sitio>), igual que el de un banco. Si la marca no está aquí ni en el catálogo, el auto lleva sus iniciales.
const DE_AUTOS: readonly Marca[] = [
  { id: "nissan", nombre: "Nissan", dominio: "nissan.com.mx" },
  { id: "toyota", nombre: "Toyota", dominio: "toyota.mx" },
  { id: "volkswagen", nombre: "Volkswagen", dominio: "vw.com.mx" },
  { id: "vw", nombre: "VW", alias: ["=vw"], dominio: "vw.com.mx" },
  { id: "chevrolet", nombre: "Chevrolet", alias: ["chevy"], dominio: "chevrolet.com.mx" },
  { id: "kia", nombre: "Kia", dominio: "kia.com" },
  { id: "mazda", nombre: "Mazda", dominio: "mazda.mx" },
  { id: "honda", nombre: "Honda", dominio: "honda.mx" },
  { id: "ford", nombre: "Ford", dominio: "ford.mx" },
  { id: "hyundai", nombre: "Hyundai", dominio: "hyundai.com" },
  { id: "bmw", nombre: "BMW", dominio: "bmw.com.mx" },
  { id: "mercedes", nombre: "Mercedes-Benz", alias: ["mercedes benz", "mercedes"], dominio: "mercedes-benz.com.mx" },
  { id: "audi", nombre: "Audi", dominio: "audi.mx" },
  { id: "seat", nombre: "SEAT", dominio: "seat.mx" },
  { id: "renault", nombre: "Renault", dominio: "renault.com.mx" },
  { id: "peugeot", nombre: "Peugeot", dominio: "peugeot.com.mx" },
  { id: "suzuki", nombre: "Suzuki", dominio: "suzuki.com.mx" },
  { id: "mitsubishi", nombre: "Mitsubishi", dominio: "mitsubishi-motors.mx" },
  { id: "jeep", nombre: "Jeep", dominio: "jeep.com.mx" },
  { id: "subaru", nombre: "Subaru", dominio: "subaru.com.mx" },
  { id: "tesla", nombre: "Tesla", dominio: "tesla.com" },
  { id: "byd", nombre: "BYD", dominio: "byd.com" },
  { id: "mg", nombre: "MG", alias: ["=mg"], dominio: "mgmotor.com.mx" },
  { id: "yamaha", nombre: "Yamaha", dominio: "yamaha-motor.com.mx" },
  { id: "italika", nombre: "Italika", dominio: "italika.mx" },
];

/** Lo que pide el logotipo de una marca de auto: su sitio, o el que la persona escribió; null si no se reconoce. */
export function claveDeMarcaDeAuto(marca: string | null | undefined): string | null {
  if (!marca) return null;
  return proponerMarca(marca, DE_AUTOS)?.dominio ?? proponerMarca(marca)?.id ?? dominioDeEntrada(marca);
}
