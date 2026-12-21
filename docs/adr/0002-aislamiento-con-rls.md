# 0002 — Aislamiento entre cuentas con Row Level Security

Estado: propuesto · 2026-12-13

## Contexto

Cada cuenta debe ver solo sus espacios, y dentro de ellos solo las áreas que se le concedieron. Un filtro olvidado en una consulta no puede bastar para filtrar datos ajenos: el aislamiento tiene que vivir en la base.

## Decisión

**Roles de Postgres**

- El superusuario del servidor: dueño de las tablas y de las funciones; solo corre migraciones.
- `nodo_app`: el que usan la API y el worker. Sin `SUPERUSER`, sin `BYPASSRLS`, no es dueño de nada. Todas las tablas con datos llevan además `FORCE ROW LEVEL SECURITY`.
- Sobre `ledger`, `nodo_app` solo tiene `SELECT` e `INSERT`: la inmutabilidad la impone la base.

**Contexto por transacción**

Toda consulta corre dentro de una transacción abierta por un único ayudante, `withActor(pool, actor, fn)`, que hace `set_config('app.user_id', …, true)` (y `app.key_id` si entra una llave). No se exporta el cliente de la base fuera de `packages/db`. Sin contexto las políticas no devuelven filas: falla cerrado.

**Políticas**

- `workspace_id` va en toda tabla con datos; `records` lleva además `area_id` para no encadenar tres joins en cada política.
- Pertenencia y permisos se resuelven con funciones `STABLE SECURITY DEFINER` del esquema `app`: `app.role_in(workspace)`, `app.is_member`, `app.is_admin` y `app.can(area, nivel)`. Evitan la recursión de políticas sobre `memberships` y dejan la regla en un solo sitio.
- **Roles de un espacio: `owner`, `admin` y `member`.** Dueño y administradores pueden todo en todas las áreas. Un miembro puede exactamente lo que digan sus concesiones por área, ni más ni menos; sin concesión, el área no existe para él. Sustituye a los cuatro roles de la especificación («editor» y «lector» eran solo concesiones por defecto).
- **Niveles por área, ordenados: `read` < `write` < `define`** (en el borde: `leer`, `datos`, `definicion`). Quien tiene uno tiene los anteriores.
- El dueño de un espacio no se puede degradar, sacar ni sustituir desde la aplicación.
- Una llave foránea triple (`collection_id, area_id, workspace_id`) impide escribir un registro que diga ser de un área y cuelgue de una colección de otra.
- Lectura exige `app.can(area, 'read')`; escritura de registros, `'write'`; colecciones y tableros, `'define'`. El dominio (`applyChange`) revisa lo mismo antes, para dar un error legible; RLS es la segunda cerradura.

**Lo que queda fuera de RLS**

- Tablas de autenticación (usuarios, sesiones, passkeys) en el esquema `auth`: no son contenido y la librería de autenticación las consulta antes de que exista un actor.
- El panel de administración solo llama funciones `SECURITY DEFINER` que devuelven agregados (cuentas, bytes). No hay consulta de admin sobre tablas de contenido.
- Jobs del sistema: **sustituido por el ADR 0009.** Corren con el mismo rol `nodo_app`, nunca con uno que se salte RLS, y no hay actor `sistema`: el job pide a una función `SECURITY DEFINER` solo ids de personas y abre `withActor` por cada una.
- Acceso de soporte del operador (ADR 0003): mismo mecanismo, un espacio por transacción, con su renglón en el libro.

**Pruebas (bloquean el CI)**

1. Usuario A crea datos; con el contexto de B, `SELECT`, `UPDATE` e `INSERT` sobre ellos devuelven cero filas o error.
2. Sin contexto, cero filas en todas las tablas con datos.
3. Una prueba recorre el catálogo de Postgres y falla si alguna tabla con `workspace_id` no tiene RLS forzada.
4. Miembro con solo `leer` no puede escribir; sin concesión sobre un área, no la ve.
5. Una conexión devuelta al pool no conserva el actor anterior: dos peticiones seguidas de usuarios distintos por la misma conexión no se ven entre sí.

**Trampa conocida**: una función `STABLE` no ve la fila que la misma sentencia acaba de insertar. Por eso la política de lectura de `areas` pregunta primero `app.is_admin(workspace_id)`: sin ello, el `RETURNING` del alta de un área fallaría para quien la crea.

## Alternativas

- Filtro por `workspace_id` solo en el código: un descuido basta para una fuga.
- Un esquema o una base por cuenta: aislamiento fuerte, pero los espacios compartidos y los puentes entre espacios se vuelven consultas entre bases, y las migraciones se multiplican por cuenta.

## Consecuencias

- Toda consulta paga una transacción y dos llamadas a función; a esta escala no importa.
- No se puede usar un pool en modo «statement»; conexión directa o modo «transaction».
- Quien tenga el superusuario o acceso al servidor se salta RLS. Es el operador, y el ADR 0003 dice qué se promete sobre eso.
