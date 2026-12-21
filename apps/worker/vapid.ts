// Genera el par de claves VAPID de los avisos. Imprime las dos y no guarda nada:
//   VAPID_PUBLICA → op://Keys/Nodo/vapid-publica
//   VAPID_PRIVADA → op://Keys/Nodo/vapid-privada
import { generarClavesVapid } from "./src/push.ts";

const { publica, privada } = await generarClavesVapid();
console.log(`VAPID_PUBLICA=${publica}`);
console.log(`VAPID_PRIVADA=${privada}`);
