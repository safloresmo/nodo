# 0015 — Recetario público

Estado: diseño aprobado · 2026-12-20

## Contexto

Es la primera área que comparten cuentas que no tienen nada que ver entre sí. Cada persona decide si la agrega. Quien la agrega puede subir recetas y ver las de todos. Solo el autor edita o archiva la suya; los demás pueden guardarla en favoritos. Todo lo demás de Nodo sigue aislado por espacio (ADR 0002). Una receta pública no puede ser la puerta a los datos de nadie.

## Decisión

### Dónde viven los datos

- **No son registros.** Las recetas no van en `records`, que se aíslan por espacio, ni se relaja una política del núcleo. Van en tablas propias, sin `workspace_id`:
  - `recetario_miembros (user_id, desde)`: quién lo agregó.
  - `recetas`: autor, nombre, foto, porciones, minutos de preparación y de cocción, dificultad (`facil`, `media`, `dificil`), tipo de comida (`desayuno`, `comida`, `cena`, `postre`, `botana`, `bebida`), tipo de cocina, etiquetas, ingredientes (`[{ cantidad, unidad, nombre }]`), pasos (`[texto]`), `archivada`, `version`, fechas y `busqueda`. Esta última es un tsvector en español del nombre, los ingredientes y las etiquetas, en una columna generada.
  - `recetas_favoritas (user_id, receta_id)`.
  - `recetas_reportes (receta_id, user_id, motivo, detalle, creado, atendido)`.
- El tiempo total es preparación más cocción: se calcula al leer y no se guarda.
- Topes en la base:
  - nombre de hasta 120 caracteres;
  - hasta 60 ingredientes y 40 pasos;
  - pasos de hasta 1000 caracteres;
  - hasta 12 etiquetas;
  - porciones de 1 a 100.

### Quién puede qué (RLS forzada en las cuatro tablas)

- **Ver recetas:** solo los miembros. Una receta archivada solo la ve su autor.
- **Crear, editar, archivar y restaurar:** solo si `autor_id = app.user_id()` y la persona es miembro. `nodo_app` no tiene `DELETE`: archivar es lo único que existe.
- **Favoritos y membresía:** cada quien ve y cambia solo sus propias filas.
- **Reportes:** cada quien crea los suyos (uno por receta), y solo los ve quien administra la instalación (`app.es_admin_instalacion()`, según la lista de administradores de la configuración; hoy, el dueño).
- **Llaves de agente:** la llave necesita, además, una concesión sobre el área de Recetario de su espacio (`app.can(area, nivel)`):
  - `leer` para buscar y ver;
  - `datos` para subir, editar, archivar, guardar en favoritos y reportar.

  Una llave nunca agrega ni quita la membresía.
- **Lo que se ve del autor:** solo su nombre y su foto de perfil, mediante una función `security definer` que no expone nada más (ni el correo ni los espacios).

### Agregarlo y quitarlo

- «Agregar el Recetario» crea un área del módulo `recetario` en el espacio de la persona y su fila en `recetario_miembros`. El área sirve para que el Recetario aparezca en su barra y para darles concesiones a sus llaves.
- Quitarlo archiva esa área y borra solo la fila de membresía. Sus recetas siguen publicadas hasta que las archive, y sus favoritos se conservan por si vuelve.

### Foto

- Se sube desde el teléfono (bytes, como la foto de perfil de la migración 0041) o se pega una dirección https (la descarga del ADR 0014). En los dos casos pasa por `normalizarFoto` y se guarda en `imagenes`, una vez por huella, con el mismo tope de espacio por persona.
- Se sirve en `/api/receta/:id/foto` solo a los miembros, con las mismas cabeceras que las fotos de los registros.

### Buscar y organizar

- Búsqueda de texto con `websearch_to_tsquery('spanish', …)` sobre `busqueda`.
- Filtros:
  - tiempo total: hasta 15, hasta 30, hasta 60 o más de 60 minutos;
  - tipo de comida;
  - tipo de cocina;
  - ingredientes, que deben estar todos («que lleve pollo y arroz»), sin distinguir acentos ni mayúsculas.
- Orden por más recientes, más rápidas o más guardadas.
- Pestañas «Todas», «Guardadas» y «Mías», paginadas de 24 en 24 a partir de la última receta vista.

### Escalar y pasar al súper

- **Escalar porciones** es un cálculo en pantalla y en la respuesta de la acción: la cantidad se multiplica por las porciones pedidas entre las originales, y la receta no cambia. Las cantidades se redondean de forma legible: hasta 2 decimales, y en medios o cuartos en las unidades de cocina.
- **«Al súper»** deja elegir ingredientes y los añade a la colección «Súper» del área de Casa de la persona, con la acción existente de Casa. Necesita permiso de `datos` sobre esa área; si la persona no tiene Casa, el botón no aparece.

### Reportar

- El botón «Reportar» pide un motivo (spam, ofensivo, no es una receta u otro) y un texto opcional.
- Cada reporte encola un aviso push para los administradores de la instalación, que ven la lista en Ajustes.
- La receta no se oculta automáticamente. Un administrador puede archivarla desde esa lista. Es la única excepción a «solo el autor», y queda en el libro.

### Agente (módulo `recetario`)

Acciones: `buscar_recetas`, `ver_receta` (con `porciones` para escalar), `subir_receta`, `cambiar_receta`, `archivar_receta`, `restaurar_receta`, `guardar_receta` (pone o quita de favoritos), `receta_al_super` y `reportar_receta`. Las respuestas dan nombres en vez de ids, y las recetas se aceptan por nombre o por id.

## Consecuencias

- Es lo primero de Nodo que cruza cuentas. Las pruebas de la base lo demuestran con dos cuentas sin ningún espacio en común:
  - quien no es miembro no ve nada;
  - un miembro no edita ni archiva una receta ajena;
  - nadie ve los favoritos ni los reportes de otro;
  - una llave sin concesión no ve recetas;
  - el autor no expone su correo.
- La migración solo agrega tablas y funciones.
- Al borrar una cuenta se borran en cascada sus recetas, sus favoritos, sus reportes, su membresía y lo que haya moderado (`apps/api/test/cuenta-catalogo.test.ts`).
