-- 059_parcel_boundary_outline_sources.sql
-- Parcel outlines in all states (product owner, 2026-12-09, verbatim:
-- "Outlines in all states", after "Yes outlines on all properties"). One
-- parcel_boundary_sources row for each official county / city /
-- appraisal-district parcel POLYGON layer added as an outline-only source in
-- harvesters/enrichment/sources.py OUTLINE_SOURCE_IDS_2026_12_09 and turned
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
  ('pa_allegheny_county_parcels', 'PA', 'Allegheny County, PA (County GIS open data)',
   'OPENDATA/Parcels MapServer layer 0 (Parcel)', true,
   'Allegheny County, PA (County GIS open data)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://gisdata.alleghenycounty.us/arcgis/rest/services/OPENDATA/Parcels/MapServer/0',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('mo_kcmo_parcels', 'MO', 'City of Kansas City, Missouri (City GIS)',
   'AGOL MapServer layer 6 (Parcels)', true,
   'City of Kansas City, Missouri (City GIS)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://mapd.kcmo.org/kcgis/rest/services/AGOL/MapServer/6',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('mi_saginaw_county_parcels', 'MI', 'Saginaw County, Michigan (County GIS)',
   'County_Parcels FeatureServer layer 1 (County_Parcels_5_3_23)', true,
   'Saginaw County, Michigan (County GIS)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://services3.arcgis.com/CmHnqlf5e6ltOCrY/arcgis/rest/services/County_Parcels/FeatureServer/1',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('mi_battle_creek_parcels', 'MI', 'City of Battle Creek, Michigan (Assessor''s parcel layer)',
   'Parcels FeatureServer layer 2 (BC_Utility.DBO.Parcel)', true,
   'City of Battle Creek, Michigan (Assessor''s parcel layer)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://services6.arcgis.com/cuKwt0IKP5B84jop/arcgis/rest/services/Parcels/FeatureServer/2',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('tx_dallas_dcad_parcels', 'TX', 'Dallas Central Appraisal District parcels (published by the City of Dallas GIS)',
   'CurrentDcadParcels FeatureServer layer 0 (Current Dallas Appraisal Parcels)', true,
   'Dallas Central Appraisal District parcels (published by the City of Dallas GIS)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://services2.arcgis.com/rwnOSbfKSwyTBcwN/arcgis/rest/services/CurrentDcadParcels/FeatureServer/0',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('tx_trinity_cad_parcels', 'TX', 'Trinity Central Appraisal District (GIS hosted by BIS Consultants)',
   'TrinityCADWebService - Parcels', true,
   'Trinity Central Appraisal District (GIS hosted by BIS Consultants)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://services6.arcgis.com/hLftBSoB3mrzkhE4/arcgis/rest/services/TrinityCADWebService/FeatureServer/0',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('tx_orange_cad_parcels', 'TX', 'Orange County Appraisal District (GIS hosted by BIS Consultants)',
   'OrangeCADWebService - Parcels', true,
   'Orange County Appraisal District (GIS hosted by BIS Consultants)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://services3.arcgis.com/HiTjmoyc4HjgiceA/arcgis/rest/services/OrangeCADWebService/FeatureServer/0',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('tx_san_patricio_cad_parcels', 'TX', 'San Patricio County Appraisal District (GIS hosted by BIS Consultants)',
   'SanPatricioCADWebService - Parcels', true,
   'San Patricio County Appraisal District (GIS hosted by BIS Consultants)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://services8.arcgis.com/EPyTHdGc5BhnbNty/arcgis/rest/services/SanPatricioCADWebService/FeatureServer/0',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('tx_matagorda_cad_parcels', 'TX', 'Matagorda County Appraisal District (GIS hosted by BIS Consultants)',
   'MatagordaCADWebService - Parcels', true,
   'Matagorda County Appraisal District (GIS hosted by BIS Consultants)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://services7.arcgis.com/pOoGFPnvGO2DVZ5T/arcgis/rest/services/MatagordaCADWebService/FeatureServer/0',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('tx_san_jacinto_cad_parcels', 'TX', 'San Jacinto Central Appraisal District (GIS hosted by BIS Consultants)',
   'SanJacintoCADWebService - Parcels', true,
   'San Jacinto Central Appraisal District (GIS hosted by BIS Consultants)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://services8.arcgis.com/Cj28SFmpkCtGCeEQ/arcgis/rest/services/SanJacintoCADWebService/FeatureServer/0',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('tx_atascosa_cad_parcels', 'TX', 'Atascosa Central Appraisal District (GIS hosted by BIS Consultants)',
   'AtascosaCADWebService - Parcels', true,
   'Atascosa Central Appraisal District (GIS hosted by BIS Consultants)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://services8.arcgis.com/q1dyPay4QViMab9g/arcgis/rest/services/AtascosaCADWebService/FeatureServer/0',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('tx_starr_cad_parcels', 'TX', 'Starr County Appraisal District (GIS hosted by BIS Consultants)',
   'StarrCADWebService - Parcels', true,
   'Starr County Appraisal District (GIS hosted by BIS Consultants)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://services.arcgis.com/eeOR7tCg5imWJmGV/arcgis/rest/services/StarrCADWebService/FeatureServer/0',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('tx_dimmit_cad_parcels', 'TX', 'Dimmit County Appraisal District (GIS hosted by BIS Consultants)',
   'DimmitCADWebService - Parcels', true,
   'Dimmit County Appraisal District (GIS hosted by BIS Consultants)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://services8.arcgis.com/LnmYQjpj3hrjkj1L/arcgis/rest/services/DimmitCADWebService/FeatureServer/0',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('tx_el_paso_cad_parcels', 'TX', 'El Paso Central Appraisal District (GIS hosted by BIS Consultants)',
   'ElPasoCADWebService - Parcels', true,
   'El Paso Central Appraisal District (GIS hosted by BIS Consultants)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://services2.arcgis.com/fKvlzLJczghwPYHS/arcgis/rest/services/ElPasoCADWebService/FeatureServer/0',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('tx_gregg_cad_parcels', 'TX', 'Gregg Appraisal District (GIS hosted by BIS Consultants)',
   'GreggCADWebService - Parcels', true,
   'Gregg Appraisal District (GIS hosted by BIS Consultants)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://services7.arcgis.com/GGLRLGImTaR7VQAH/arcgis/rest/services/GreggCADWebService/FeatureServer/0',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('tx_lamar_cad_parcels', 'TX', 'Lamar County Appraisal District (GIS hosted by BIS Consultants)',
   'LamarCADWebService - Parcels', true,
   'Lamar County Appraisal District (GIS hosted by BIS Consultants)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://services3.arcgis.com/f4WhMvUzLwYd9QH8/arcgis/rest/services/LamarCADWebService/FeatureServer/0',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('tx_nueces_cad_parcels', 'TX', 'Nueces County Appraisal District (GIS hosted by BIS Consultants)',
   'NuecesCADWebService - Parcels', true,
   'Nueces County Appraisal District (GIS hosted by BIS Consultants)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://services6.arcgis.com/j94FvPaik4etwHFk/arcgis/rest/services/NuecesCADWebService/FeatureServer/0',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('tx_tyler_cad_parcels', 'TX', 'Tyler County Appraisal District (GIS hosted by BIS Consultants)',
   'TylerCADWebService - Parcels', true,
   'Tyler County Appraisal District (GIS hosted by BIS Consultants)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://services6.arcgis.com/j94FvPaik4etwHFk/arcgis/rest/services/TylerCADWebService/FeatureServer/0',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('tx_waller_cad_parcels', 'TX', 'Waller County Appraisal District (GIS hosted by BIS Consultants)',
   'WallerCADWebService - Parcels', true,
   'Waller County Appraisal District (GIS hosted by BIS Consultants)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://services3.arcgis.com/KKhSlBnH1Rm0YK62/arcgis/rest/services/WallerCADWebService/FeatureServer/0',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09')
on conflict (source_id) do nothing;
