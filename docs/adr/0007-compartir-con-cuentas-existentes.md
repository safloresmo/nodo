# 0007 — Compartir con cuentas que ya existen

Estado: propuesto · 2026-12-13

## Contexto

El dueño comparte el área «Casa» con otra persona y quiere agregar a quien ya tiene cuenta, en la aplicación en general. Hasta ahora solo había invitaciones por enlace, concesiones por área para miembros de un espacio y ninguna forma de ver, bajar o retirar el acceso con sus consecuencias (llaves, widgets), ni de mover un área entre espacios.

## Decisión

**Invitar por nombre de usuario, con aceptación.** Un administrador invita a una cuenta a un espacio entero (como administrador, o como miembro con áreas y niveles) o a UNA sola área (leer, datos o definición). La invitación vive en `access_invites`; la invitada la ve en una bandeja (`nucleo.mis_invitaciones`, con un aviso en la navegación) y la acepta o la rechaza. Nada agrega a nadie sin su respuesta: crear, responder y cancelar son funciones de la base (`app.invite_user`, `app.respond_invitation`, `app.cancel_invite`); `nodo_app` solo puede leer la tabla. Caducan a los 30 días por omisión (hasta 90). Al aceptar se comprueba que quien invitó siga administrando y que el área siga ahí. Las invitaciones por enlace siguen igual, para quien no tiene cuenta; con `invitado` crean un invitado a una sola área.

**Quien invita no puede averiguar si un nombre existe.** La función hace las mismas operaciones y deja el mismo renglón exista o no: si el nombre no existe, la fila se guarda con `invitee_id` nulo (se ve igual en la lista de quien invita y nunca se liga a nadie, ni a quien se registre después con ese nombre). La acción tarda al menos 150 ms en todos los casos. Tope de 30 invitaciones por hora por persona, contando las canceladas (error `limite`), más 10 por minuto por el limitador de la API. Lo único que se contesta distinto (ya administra, ya tiene ese acceso) es lo que quien administra ya ve en la lista de miembros.

**Acceso a una sola área.** Un invitado es una membresía con `guest = true` (siempre rol `member`): la base la necesita para que las concesiones valgan, pero no la ve nadie como miembro. Una columna y no un valor nuevo del enum, para que ninguna política ni función existente cambie de significado. El invitado ve esa área con sus colecciones, registros, tableros, notas y libro; la política de `memberships` solo le muestra su fila; `app.shares_workspace` solo le deja ver el nombre de quien administra y de quienes comparten alguna de sus áreas; no ve las llaves ni los widgets de otros (ya eran propios). No aparece en «Mis espacios» (`listar_espacios`), y el espacio personal ajeno se le llama «Personal de …». Un invitado solo cambia de nivel o se retira de lo que tiene; un área nueva pide otra invitación. Nadie sube su propio nivel: las concesiones solo las escribe quien administra, y la base lo impone.

**Gestionar el acceso.** `nucleo.ver_acceso` (espacio o área) dice quién tiene acceso y con qué nivel, y qué invitaciones siguen pendientes. `cambiar_permiso` y `quitar_miembro` siguen siendo las acciones para cambiar el nivel o retirar; `salir_de_espacio` y `salir_de_area` son para irse por cuenta propia. **Último dueño:** el dueño no se saca, no se degrada y no se sale; para irse pasa la propiedad a un miembro (`transferir_espacio`, solo espacios compartidos, nunca a un invitado) y queda como administrador.

**Al retirar acceso.** `app.can` ya recorta el permiso de una llave por el de la persona, así que sus llaves, conexiones OAuth y widgets dejan de ver el área en la siguiente petición, sin hacer nada. Además `app.prune_access` borra los topes (`key_grants`) de las llaves y conexiones sobre lo que ya no alcanza, para que no revivan si la persona vuelve a tener acceso, y quita al invitado que se quedó sin concesiones. Los **widgets no se borran**: ya responden «sin acceso» sin decir por qué (comportamiento anterior, con su prueba) y son de solo lectura; si el acceso vuelve, vuelven a servir.

**Mover un área** (`nucleo.mover_area`, `app.move_area`). Una sola transacción cambia `areas.workspace_id` y todo lo que cuelga de ella lo sigue por `ON UPDATE CASCADE` (colecciones, registros, tableros, libro, concesiones, topes de llaves, widgets); la migración lo declara en todas las llaves foráneas que apuntan a `areas` o `collections` con `workspace_id`, y una prueba falla si una tabla nueva lo olvida. Las versiones no cambian y el historial entero se queda con el área. Solo el dueño del espacio de origen, que además administra el de destino (un administrador no saca un área del alcance del dueño); renglón `move` en el destino (lo ven quienes leen el área) y `move_out` en el origen (lo ven quienes lo administran). Quien tenía concesión la conserva, como invitado del destino si no era miembro; quienes administraban el origen y no el destino la pierden, y con ella los topes de sus llaves; las invitaciones pendientes al área se cancelan; quienes administran el destino la ven.

**Autoría.** Cada renglón del libro ya traía autor; ahora `leer_registros` dice `creado_por` y `cambiado_por`, y los bloques de lista de un área compartida (`app.area_shared`) muestran quién añadió cada cosa. El enlace público de un widget no lleva nombres.

Todas las acciones nuevas son `agentes: false` y dejan renglón. La base no impide que quien administra inserte una membresía con SQL directo (las pruebas existentes lo hacen); la aplicación solo expone las acciones, y el consentimiento lo impone `app.respond_invitation`.

## Alternativas

- Un rol `guest` en el enum: obliga a revisar toda política y función que compara roles.
- Responder distinto cuando el nombre no existe («no encontramos a esa persona»): deja tantear nombres.
- Agregar a la persona sin aceptación: contra lo pedido, y expone a cualquiera a ser agregado a espacios ajenos.
- Mover un área copiándola: pierde el historial y rompe ids que usan llaves y widgets.

## Consecuencias

- Una tabla nueva con `(area_id, workspace_id)` debe declarar `ON UPDATE CASCADE` o mover un área fallará (hay prueba).
- Mover un área a un espacio da vista a todos sus administradores; la pantalla lo avisa.
- Quien invita y la invitada solo se enteran de la existencia de la cuenta cuando ella responde.
