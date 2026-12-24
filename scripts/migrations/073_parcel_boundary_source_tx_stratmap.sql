-- 073_parcel_boundary_source_tx_stratmap.sql
-- Texas parcel outlines where no appraisal-district layer reaches (product
-- owner, 2026-12-24: "We need outlines on texas now"). One
-- parcel_boundary_sources row for TxGIO's StratMap Land Parcels, the county
-- shapefiles TxGIO publishes under CC0 1.0 (its own catalogue record for
-- every Land Parcels collection, read 2026-12-24). harvesters/boundary/
-- sources.py turns it into a boundary source for the Texas counties no
-- appraisal-district outline layer covers (the CAD layers stay first), read
-- one county file at a time by scripts/parcel_boundary_refresh.py.
--
-- NOT APPLIED. Needs migration 034 (the boundary tables) first; independent
-- of 057-061. Without this row the refresh refuses the source before any
-- download.
--
-- Seeded from data/source_approvals.csv (a test pins these values equal).
-- display_approved = true: a published licence (CC0 1.0) allows display;
-- the credit acknowledges TxGIO and the appraisal district, as TWDB asks.
--
-- Additive only. ON CONFLICT DO NOTHING: re-applying never overwrites the
-- row's refresh state, and nothing here touches a stored boundary or deletes.
--
-- Reversible (manual), only while no boundary references the source:
--   delete the row whose source_id is 'tx_txgio_stratmap_parcels' from
--   public.parcel_boundary_sources.

insert into public.parcel_boundary_sources
  (source_id, state, provider, dataset, display_approved, credit, license_name, license_url, change_notice,
   disclaimer, disclaimer_url, metadata_url, expected_refresh_cadence, reviewed_on)
values
  ('tx_txgio_stratmap_parcels', 'TX', 'Texas Geographic Information Office (TxGIO, Texas Water Development Board)',
   'StratMap Land Parcels 2026 (TxGIO DataHub, one shapefile per county)', true,
   'Texas Geographic Information Office (TxGIO) StratMap, from the county appraisal district',
   'CC0 1.0', 'https://creativecommons.org/publicdomain/zero/1.0/',
   'Parcel boundaries as TxGIO published them (WGS 84), simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by the county''s parcel identifier only (the same rule the property-fact enrichment uses)',
   'Outline is approximate, not a survey: TxGIO says the land parcels are not survey grade and should not be used for legal purposes, and that it does not edit the appraisal districts'' geometry.',
   'https://geographic.texas.gov/site-policies.html', 'https://geographic.texas.gov/stratmap/land-parcels.html',
   'About yearly (TxGIO collects the appraisal districts'' parcels annually)', date '2026-12-24')
on conflict (source_id) do nothing;
