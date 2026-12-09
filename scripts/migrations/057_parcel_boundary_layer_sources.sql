-- 057_parcel_boundary_layer_sources.sql
-- Parcel outlines in every state (product owner, 2026-12-09, verbatim: "Yes
-- outlines on all properties"). One parcel_boundary_sources row for each
-- official government parcel layer the attribute enrichment already reads
-- and harvesters/boundary/sources.py LAYER_SOURCES turns into a boundary
-- source (exact identifier join, polygons read live 2026-12-09).
--
-- NOT APPLIED. Needs migration 034 (the boundary tables) first; 035 is not
-- required (these sources are refreshed as one whole-layer read each).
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
  ('co_oit_public_parcels', 'CO', 'Colorado Governor''s Office of Information Technology (OIT) GIS',
   'Colorado Public Parcels (Colorado_Public_Parcel_Composite)', true,
   'Colorado Governor''s Office of Information Technology (OIT) GIS', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://gis.colorado.gov/public/rest/services/Address_and_Parcel/Colorado_Public_Parcels/FeatureServer/0',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('la_ebr_tax_parcels', 'LA', 'East Baton Rouge Parish Assessor (Open Data BR)',
   'Tax Parcel (data.brla.gov ei2c-krsr)', true,
   'East Baton Rouge Parish Assessor (Open Data BR)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The dataset''s own metadata states Public Domain (attribution EBR Parish Assessor); shown under the owner''s interim decision while the product is free.', '', 'https://data.brla.gov/d/ei2c-krsr',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('mo_stl_parcels_coordinates', 'MO', 'City of St. Louis Assessor (parcel GIS)',
   'Assessor_Public_Parcels MapServer layer 11 (Parcels)', true,
   'City of St. Louis Assessor (parcel GIS)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://maps8.stlouis-mo.gov/arcgis/rest/services/ASSESSOR/Assessor_Public_Parcels/MapServer/11',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('mi_wayne_county_parcels', 'MI', 'Wayne County, Michigan (County GIS)',
   'Parcels_AssessmentData FeatureServer layer 0 (ParcelsFINAL5)', true,
   'Wayne County, Michigan (County GIS)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://services1.arcgis.com/b6rkZNtCd6Mx2gvB/ArcGIS/rest/services/Parcels_AssessmentData/FeatureServer/0',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('mi_detroit_assessor_parcels', 'MI', 'City of Detroit, Office of the Assessor',
   'Parcels (Current) - parcel_file_current FeatureServer layer 0', true,
   'City of Detroit, Office of the Assessor', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://services2.arcgis.com/qvkbeam7Wirps6zC/ArcGIS/rest/services/parcel_file_current/FeatureServer/0',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('ok_oklahoma_county_parcels', 'OK', 'Oklahoma County (GIS Hub, Assessor tax parcels)',
   'Tax Parcels Public - TaxParcelsPublics_view FeatureServer layer 0', true,
   'Oklahoma County (GIS Hub, Assessor tax parcels)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://services8.arcgis.com/euhkr1dAJeQBIjV0/arcgis/rest/services/TaxParcelsPublics_view/FeatureServer/0',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('ok_okc_government_owned_parcels', 'OK', 'City of Oklahoma City (GIS)',
   'Oklahoma Government Owned Properties (Government_Owned_Properties FeatureServer layer 0)', true,
   'City of Oklahoma City (GIS)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://services5.arcgis.com/2mOVdIcRtNH2JsSF/arcgis/rest/services/Government_Owned_Properties/FeatureServer/0',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('az_maricopa_assessor_parcels', 'AZ', 'Maricopa County Assessor''s Office',
   'Parcels - Assessor ArcGIS MapServer layer 0', true,
   'Maricopa County Assessor''s Office', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://gis.mcassessor.maricopa.gov/arcgis/rest/services/Parcels/MapServer/0',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('pa_fayette_pasda_parcels', 'PA', 'Fayette County, PA (published on PASDA, Penn State)',
   'Fayette County Parcels region 202602 (PASDA FayetteCounty MapServer layer 2)', true,
   'Fayette County, PA (published on PASDA, Penn State)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://mapservices.pasda.psu.edu/server/rest/services/pasda/FayetteCounty/MapServer/2',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('sc_horry_county_parcels', 'SC', 'Horry County, SC (GIS open data)',
   'OpenData Parcels FeatureServer layer 0', true,
   'Horry County, SC (GIS open data)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://gisportal.horrycounty.org/server/rest/services/OpenData/Parcels/FeatureServer/0',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('sc_horry_assessor_parcels', 'SC', 'Horry County, SC (Assessor parcel data on the county''s public GIS)',
   'Public/HorryCountyGIS MapServer layer 24 (Parcels)', true,
   'Horry County, SC (Assessor parcel data on the county''s public GIS)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://www.horrycounty.org/gispublic/rest/services/Public/HorryCountyGIS/MapServer/24',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('sc_oconee_county_parcels', 'SC', 'Oconee County, SC (GIS)',
   'OconeeCounty_Parcel_Jan2026 FeatureServer layer 0', true,
   'Oconee County, SC (GIS)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://services1.arcgis.com/UOvRn2Rvzysthh3i/arcgis/rest/services/OconeeCounty_Parcel_Jan2026/FeatureServer/0',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('tx_hcad_parcels', 'TX', 'Harris Central Appraisal District (Harris County GIS)',
   'HCAD Parcels (gis.hctx.net HCAD/Parcels MapServer layer 0)', true,
   'Harris Central Appraisal District (Harris County GIS)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://www.gis.hctx.net/arcgis/rest/services/HCAD/Parcels/MapServer/0',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('tx_tarrant_parcels', 'TX', 'Tarrant Appraisal District parcels (published by the City of Fort Worth)',
   'Parcels_Public_Vview FeatureServer layer 0 (ArcGIS item c1c7c1d338514fc4b9e1d24b6e28808b)', true,
   'Tarrant Appraisal District parcels (published by the City of Fort Worth)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://services5.arcgis.com/3ddLCBXe1bRt7mzj/arcgis/rest/services/Parcels_Public_Vview/FeatureServer/0',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('tx_hunt_cad_parcels', 'TX', 'Hunt Central Appraisal District (GIS hosted by BIS Consultants)',
   'HuntCADWebService - Parcels', true,
   'Hunt Central Appraisal District (GIS hosted by BIS Consultants)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://services3.arcgis.com/GIIiqmeq0npieHV9/arcgis/rest/services/HuntCADWebService/FeatureServer/0',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('tx_harrison_cad_parcels', 'TX', 'Harrison Central Appraisal District (GIS hosted by BIS Consultants)',
   'HarrisonCADWebService - Parcels', true,
   'Harrison Central Appraisal District (GIS hosted by BIS Consultants)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://services5.arcgis.com/9EzFuq4pvjRgSIO3/arcgis/rest/services/HarrisonCADWebService/FeatureServer/0',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('tx_grimes_cad_parcels', 'TX', 'Grimes Central Appraisal District (GIS hosted by BIS Consultants)',
   'GrimesCADWebService - Parcels', true,
   'Grimes Central Appraisal District (GIS hosted by BIS Consultants)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://services8.arcgis.com/fpr21jaV02YtR7tv/arcgis/rest/services/GrimesCADWebService/FeatureServer/0',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('tx_bandera_cad_parcels', 'TX', 'Bandera Central Appraisal District (GIS hosted by BIS Consultants)',
   'BanderaCADWebService - Parcels', true,
   'Bandera Central Appraisal District (GIS hosted by BIS Consultants)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://services7.arcgis.com/ZbeB5GO8asJXJb2R/arcgis/rest/services/BanderaCADWebService/FeatureServer/0',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('tx_smith_parcels', 'TX', 'Smith County 9-1-1 District parcels (SCAD tax accounts)',
   'Parcels FeatureServer layer 0', true,
   'Smith County 9-1-1 District parcels (SCAD tax accounts)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://services5.arcgis.com/KgTmADyzXWOLUPKd/arcgis/rest/services/Parcels/FeatureServer/0',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('tx_bowie_parcels', 'TX', 'Bowie Central Appraisal District parcels (published through Texarkana Water Utilities)',
   'Parcel_Publishing_Public FeatureServer layer 3 (Tax Parcels)', true,
   'Bowie Central Appraisal District parcels (published through Texarkana Water Utilities)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://utility.arcgis.com/usrsvcs/servers/272b76538ed545d7b63f9b447f0a626c/rest/services/Parcel_Publishing_Public/FeatureServer/3',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09')
on conflict (source_id) do nothing;
