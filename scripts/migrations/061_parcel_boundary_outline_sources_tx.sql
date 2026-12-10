-- 061_parcel_boundary_outline_sources_tx.sql
-- Parcel outlines in all states (product owner, 2026-12-09, verbatim:
-- "Outlines in all states", after "Yes outlines on all properties"). One
-- parcel_boundary_sources row for each official county / city /
-- appraisal-district parcel POLYGON layer added as an outline-only source in
-- harvesters/enrichment/sources.py OUTLINE_SOURCE_IDS_2026_12_09_TX (ten more Texas
-- appraisal-district layers) and turned
-- into a boundary source by harvesters/boundary/sources.py LAYER_SOURCE_IDS
-- (exact identifier join; geometry type, fields and identifier read live and
-- sample-matched 2026-12-09). Same shape as 057.
--
-- NOT APPLIED. Needs migration 034 (the boundary tables) first; independent
-- of 057 (no row here references a 057 row).
--
-- Seeded from data/source_approvals.csv (a test pins these values equal).
-- display_approved = true is the owner's interim display decision while the
-- product is free (data/source_permissions.csv: dataset
-- parcel_boundary_geometry, OWNER_PERMISSION_REQUIRED /
-- INTERNAL_RISK_ACCEPTANCE, excluded_from_paid_tier, expires 2027-04-12).
-- The sources publish no reuse licence, so the licence columns stay empty.
--
-- Additive only. ON CONFLICT DO NOTHING: re-applying never overwrites a row's
-- refresh state, and nothing here touches a stored boundary or deletes.
--
-- Reversible (manual), only while no boundary references these sources:
--   delete the rows whose source_id is listed below from
--   public.parcel_boundary_sources.

insert into public.parcel_boundary_sources
  (source_id, state, provider, dataset, display_approved, credit, license_name, license_url, change_notice,
   disclaimer, disclaimer_url, metadata_url, expected_refresh_cadence, reviewed_on)
values
  ('tx_navarro_cad_parcels', 'TX', 'Navarro Central Appraisal District (GIS hosted by Pritchard & Abbott)',
   'NavarroCADPublic MapServer layer 0 (tax parcels joined to accounts)', true,
   'Navarro Central Appraisal District (GIS hosted by Pritchard & Abbott)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://gisdata.pandai.com/pamaps01/rest/services/Navarro/NavarroCADPublic/MapServer/0',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('tx_galveston_cad_parcels', 'TX', 'Galveston Central Appraisal District parcels (published on ArcGIS Online by COG_GIS_Admin)',
   'Galveston_County_Appraisal_District_Parcels_and_Lot_Lines FeatureServer layer 2', true,
   'Galveston Central Appraisal District parcels (published on ArcGIS Online by COG_GIS_Admin)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://services2.arcgis.com/uGo7PKALPg93ZiO2/arcgis/rest/services/Galveston_County_Appraisal_District_Parcels_and_Lot_Lines/FeatureServer/2',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('tx_jefferson_cad_parcels', 'TX', 'Jefferson Central Appraisal District parcels (published by the Port of Beaumont)',
   'JCADTXFeatures FeatureServer layer 4 (JCAD Parcels)', true,
   'Jefferson Central Appraisal District parcels (published by the Port of Beaumont)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://services.arcgis.com/ZXAF35aJr7XcgDMv/arcgis/rest/services/JCADTXFeatures/FeatureServer/4',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('tx_liberty_cad_parcels', 'TX', 'Liberty County Central Appraisal District (GIS hosted by BIS Consultants)',
   'LibertyCADWebService - Parcels', true,
   'Liberty County Central Appraisal District (GIS hosted by BIS Consultants)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://services3.arcgis.com/LbQai106UcFy2LlR/arcgis/rest/services/LibertyCADWebService/FeatureServer/0',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('tx_bexar_cad_parcels', 'TX', 'Bexar Appraisal District (its own map server)',
   'PAMapSearch MapServer layer 6 (parcels)', true,
   'Bexar Appraisal District (its own map server)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://maps.bcad.org/arcgis/rest/services/PAMapSearch/MapServer/6',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('tx_hidalgo_rgv911_parcels', 'TX', 'Hidalgo County appraisal parcels (published by the Rio Grande Valley 911 district)',
   'RGV911_Web_Apps_MIL1 MapServer layer 7 (parcels)', true,
   'Hidalgo County appraisal parcels (published by the Rio Grande Valley 911 district)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://gis.rgv911.org/server/rest/services/RGV911_Web_Apps_MIL1/MapServer/7',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('tx_victoria_cad_parcels', 'TX', 'Victoria Central Appraisal District (GIS hosted by BIS Consultants)',
   'VictoriaCADWebService - Parcels', true,
   'Victoria Central Appraisal District (GIS hosted by BIS Consultants)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://services6.arcgis.com/TFRbpkUZXMMkfhmY/arcgis/rest/services/VictoriaCADWebService/FeatureServer/0',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('tx_mclennan_waco_parcels', 'TX', 'McLennan County appraisal parcels (published by the City of Waco GIS)',
   'Parcels MapServer layer 0', true,
   'McLennan County appraisal parcels (published by the City of Waco GIS)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://gis.wacotx.gov/server/rest/services/Parcels/MapServer/0',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('tx_cameron_brownsville_parcels', 'TX', 'Cameron County Appraisal District parcels (published by the City of Brownsville GIS)',
   'Hosted/CameronCAD_Parcels_Sep2026 FeatureServer layer 0', true,
   'Cameron County Appraisal District parcels (published by the City of Brownsville GIS)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://cobgis.brownsvilletx.gov/arcgis/rest/services/Hosted/CameronCAD_Parcels_Sep2026/FeatureServer/0',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('tx_ector_cad_parcels', 'TX', 'Ector County Appraisal District (GIS hosted by its software vendor cama.io)',
   'Ector/EctorCounty_Basemap MapServer layer 0 (parcels)', true,
   'Ector County Appraisal District (GIS hosted by its software vendor cama.io)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://gis11.cama.io/arcgis/rest/services/Ector/EctorCounty_Basemap/MapServer/0',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09')
on conflict (source_id) do nothing;
