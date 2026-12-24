-- 074_parcel_boundary_sources_pa_pasda.sql
-- Pennsylvania parcel outlines where no source reached yet (product owner,
-- 2026-12-24: outlines on all properties; standing rule: free official
-- sources whose terms allow reuse are added without asking). One
-- parcel_boundary_sources row per county parcel layer published on PASDA
-- (Pennsylvania Spatial Data Access, Penn State) whose PASDA metadata sets
-- Access_Constraints 'None' and no reuse restriction: Philadelphia (Water
-- Department parcels, BRT account), Blair, Dauphin, Erie, Mercer and Venango.
-- harvesters/boundary/sources.py turns each into an outline-only boundary
-- source (harvesters/enrichment/sources.py OUTLINE_SOURCE_IDS_2026_12_24_PA),
-- refreshed by .github/workflows/parcel-boundaries-layers.yml.
--
-- NOT APPLIED. Needs migration 034 (the boundary tables) first; independent
-- of 057-073. Without its row the refresh refuses a source before any request.
--
-- Seeded from data/source_approvals.csv (a test pins these values equal).
-- display_approved = true: the publisher's own terms set no access or reuse
-- constraint; every outline carries the credit, the change notice and the
-- "approximate, not a survey" disclaimer.
--
-- Additive only. ON CONFLICT DO NOTHING: re-applying never overwrites a row's
-- refresh state, and nothing here touches a stored boundary or deletes.
--
-- Reversible (manual), only while no boundary references the source:
--   delete those six source_id rows from public.parcel_boundary_sources.

insert into public.parcel_boundary_sources
  (source_id, state, provider, dataset, display_approved, credit, license_name, license_url, change_notice,
   disclaimer, disclaimer_url, metadata_url, expected_refresh_cadence, reviewed_on)
values
  ('pa_philadelphia_pwd_parcels', 'PA', 'City of Philadelphia (Water Department parcels, Department of Records)',
   'Philly Water PWD PARCELS 2025 (PASDA CityPhillyWater MapServer layer 5)', true,
   'City of Philadelphia, Water Department parcels (via PASDA)',
   'PASDA metadata: Access and Use Constraints ''None''', 'https://www.pasda.psu.edu/uci/FullMetadataDisplay.aspx?file=PhillyWater_PWD_PARCELS2025.xml',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only',
   'Outline is approximate, not a survey: it is for orientation only and does not show ownership or title.',
   'https://www.pasda.psu.edu/uci/FullMetadataDisplay.aspx?file=PhillyWater_PWD_PARCELS2025.xml', 'https://www.pasda.psu.edu/uci/FullMetadataDisplay.aspx?file=PhillyWater_PWD_PARCELS2025.xml',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-24'),
  ('pa_blair_pasda_parcels', 'PA', 'Blair County, PA (GIS Department / Assessment Office, published on PASDA)',
   'Blair County Parcels 202606 (PASDA BlairCounty MapServer layer 2)', true,
   'Blair County, PA GIS Department and Assessment Office (via PASDA)',
   'PASDA metadata: Access Constraints ''None'' (no-warranty use terms)', 'https://www.pasda.psu.edu/uci/FullMetadataDisplay.aspx?file=BlairCounty_Parcels202606.xml',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only',
   'Outline is approximate, not a survey: it is for orientation only and does not show ownership or title. Blair County says the boundaries are approximate and not accurate to surveying standards.',
   'https://www.pasda.psu.edu/uci/FullMetadataDisplay.aspx?file=BlairCounty_Parcels202606.xml', 'https://www.pasda.psu.edu/uci/FullMetadataDisplay.aspx?file=BlairCounty_Parcels202606.xml',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-24'),
  ('pa_dauphin_pasda_parcels', 'PA', 'Dauphin County, PA (Information Technology / Tax Assessment, published on PASDA)',
   'DauphinCountyParcels202205 (PASDA DauphinCounty MapServer layer 0)', true,
   'Dauphin County, PA Information Technology and Tax Assessment (via PASDA)',
   'PASDA metadata: Access Constraints ''None'' (reference-use terms)', 'https://www.pasda.psu.edu/uci/FullMetadataDisplay.aspx?file=DauphinCountyParcels202205.xml',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only',
   'Outline is approximate, not a survey: it is for orientation only and does not show ownership or title. Dauphin County says a survey should be obtained where precise accuracy is required.',
   'https://www.pasda.psu.edu/uci/FullMetadataDisplay.aspx?file=DauphinCountyParcels202205.xml', 'https://www.pasda.psu.edu/uci/FullMetadataDisplay.aspx?file=DauphinCountyParcels202205.xml',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-24'),
  ('pa_erie_pasda_parcels', 'PA', 'Erie County, PA (published on PASDA)',
   'Erie County Parcels 202612 (PASDA ErieCountyParcels MapServer layer 0)', true,
   'Erie County, PA (via PASDA)',
   'PASDA metadata: Access Constraints ''None'' (informational-use terms)', 'https://www.pasda.psu.edu/uci/FullMetadataDisplay.aspx?file=ErieCountyParcels202612.xml',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only',
   'Outline is approximate, not a survey: it is for orientation only and does not show ownership or title.',
   'https://www.pasda.psu.edu/uci/FullMetadataDisplay.aspx?file=ErieCountyParcels202612.xml', 'https://www.pasda.psu.edu/uci/FullMetadataDisplay.aspx?file=ErieCountyParcels202612.xml',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-24'),
  ('pa_mercer_pasda_parcels', 'PA', 'Mercer County, PA (GIS, published on PASDA)',
   'Mercer County Tax Parcels 202603 (PASDA MercerCounty MapServer layer 0)', true,
   'Mercer County, PA GIS (via PASDA)',
   'PASDA metadata: Access Constraints ''None'' (informational-use terms)', 'https://www.pasda.psu.edu/uci/FullMetadataDisplay.aspx?file=MercerCounty_TaxParcels202603.xml',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only',
   'Outline is approximate, not a survey: it is for orientation only and does not show ownership or title.',
   'https://www.pasda.psu.edu/uci/FullMetadataDisplay.aspx?file=MercerCounty_TaxParcels202603.xml', 'https://www.pasda.psu.edu/uci/FullMetadataDisplay.aspx?file=MercerCounty_TaxParcels202603.xml',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-24'),
  ('pa_venango_pasda_parcels', 'PA', 'Venango County, PA (GIS, published on PASDA)',
   'Venango Parcels 202306 (PASDA VenangoCounty MapServer layer 1)', true,
   'Venango County, PA GIS (via PASDA)',
   'PASDA metadata: Access and Use Constraints ''None''', 'https://www.pasda.psu.edu/uci/FullMetadataDisplay.aspx?file=VenangoParcels202306.xml',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only',
   'Outline is approximate, not a survey: it is for orientation only and does not show ownership or title.',
   'https://www.pasda.psu.edu/uci/FullMetadataDisplay.aspx?file=VenangoParcels202306.xml', 'https://www.pasda.psu.edu/uci/FullMetadataDisplay.aspx?file=VenangoParcels202306.xml',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-24')
on conflict (source_id) do nothing;
