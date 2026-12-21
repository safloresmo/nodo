# 0001 — Stack

Estado: propuesto · 2026-12-13

## Contexto

Nodo rehace «yo» (hoy un Worker de Cloudflare con D1, en JavaScript, con 996 pruebas de dominio) como servicio multiusuario. Tiene que correr gratis en una VM ARM y servir tres superficies (web, PWA, agentes) desde un mismo núcleo.

## Decisión

Se acepta el stack de la especificación (§4) con cuatro ajustes:

1. **TypeScript en Node 24 o superior**, que lo ejecuta directamente, sin paso de compilación. Monorepo con **los espacios de trabajo de npm y nada más**: npm ya viene con Node, y pnpm o Turborepo entran solo si instalar o probar llega a tardar lo bastante para justificarlo.
2. **La API es un servicio Hono propio desde el primer día** (`apps/api`), y **la web es una aplicación React de una sola página, compilada con Vite** (`apps/web`), en lugar de Next.js. En producción la misma API sirve los archivos ya compilados: un solo proceso y un solo origen. En desarrollo, Vite reenvía `/api` a la API para que el navegador vea lo mismo.
3. **PostgreSQL 18** (trae `uuidv7()` de serie) con el controlador `pg`. Las tablas, las políticas RLS y los roles van en migraciones SQL escritas a mano. Drizzle queda en espera: se añade cuando las consultas del dominio pidan tipos generados, no antes.
4. **Lo que no tiene uso todavía no se instala**: `apps/worker` llega con el primer job (Fase 4; la cola es una tabla propia, no pg-boss: ADR 0009); Redis y OpenTelemetry, solo si algo los pide.

Pruebas con el corredor que trae Node (`node --test`), el mismo que usa la v1, contra un **Postgres 18 real que vive dentro de `node_modules`** (`embedded-postgres`) y arranca en una carpeta temporal por cada archivo de pruebas. RLS no se puede probar con un sustituto, y así no hace falta Docker ni permisos de administrador para desarrollar. Docker queda solo para producción.

El dominio de la v1 (dinero, fechas, resumen) **se porta con sus pruebas**, no se reinventa: esas pruebas son la especificación más fiel que existe. El diseño visual, en cambio, se hace nuevo.

**Correo**: nada del núcleo depende de enviar correo. Se entra con passkey o contraseña, y una invitación es un enlace que se puede copiar y mandar por donde sea. El envío es una sola función, `enviarCorreo()`, por SMTP; sin proveedor configurado escribe el mensaje en el registro del proceso. El proveedor se elige al abrir el registro, no antes.

**Registro**: una variable, `REGISTRO=invitacion|abierto`. Arranca en `invitacion`; pasa a `abierto` cuando existan límites por cuenta, aviso de privacidad y correo.

**Autenticación**: Better Auth con correo y contraseña y passkeys. Sus tablas viven en el esquema `auth` con un rol propio (`nodo_auth`); la aplicación no puede leer sesiones ni contraseñas, y ese rol no puede leer contenido. La telemetría de la librería va apagada.

**Autenticación para agentes**: comprobado el 2026-12-13 que su complemento para MCP (`@better-auth/mcp`) da OAuth 2.1 con PKCE obligatorio, registro dinámico de clientes, consentimiento y tokens atados al servidor MCP. Se instala en la Fase 2. Un cliente que redirige a `127.0.0.1` debe registrarse como aplicación nativa.

## Alternativas

- Seguir en Workers + D1: gratis y ya funciona, pero D1 no tiene RLS ni roles; el aislamiento quedaría solo en el código.
- Supabase: da Postgres con RLS y auth, pero el plan gratis pausa proyectos y ata la autenticación a su servicio.
- Next.js, como pedía la especificación: aporta páginas generadas en el servidor, que aquí casi no hacen falta (todo va detrás de un inicio de sesión), a cambio de un segundo proceso en una máquina gratuita, de coordinar dos orígenes para las sesiones y las passkeys, y de un modo sin conexión más enredado. Decidido el 2026-12-13, cuando de la web solo existía el esqueleto. Si algún día las páginas públicas de solo lectura necesitan generarse en el servidor, se añade solo para ellas.

## Consecuencias

- Un proceso Node en producción (la API, que también sirve la web); dos desde la Fase 3, con el worker.
- Sin Turborepo no hay caché de tareas; con 6–8 paquetes no se nota.
- Postgres en la VM es responsabilidad nuestra: respaldo y restauración probados son parte de la Fase 0, no un extra.
