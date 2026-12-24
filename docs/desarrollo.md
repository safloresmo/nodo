# Desarrollo

Cómo levantar Nodo, conectarle agentes y scripts, y las trampas que ya costaron tiempo.

## Comandos

```bash
npm install          # deja un Postgres 18 dentro de node_modules, solo para pruebas
npm test             # levanta ese Postgres en una carpeta temporal y corre todo
npm run dev          # web en http://localhost:3000 y API detrás, con su base en .datos/ (código de invitación: desarrollo)
npm run typecheck    # tipos; no genera archivos
npm run build        # compila la web en apps/web/dist
npm start            # la API sirve también la web compilada (variables de .env.schema)
npm run test:e2e     # pruebas de aceptación con navegador; usa el Chromium del sistema (variable CHROMIUM)
npm run sembrar -w @nodo/api   # con `npm run dev` levantado: deja la cuenta demo@ejemplo.test con datos de ejemplo
```

Hace falta Node 24 o superior. No hace falta Docker ni Postgres instalado.

## Conectar un agente o un script

Una persona crea una llave con nombre y un nivel por área (`leer`, `datos` o `definicion`) con la acción `nucleo.crear_llave`; la llave se muestra una sola vez y nunca da más permiso del que tiene quien la crea. Con ella:

- **MCP**: un cliente se conecta a `https://<tu-dominio>/mcp` con la cabecera `Authorization: Bearer nodo_…`. Ve como herramientas las acciones a su alcance (no las de administración) y todo lo que escribe queda en el libro con el nombre de la llave.
- **API**: `curl -X POST https://<tu-dominio>/api/v1/acciones/nucleo.quien_soy -H "Authorization: Bearer nodo_…" -H "content-type: application/json" -d '{}'`.

- **OAuth**: un cliente MCP que no acepta llaves se conecta solo con la dirección `https://<tu-dominio>/mcp`: descubre el servidor de autorización por `/.well-known/oauth-protected-resource/mcp`, se registra, y la persona inicia sesión y elige áreas y nivel en la pantalla de consentimiento (`/integraciones/autorizar`). El resultado es una conexión en «Integraciones», con los mismos topes que una llave.

Revocar una llave o una conexión (`nucleo.revocar_llave`, o «Revocar» en Integraciones) la corta en la siguiente petición. «Editar» cambia sus áreas, niveles, permisos y caducidad sin crear otra (`nucleo.editar_llave`), «Rotar» da un secreto nuevo (`nucleo.rotar_llave`) y «Eliminar» la borra de verdad, con sus secretos y topes, conservando en el libro el nombre de lo que hizo (`nucleo.eliminar_llave`). Cada área tiene sus notas (`nucleo.leer_notas`): un agente las lee primero, y solo las personas escriben reglas.

## Casa

Un área de Casa para dos o más personas se crea con `casa.crear_casa` (súper, quehaceres con turnos, vencimientos, despensa, gastos compartidos con sus partes y liquidaciones) o convirtiendo un área de Casa genérica con `casa.convertir_area` (con `prueba` solo ensaya; `casa.deshacer_conversion` la deshace). Los saldos entre personas no se guardan: se calculan de los gastos y las liquidaciones y suman cero. Lo que la base impone (reparto que suma al centavo, turnos de personas con acceso) está en la migración 0020.

## Trabajo

Un área de Trabajo se crea con `trabajo.crear_trabajo` (turnos, tarifas por hora, horas extra y recargos, cobros y vacaciones; con `partes` también tareas y proyectos, que se activan aparte con `trabajo.activar_parte`) o se le trae lo de un área genérica con `trabajo.traer_a_trabajo` (con `prueba` solo ensaya; no toca el origen). Se ficha con `fichar_entrada` y `fichar_salida`. Las horas, lo ganado, lo cobrado y lo que te deben se calculan y son estimados; la base impone que un turno no se encime con otro, el dinero en centavos y una tarifa vigente por fecha (migración 0021).

## Finanzas

Un área de Finanzas se crea con `finanzas.crear_finanzas` (cuentas, movimientos, cuotas, categorías, cargos fijos, metas, avisos por confirmar y su tablero). Los montos van y vienen en pesos; adentro todo es centavos enteros y el saldo es la suma de los movimientos. Las reglas del dinero las impone la base; el porqué está en el ADR 0006.

- **Atajo del teléfono**: `POST /api/v1/acciones/finanzas.registrar_pago` con `Authorization: Bearer nodo_…` de una llave `datos` solo en esa área y el cuerpo `{ "area", "comercio", "monto", "terminacion", "motivo" }`. El aviso cae en «por confirmar»; la persona lo acomoda desde su hoja. El mismo aviso en menos de 2 minutos cuenta como reintento.
- **Siri (voz)**: dos atajos con una llave `datos` en Finanzas, Casa y Proyectos (Salud solo lectura y solo si se marca). `POST /api/v1/acciones/nucleo.dictar` con `{ "frase", "motivo" }` entiende un gasto, algo del súper o una tarea, y responde `{ hecho, que, decir, lote }`: el gasto cae en «por confirmar», lo dudoso no se escribe y se pregunta en `decir`; `lote` con `nucleo.deshacer_carga` lo deshace. `POST /api/v1/acciones/nucleo.mi_dia_en_voz` con `{ "detalle": false }` responde `{ decir, cosas }`: hasta 5 cosas, sin montos ni nombres de medicinas o documentos salvo con `detalle: true`. Las dos responden `decir` en llano también cuando fallan (permiso, límite, cuerpo mal formado). Las acciones viven en `apps/api/src/voz.ts` (componen las de otros módulos, como el Recetario con Casa) y la página en Yo › Conectar › Siri (`/siri`).

- **Tandas**: un área de Finanzas guarda sus tandas (`finanzas.crear_tanda`, `ver_tandas`, `anotar_pago_de_tanda`, `cobrar_tanda`, `entregar_tanda`, `cambiar_orden_de_tanda`, `cambiar_tanda`, `quitar_tanda`). Los nombres son texto de quien las anota; Nodo no le escribe a nadie. Cada tanda tiene una cuenta de clase «préstamo» y todo el dinero que pone o cobra pasa por ella como traspaso: no es gasto ni ingreso y el patrimonio no cambia (positiva, te deben; negativa, debes). Lo que junta quien la organiza es dinero ajeno y se resta de «puedes gastar». Las áreas anteriores se ponen al día con `finanzas.actualizar_area`.
- **Semanas cotizadas**: Finanzas lleva a mano las semanas del IMSS (`finanzas.anotar_periodo_de_semanas`, `cambiar_periodo_de_semanas`, `quitar_periodo_de_semanas`, `capturar_constancia_de_semanas`, `semanas_cotizadas`). No lee ningún PDF ni guarda CURP o número de seguro social. Las semanas que pide cada año (`fijar_semanas_requeridas`) son datos con fundamento y fuente que no se pisan; con una llave solo se proponen. El cálculo puro está en `modules/finanzas/src/semanas-cotizadas.ts`.

## Configuración

Las variables se declaran en `.env.schema` (Varlock) y se pueden fijar en `.env.local` o como variables de entorno.

Las llaves que se pegan en «Integraciones» para conectar servicios externos se guardan cifradas con `NODO_CLAVE_CONECTORES` (32 bytes en base64, `openssl rand -base64 32`); sin ella esa parte queda apagada y `apps/api/dev.ts` genera una en local. Un servicio nuevo de la librería es un archivo en `modules/nucleo/src/catalogo/servicios/`.

El aviso de privacidad (`/privacidad`) toma de `NODO_RESPONSABLE_NOMBRE` y `NODO_RESPONSABLE_CORREO` quién responde por la instancia; si faltan, la página dice que aún no se configuró. Los webhooks de salida firman con la misma clave `NODO_CLAVE_CONECTORES` y se mandan desde los trabajos en segundo plano (`NODO_TRABAJOS=si`).

Los avisos al teléfono y los trabajos en segundo plano se encienden con `NODO_TRABAJOS=si` y las claves `VAPID_PUBLICA`, `VAPID_PRIVADA` y `VAPID_ASUNTO` (se generan con `npm run vapid --workspace @nodo/worker`). En desarrollo (`npm run dev`) se encienden solos con claves de usar y tirar.

## Trampas conocidas

- Una operación de dos lados se escribe lado por lado y se revisa al confirmar la transacción: el error de una suma que no cuadra sale en el `commit`. `withActor` lo traduce a `invalido`; quien abra una transacción por su cuenta debe hacer lo mismo. Y un lote no debe tocar dos veces el mismo registro, o `undoBatch` no podrá deshacerlo.
- Las acciones de Finanzas comparten nombre corto con el resto en el servidor MCP (`resumen`, `validar`…): `createRegistry` rechaza dos iguales, y `nucleo.crear_area` o `nucleo.ver_tablero` ya ocupan los suyos (por eso `crear_finanzas` y `ver_tablero_finanzas`).

- Una herramienta MCP exige un esquema de entrada con `type: "object"` en la raíz; `z.toJSONSchema` no lo pone en las uniones (`cambiar_tablero`), así que `packages/mcp` lo añade. Y se usa el `Server` de bajo nivel del SDK: `McpServer.registerTool` valida por su cuenta y contestaría con un error de protocolo en vez del `invalido` de la lista cerrada.
- Con llave, las políticas que dicen «mi propia fila» o «tengo define» dejarían pasar acciones de administración si no se cierran; por eso 0005 las recorta con `app.key_id()`. Una política nueva de ese tipo debe hacer lo mismo.
- OAuth con `@better-auth/mcp` 1.7.30: pide el complemento `jwt()` (se apaga `/token`, que firmaría con la misma llave); el cliente debe mandar `resource` para recibir un JWT atado a `/mcp` (sin él, el token no abre `/mcp`); las rutas de descubrimiento van en la raíz y la librería las sirve aunque su `basePath` sea `/api/auth`, salvo `/.well-known/openid-configuration/api/auth`, que `apps/api` aliasa; el canje de código y la revocación no traen `Origin` ni cookie, así que el CSRF de Hono los deja pasar (`apps/api/src/app.ts`); reusar un código ya canjeado anula los tokens que dio. La librería recuerda el consentimiento aunque se revoque la conexión: por eso la pantalla de áreas va en `postLogin`, que pregunta a la base si hay conexión vigente de esa persona con ese cliente (leyendo el `client_id` con `getOAuthProviderState`).
- Toda área nace con su colección «notas» (disparador de 0006). Con llave, la base solo deja escribir en ella las clases observacion, pendiente y propuesta (`app.is_rule`), y no deja cambiar la colección.
- `npm install` bloquea por defecto los scripts de instalación. El de `@embedded-postgres/linux-x64` (recrea enlaces entre sus bibliotecas) está permitido en `allowScripts` del `package.json`; al cambiar de versión o de plataforma hay que volver a aprobarlo con `npm install-scripts approve <paquete>`, o las pruebas no arrancan.
- En una política RLS, una función `STABLE` no ve la fila que la misma sentencia acaba de insertar: un `INSERT … RETURNING` falla aunque el alta esté permitida. Ver el ADR 0002.
- El servidor web lanza su propio tipo de error al rechazar una petición de otro origen; si el manejador general no lo reconoce, responde 500 en vez de 403.
- La librería de autenticación limita los intentos de inicio de sesión a 3 cada 10 segundos; en las pruebas ese límite va apagado.
- Un `pg.Pool` sin escucha de `error` tumba el proceso cuando la base corta una conexión en reposo. Todo pool se crea con `createPool` o pasa por `keepAlive`.
- Sin la cabecera de IP del proxy (`NODO_CABECERA_IP`), el límite de intentos de inicio de sesión es uno solo para todos los usuarios.
- Un trabajo en segundo plano actúa como la persona: la cola solo le da `actuar()`, que abre `withActor` con su identidad, y las funciones `app.*_jobs` se niegan a correr con un actor puesto. No hay actor «sistema» ni consulta que lea a todos. Lo que haga un trabajo debe poder repetirse sin daño: la cola es «al menos una vez».
- Los avisos no pueden decidir qué se ve con el teléfono bloqueado (iOS no lo permite a una página): el título y el cuerpo salen sin cifras salvo que la persona active «montos en el aviso», y las cifras van aparte en `detalle` para mostrarlas al abrir.
- `pkill -f` con un patrón que aparece en la propia línea de comandos mata también a la terminal que lo lanza.
