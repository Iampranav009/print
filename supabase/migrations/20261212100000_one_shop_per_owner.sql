-- Self-serve vendor signup: each account owns at most one shop, enforced so a
-- double-submitted "create shop" can't make two. Fails loudly if duplicates
-- already exist (resolve them first).
create unique index if not exists uniq_shops_owner on public.shops (owner_id) where owner_id is not null;
