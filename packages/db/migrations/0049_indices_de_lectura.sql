-- Índices de lectura: los listados piden los registros vivos de una colección del más nuevo al más viejo (por id, que es uuidv7)
-- y las lecturas por lote del libro buscaban sin índice. Solo se agregan; no cambia ningún dato.
create index if not exists records_vivos_por_id on records (collection_id, id desc) where not archived;
create index if not exists ledger_lote on ledger (batch) where batch is not null;
