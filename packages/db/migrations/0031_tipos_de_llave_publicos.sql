-- 0028 vuelve a definir esta restricción, así que los tipos públicos se admiten después.
alter table agent_keys drop constraint agent_keys_kind_check;
alter table agent_keys add constraint agent_keys_kind_check
  check (kind in ('llave', 'oauth', 'widget', 'conector', 'enlace', 'webhook'));

alter table agent_keys drop constraint agent_keys_secret_check;
alter table agent_keys add constraint agent_keys_secret_check
  check (deleted_at is not null or (kind in ('llave', 'widget', 'enlace')) = (token_hash is not null and prefix is not null));
