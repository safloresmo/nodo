-- «Deseados» pasa a llamarse «Por comprar». Solo cambia lo que sigue con el nombre exacto de fábrica: quien le puso otro nombre lo
-- conserva. La clave «deseados», los registros, los enlaces y los permisos no cambian. Un tablero sin editar sigue sin editar.
update dashboards d
   set name = 'Por comprar', version = d.version + 1,
       factory_version = case when d.version = coalesce(d.factory_version, 1) then d.version + 1 else d.factory_version end
  from areas a
 where a.id = d.area_id and a.module = 'deseados' and d.name = 'Deseados';
update collections c
   set name = 'Por comprar', version = c.version + 1
  from areas a
 where a.id = c.area_id and a.module = 'deseados' and c.key = 'deseados' and c.name = 'Deseados';
update areas set name = 'Por comprar', version = version + 1 where module = 'deseados' and name = 'Deseados';
