-- 085_parcel_boundary_source_waukesha.sql (applied 2026-12-30)
-- Parcel outlines on every state (product owner, 2026-12-30: "Do all the outlines, do
-- everything"). One parcel_boundary_sources row for Waukesha County WI, read from the same
-- statewide V12 layer as wi_sco_v12_parcels but keyed on the full PARCELID (the municipality
-- code included), which the statewide entry's digits rule drops. Credit, licence and notices
-- are the statewide layer's own (migration 058). harvesters/enrichment/sources.py
-- OUTLINE_SOURCE_IDS_2026_12_30_WI; refreshed by .github/workflows/parcel-boundaries-layers.yml.
--
-- Seeded from data/source_approvals.csv. Additive: ON CONFLICT DO NOTHING keeps any refresh
-- state; nothing touches a stored boundary or deletes.
-- Reversible (manual), only while no boundary references the source: delete this row.

insert into public.parcel_boundary_sources
  (source_id, state, provider, dataset, display_approved, credit, license_name, license_url, change_notice,
   disclaimer, disclaimer_url, metadata_url, expected_refresh_cadence, reviewed_on)
values
  ('wi_v12_waukesha_parcels', 'WI', 'Wisconsin State Cartographer''s Office / Wisconsin Land Information Program (DOA)',
   'V12 Statewide Parcel Map Database (V1200_WisconsinParcels_2026)', true,
   'Wisconsin State Cartographer''s Office / Wisconsin Land Information Program (DOA)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://services3.arcgis.com/n6uYoouQZW75n5WI/arcgis/rest/services/Wisconsin_Statewide_Parcels_DB/FeatureServer/0',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09')
on conflict (source_id) do nothing;
