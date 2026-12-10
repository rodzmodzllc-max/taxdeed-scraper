-- 060_parcel_boundary_shared_parcel.sql
-- One parcel outline for every listing on that parcel. Written, NOT applied.
--
-- Until now a source feature could be attached to ONE property only
-- (034: constraint parcel_boundaries_one_feature unique (source_id,
-- source_dataset, source_feature_id)). Where several listings sit on the same
-- parcel - state-held tax-lien certificates, one per tax year; several
-- certificates on one parcel - the refresh plan marked every one of them
-- ambiguous and none got an outline, and the writer refused a second
-- property for a feature ('feature_already_attached').
--
-- The rule now (harvesters/boundary/plan.py does the same before writing):
-- one feature may serve several properties ONLY when they all carry the SAME
-- identifier in the same state and county. Records with different
-- identifiers never share a feature; a key that hits two or more features
-- stays ambiguous and attaches nothing (unchanged, in the plan).
--
-- What this changes:
-- * parcel_boundaries.match_key (new, nullable): the normalized identifier
--   the feature was joined on, written by the refresh. Rows written before
--   060 keep NULL; nothing is backfilled or rewritten.
-- * parcel_boundaries_one_feature (the unique constraint) is replaced by:
--   - parcel_boundaries_feature_idx, a plain index on the same columns;
--   - parcel_boundaries_one_parcel_per_feature, a trigger that refuses a row
--     whose feature is already attached to another property under a
--     different (state, county, match_key) - raised as unique_violation, so
--     the writer still counts it as feature_already_attached. A row without
--     match_key keeps exactly the old rule (no other property may hold the
--     feature). A pre-060 row (match_key NULL) counts as the same parcel only
--     when its state and county equal the new row's and its stored parcel
--     equals the new row's with only separators and letter case ignored.
--     Concurrent writers for one feature are serialized by an advisory lock.
-- * upsert_parcel_boundaries(): also stores match_key. Same signature,
--   grants and counts; nothing deleted.
--
-- get_property_boundary() is unchanged: it reads one row per property
-- (property_id is still the primary key), so each property still gets its own
-- outline, with its own source credit.
--
-- Nothing here deletes or rewrites a stored boundary. Safe to apply twice.

alter table public.parcel_boundaries add column if not exists match_key text;

create index if not exists parcel_boundaries_feature_idx
  on public.parcel_boundaries (source_id, source_dataset, source_feature_id);

create or replace function public.parcel_boundaries_one_parcel_per_feature()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(
    'parcel_boundaries|' || new.source_id || '|' || new.source_dataset || '|' || new.source_feature_id, 0));
  if exists (
    select 1 from public.parcel_boundaries b
     where b.source_id = new.source_id
       and b.source_dataset = new.source_dataset
       and b.source_feature_id = new.source_feature_id
       and b.property_id <> new.property_id
       and not (
         new.match_key is not null
         and b.state is not distinct from new.state
         and b.county is not distinct from new.county
         and (b.match_key = new.match_key
              or (b.match_key is null
                  and upper(regexp_replace(b.parcel, '[^0-9A-Za-z]', '', 'g'))
                    = upper(regexp_replace(new.parcel, '[^0-9A-Za-z]', '', 'g'))))
       )
  ) then
    raise exception 'source feature % is already attached to a different parcel', new.source_feature_id
      using errcode = 'unique_violation';
  end if;
  return new;
end;
$$;
revoke all on function public.parcel_boundaries_one_parcel_per_feature() from public, anon, authenticated;

drop trigger if exists parcel_boundaries_one_parcel_per_feature on public.parcel_boundaries;
create trigger parcel_boundaries_one_parcel_per_feature
  before insert or update of source_id, source_dataset, source_feature_id, state, county, parcel, match_key
  on public.parcel_boundaries
  for each row execute function public.parcel_boundaries_one_parcel_per_feature();

-- The trigger above now holds the rule; the one-property-per-feature unique
-- constraint is the narrow piece relaxed.
alter table public.parcel_boundaries drop constraint if exists parcel_boundaries_one_feature;

-- Writer path: as 035, also storing match_key. Nothing is deleted.
create or replace function public.upsert_parcel_boundaries(p_source_id text, p_rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r jsonb;
  g geometry;
  existing record;
  v_inserted boolean;
  n_insert int := 0; n_replace int := 0; n_unchanged int := 0;
  n_invalid int := 0; n_other_source int := 0; n_feature_taken int := 0; n_no_property int := 0;
begin
  if not exists (select 1 from public.parcel_boundary_sources where source_id = p_source_id) then
    raise exception 'unknown parcel boundary source %', p_source_id;
  end if;
  for r in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop
    if not exists (select 1 from public.properties where id = (r->>'property_id')::uuid) then
      n_no_property := n_no_property + 1; continue;
    end if;
    begin
      g := ST_SetSRID(ST_Multi(ST_GeomFromGeoJSON(r->'geometry')), 4326);
    exception when others then
      n_invalid := n_invalid + 1; continue;
    end;
    if g is null or GeometryType(g) <> 'MULTIPOLYGON' or not ST_IsValid(g) or ST_IsEmpty(g) then
      n_invalid := n_invalid + 1; continue;
    end if;
    select b.source_id, b.content_sha256 into existing
      from public.parcel_boundaries b where b.property_id = (r->>'property_id')::uuid;
    if found and existing.source_id <> p_source_id then
      n_other_source := n_other_source + 1; continue;
    end if;
    if found and existing.content_sha256 = r->>'content_sha256' then
      update public.parcel_boundaries set checked_at = now() where property_id = (r->>'property_id')::uuid;
      n_unchanged := n_unchanged + 1; continue;
    end if;
    begin
      insert into public.parcel_boundaries as b
        (property_id, state, county, parcel, source_id, source_dataset, source_feature_id, source_dataset_date,
         geom, match_method, simplify_tolerance_deg, source_observed_at, content_sha256, match_key)
      values ((r->>'property_id')::uuid, r->>'state', r->>'county', r->>'parcel', p_source_id,
              r->>'source_dataset', r->>'source_feature_id', nullif(r->>'source_dataset_date', '')::date,
              g, coalesce(r->>'match_method', 'EXACT_PARCEL_ID'),
              (r->>'simplify_tolerance_deg')::double precision, (r->>'source_observed_at')::timestamptz,
              r->>'content_sha256', nullif(btrim(coalesce(r->>'match_key', '')), ''))
      on conflict (property_id) do update
        set state = excluded.state, county = excluded.county, parcel = excluded.parcel,
            source_dataset = excluded.source_dataset, source_feature_id = excluded.source_feature_id,
            source_dataset_date = excluded.source_dataset_date,
            geom = excluded.geom, match_method = excluded.match_method,
            simplify_tolerance_deg = excluded.simplify_tolerance_deg,
            source_observed_at = excluded.source_observed_at, checked_at = now(),
            content_sha256 = excluded.content_sha256, match_key = excluded.match_key
        where b.source_id = excluded.source_id
      returning (xmax = 0) into v_inserted;
      if not found then n_other_source := n_other_source + 1;
      elsif v_inserted then n_insert := n_insert + 1;
      else n_replace := n_replace + 1; end if;
    exception when unique_violation then
      n_feature_taken := n_feature_taken + 1;
    end;
  end loop;
  return jsonb_build_object('inserted', n_insert, 'replaced', n_replace, 'unchanged', n_unchanged, 'invalid', n_invalid,
                            'kept_other_source', n_other_source, 'feature_already_attached', n_feature_taken,
                            'no_property', n_no_property, 'deleted', 0);
end;
$$;
revoke all on function public.upsert_parcel_boundaries(text, jsonb) from public, anon, authenticated;
grant execute on function public.upsert_parcel_boundaries(text, jsonb) to service_role;

-- DOWN (manual, in this order; deletes nothing):
--   1. re-create upsert_parcel_boundaries from 035_parcel_boundary_county_refresh.sql;
--   2. drop trigger if exists parcel_boundaries_one_parcel_per_feature on public.parcel_boundaries;
--      drop function if exists public.parcel_boundaries_one_parcel_per_feature();
--   3. the unique constraint can only come back once no feature is held by
--      more than one property. Check first:
--        select source_id, source_dataset, source_feature_id, count(*) from public.parcel_boundaries
--         group by 1, 2, 3 having count(*) > 1;
--      if that returns rows, those shared outlines must be reviewed by a person
--      before going further (this note does not remove them). Then:
--        alter table public.parcel_boundaries add constraint parcel_boundaries_one_feature
--          unique (source_id, source_dataset, source_feature_id);
--        drop index if exists public.parcel_boundaries_feature_idx;
--   4. optionally: alter table public.parcel_boundaries drop column match_key;
