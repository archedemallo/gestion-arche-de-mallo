-- ============================================================
-- 071_activite_base.sql
--
-- Activité quotidienne de la base (évite la mise en pause du plan gratuit
-- Supabase après 7 jours de faible activité).
--
-- POURQUOI : le keepalive GitHub lisait la table « animaux » avec la clé
-- publique (anon). Or depuis 026_auth_rls_suivi.sql, la RLS masque toutes les
-- lignes sans connexion : la requête répond 200 avec [] et ne fait presque
-- rien dans la base. Supabase ne la compte pas de façon fiable comme activité.
--
-- Cette fonction fait un vrai travail dans la base (une écriture minuscule +
-- des comptages sur plusieurs tables). Elle ne renvoie AUCUNE donnée de
-- l'association (seulement { ok, passages }).
--
-- À exécuter UNE FOIS dans Supabase : SQL Editor > New query > Run.
-- Sans danger si exécutée plusieurs fois.
--
-- Vérification après exécution (doit renvoyer {"ok": true, "passages": N}) :
--   select public.activite_base();
-- ============================================================

create table if not exists public.activite_base (
    id int primary key default 1 check (id = 1),
    dernier_passage timestamptz not null default now(),
    passages bigint not null default 0
);

-- RLS activée et AUCUNE politique : table inaccessible depuis l'API.
-- Seule la fonction ci-dessous (security definer) peut y écrire.
alter table public.activite_base enable row level security;
revoke all on public.activite_base from anon, authenticated;

create or replace function public.activite_base()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
    n_animaux bigint := 0;
    n_profils bigint := 0;
    n_personnes bigint := 0;
    p bigint;
begin
    -- Comptages réels (résultats non renvoyés). Chaque bloc est protégé :
    -- une table absente ne fait jamais échouer la fonction.
    begin select count(*) into n_animaux   from public.animaux;       exception when undefined_table then null; end;
    begin select count(*) into n_profils   from public.profils_suivi; exception when undefined_table then null; end;
    begin select count(*) into n_personnes from public.personnes;     exception when undefined_table then null; end;

    insert into public.activite_base (id, dernier_passage, passages)
    values (1, now(), 1)
    on conflict (id) do update
        set dernier_passage = now(),
            passages = public.activite_base.passages + 1
    returning passages into p;

    return jsonb_build_object('ok', true, 'passages', p);
end
$$;

revoke all on function public.activite_base() from public;
grant execute on function public.activite_base() to anon, authenticated;
