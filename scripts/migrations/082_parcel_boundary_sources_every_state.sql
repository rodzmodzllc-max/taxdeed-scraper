-- 082_parcel_boundary_sources_every_state.sql
-- Parcel outlines on every state (product owner, 2026-12-30, verbatim: "The outlines
-- should be on every state"). One parcel_boundary_sources row per official county parcel
-- layer added for counties that had none: Monroe PA (PASDA, Use_Constraints 'None'),
-- Schuylkill PA, Jefferson MO, Albany WY, Arapahoe CO and Orleans LA (no published
-- licence: shown under the owner's interim acceptance of 2026-12-09, excluded from the
-- paid tier, expires 2027-04-12). harvesters/enrichment/sources.py
-- OUTLINE_SOURCE_IDS_2026_12_30; refreshed by .github/workflows/parcel-boundaries-layers.yml.
--
-- Also records Calhoun County AL's renamed service (Parcel_Viewer_IPV is gone; the same
-- 'Owner Parcels' layer is ParcelViewer layer 67) in its dataset and metadata URL.
--
-- Seeded from data/source_approvals.csv. Additive: ON CONFLICT DO NOTHING keeps any
-- refresh state; nothing touches a stored boundary or deletes.
-- Reversible (manual), only while no boundary references the source: delete those six rows.

insert into public.parcel_boundary_sources
  (source_id, state, provider, dataset, display_approved, credit, license_name, license_url, change_notice,
   disclaimer, disclaimer_url, metadata_url, expected_refresh_cadence, reviewed_on)
values
  ('pa_monroe_pasda_parcels', 'PA', 'Monroe County, PA (GIS, published on PASDA)',
   'Monroe County Parcels 202203 (PASDA MonroeCounty MapServer layer 1)', true,
   'Monroe County, PA GIS (via PASDA)',
   'PASDA metadata: Access and Use Constraints ''None''', 'https://www.pasda.psu.edu/uci/FullMetadataDisplay.aspx?file=MonroeCounty_Parcels202203.xml',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only',
   'Outline is approximate, not a survey: it is for orientation only and does not show ownership or title.',
   'https://www.pasda.psu.edu/uci/FullMetadataDisplay.aspx?file=MonroeCounty_Parcels202203.xml', 'https://www.pasda.psu.edu/uci/FullMetadataDisplay.aspx?file=MonroeCounty_Parcels202203.xml',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-30'),
  ('pa_schuylkill_county_parcels', 'PA', 'Schuylkill County, PA (County GIS)',
   'Hosted/Parcels_02_2026 FeatureServer layer 0 (Parcels, outline only)', true,
   'Schuylkill County, PA (County GIS)',
   '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.',
   '', 'https://services.co.schuylkill.pa.us/arcgis/rest/services/Hosted/Parcels_02_2026/FeatureServer/0',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-30'),
  ('mo_jefferson_county_parcels', 'MO', 'Jefferson County, Missouri (County GIS)',
   'Tax_Parcels FeatureServer layer 2 (county ArcGIS Online)', true,
   'Jefferson County, Missouri (County GIS)',
   '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.',
   '', 'https://services1.arcgis.com/Ur3TPhgM56qvxaar/arcgis/rest/services/Tax_Parcels/FeatureServer/2',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-30'),
  ('wy_albany_county_parcels', 'WY', 'Albany County, Wyoming (County GIS)',
   'Ownership_As_of_7_27_2026 FeatureServer layer 0 (county ArcGIS Online)', true,
   'Albany County, Wyoming (County GIS)',
   '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.',
   '', 'https://services1.arcgis.com/EmwrhKkmuQhTATzU/arcgis/rest/services/Ownership_As_of_7_27_2026/FeatureServer/0',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-30'),
  ('co_arapahoe_county_parcels', 'CO', 'Arapahoe County, Colorado (County GIS open data)',
   'OpenDataService FeatureServer layer 0 (Parcels)', true,
   'Arapahoe County, Colorado (County GIS open data)',
   '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.',
   '', 'https://gis.arapahoegov.com/arcgis/rest/services/OpenDataService/FeatureServer/0',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-30'),
  ('la_orleans_parcels', 'LA', 'City of New Orleans (GIS)',
   'apps/property3 MapServer layer 15 (Property Information [Parcels])', true,
   'City of New Orleans (GIS)',
   '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.',
   '', 'https://gis.nola.gov/arcgis/rest/services/apps/property3/MapServer/15',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-30')
on conflict (source_id) do nothing;

update public.parcel_boundary_sources
   set dataset = 'ParcelViewer MapServer layer 67 ''Owner Parcels''',
       metadata_url = 'https://gis.calhouncounty.org/arcgis/rest/services/ParcelViewer/MapServer/67'
 where source_id = 'al_calhoun_county_parcels';
