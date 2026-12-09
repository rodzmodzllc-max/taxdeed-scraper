-- 058_parcel_boundary_sources_all_states.sql
-- Parcel outlines in all states (product owner, 2026-12-09, verbatim:
-- "Outlines in all states", after "Yes outlines on all properties"). One
-- parcel_boundary_sources row for each official government parcel layer
-- harvesters/boundary/sources.py LAYER_SOURCES adds for Alabama, Tennessee,
-- South Carolina (York), Minnesota and Wisconsin (exact identifier join,
-- polygons read live and listings sample-matched 2026-12-09). Same shape as
-- 057_parcel_boundary_layer_sources.sql.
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
-- Wisconsin's V12 layer keeps its attribute publication UNREVIEWED; this row
-- covers its outlines only.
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
  ('al_jefferson_county_parcels', 'AL', 'Jefferson County Commission, Alabama (Information Technology Services - GIS Division)',
   'Parcels - Basemap/Parcels MapServer layer 0 (rebuilt nightly from the Tax Assessor''s boundaries)', true,
   'Jefferson County Commission, Alabama (Information Technology Services - GIS Division)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://jccgis.jccal.org/server/rest/services/Basemap/Parcels/MapServer/0',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('al_montgomery_county_parcels', 'AL', 'City of Montgomery, Alabama GIS (county-wide tax parcels, every municipality code)',
   'Parcels - DBO.Parcels MapServer layer 0', true,
   'City of Montgomery, Alabama GIS (county-wide tax parcels, every municipality code)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://mgmgis.montgomeryal.gov/arcgis/rest/services/Parcels/MapServer/0',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('al_mobile_revenue_parcels', 'AL', 'Mobile County Revenue Commission, Alabama (Mapping Department)',
   'Mobile County Alabama Tax Parcels - MCRC_Public_Parcels FeatureServer layer 0', true,
   'Mobile County Revenue Commission, Alabama (Mapping Department)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://services8.arcgis.com/HND1NcQt6vgOGn1z/arcgis/rest/services/MCRC_Public_Parcels/FeatureServer/0',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('al_calhoun_county_parcels', 'AL', 'Calhoun County, Alabama (county mapping office, Parcel Viewer)',
   'Parcel_Viewer_IPV MapServer layer 106 ''Owner Parcels''', true,
   'Calhoun County, Alabama (county mapping office, Parcel Viewer)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://gis.calhouncounty.org/arcgis/rest/services/Parcel_Viewer_IPV/MapServer/106',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('al_etowah_county_parcels', 'AL', 'Etowah County Revenue Commission, Alabama (Parcel Viewer, hosted by KCS)',
   'Etowah_Public_ISV MapServer layer 91 ''Parcels''', true,
   'Etowah County Revenue Commission, Alabama (Parcel Viewer, hosted by KCS)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://web3.kcsgis.com/kcsgis/rest/services/Etowah/Etowah_Public_ISV/MapServer/91',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('al_talladega_county_parcels', 'AL', 'Talladega County Revenue Commission, Alabama (Revenue GIS, hosted by KCS)',
   'Talladega County Revenue GIS (Public) - Talladega_Public_ISV MapServer layer 51 ''Parcels''', true,
   'Talladega County Revenue Commission, Alabama (Revenue GIS, hosted by KCS)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://al61portal.kcsgis.com/al61server/rest/services/Talladega_Public_ISV/MapServer/51',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('al_houston_county_parcels', 'AL', 'Houston County Revenue Commission, Alabama (Public ISV, hosted by KCS)',
   'Houston_Public_ISV MapServer layer 42 ''Parcels''', true,
   'Houston County Revenue Commission, Alabama (Public ISV, hosted by KCS)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://al38portal.kcsgis.com/al38server/rest/services/Revenue/Houston_Public_ISV/MapServer/42',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('al_morgan_county_parcels', 'AL', 'Morgan County Revenue Commission, Alabama (Revenue GIS, hosted by KCS)',
   'Morgan County Revenue GIS (Public) - Morgan_Public_ISV MapServer layer 132 ''Parcels''', true,
   'Morgan County Revenue Commission, Alabama (Revenue GIS, hosted by KCS)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://al52portal.kcsgis.com/al52server/rest/services/Mapping/Morgan_Public_ISV/MapServer/132',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('al_baldwin_county_parcels', 'AL', 'Baldwin County Revenue Commission, Alabama (Public ISV, hosted by KCS)',
   'Baldwin_Public_ISV MapServer layer 31 ''Parcels''', true,
   'Baldwin County Revenue Commission, Alabama (Public ISV, hosted by KCS)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://web6.kcsgis.com/kcsgis/rest/services/Baldwin/Baldwin_Public_ISV/MapServer/31',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('al_shelby_county_parcels', 'AL', 'Shelby County, Alabama Property Tax Commissioner (parcel map, Capture CAMA services)',
   'PropertyTaxOfficeBase MapServer layer 92 ''PARCEL''', true,
   'Shelby County, Alabama Property Tax Commissioner (parcel map, Capture CAMA services)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://maps.shelbyal.com/gisserver/rest/services/CaptureServices/PropertyTaxOfficeBase/MapServer/92',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('al_russell_county_parcels', 'AL', 'Russell County Revenue Commissioner, Alabama (parcel map, Capture CAMA)',
   'RussellAL MapServer layer 133 ''Parcel''', true,
   'Russell County Revenue Commissioner, Alabama (parcel map, Capture CAMA)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://gis.capturecama.com/arcgis/rest/services/RussellAL/RussellAL/MapServer/133',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('al_dallas_county_parcels', 'AL', 'Dallas County, Alabama (parcel map, Capture CAMA)',
   'DallasCapture MapServer layer 163 ''PARCEL''', true,
   'Dallas County, Alabama (parcel map, Capture CAMA)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://gis.capturecama.com/arcgis/rest/services/DallasAL/DallasCapture/MapServer/163',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('al_macon_county_parcels', 'AL', 'Macon County, Alabama (parcel map, Capture CAMA)',
   'MaconCapture MapServer layer 1 ''Parcel_Polygon''', true,
   'Macon County, Alabama (parcel map, Capture CAMA)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://gis.capturecama.com/arcgis/rest/services/MaconAL/MaconCapture/MapServer/1',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('al_barbour_county_parcels', 'AL', 'Barbour County, Alabama (parcel map, Capture CAMA)',
   'BarbourCapture MapServer layer 213 ''Parcel''', true,
   'Barbour County, Alabama (parcel map, Capture CAMA)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://gis.capturecama.com/arcgis/rest/services/BarbourAL/BarbourCapture/MapServer/213',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('al_dekalb_county_parcels', 'AL', 'DeKalb County Revenue Commission, Alabama (Public ISV, hosted by KCS)',
   'Dekalb_Public_ISV MapServer layer 48 ''Current Parcels''', true,
   'DeKalb County Revenue Commission, Alabama (Public ISV, hosted by KCS)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://al28portal.kcsgis.com/al28server/rest/services/Dekalb_Public_ISV/MapServer/48',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('al_madison_county_parcels', 'AL', 'Madison County Tax Assessor, Alabama (Public ISV, hosted by KCS)',
   'Madison_Public_ISV MapServer layer 185 ''Parcels''', true,
   'Madison County Tax Assessor, Alabama (Public ISV, hosted by KCS)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://web3.kcsgis.com/kcsgis/rest/services/Madison/Madison_Public_ISV/MapServer/185',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('tn_shelby_assessor_parcels', 'TN', 'Shelby County Assessor of Property, Memphis, TN (GIS)',
   'Parcel/CERTParcel MapServer layer 0 (certified parcels)', true,
   'Shelby County Assessor of Property, Memphis, TN (GIS)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://scgis.shelbycountytn.gov/serverhigh/rest/services/Parcel/CERTParcel/MapServer/0',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('sc_york_county_parcels', 'SC', 'York County Government, South Carolina (GIS)',
   'Parcels FeatureServer layer 0', true,
   'York County Government, South Carolina (GIS)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://services1.arcgis.com/2AGLxyiJoNiVHKwq/arcgis/rest/services/Parcels/FeatureServer/0',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('mn_mngeo_open_parcels', 'MN', 'Minnesota Geospatial Information Office (MnGeo), from the counties'' own open parcel data',
   'Parcels, Compiled from Opt-In Open Data Counties, Minnesota - plan_parcels_open FeatureServer layer 0', true,
   'Minnesota Geospatial Information Office (MnGeo), from the counties'' own open parcel data', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_mngeo/plan_parcels_open/FeatureServer/0',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('mn_hubbard_county_parcels', 'MN', 'Hubbard County, Minnesota (GIS / Environmental Services)',
   'OpenData/Hubbard_County_Tax_Parcels FeatureServer layer 0 ''Tax Parcels''', true,
   'Hubbard County, Minnesota (GIS / Environmental Services)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://gis.co.hubbard.mn.us/arcgis/rest/services/OpenData/Hubbard_County_Tax_Parcels/FeatureServer/0',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09'),
  ('wi_sco_v12_parcels', 'WI', 'Wisconsin State Cartographer''s Office / Wisconsin Land Information Program (DOA)',
   'V12 Statewide Parcel Map Database (V1200_WisconsinParcels_2026)', true,
   'Wisconsin State Cartographer''s Office / Wisconsin Land Information Program (DOA)', '', '',
   'Parcel boundaries reprojected to WGS84 by the source service and simplified by TAXACQ for display (Douglas-Peucker, about 0.5 m); matched to records by exact parcel identifier only (the same join the attribute enrichment uses)',
   'Parcel outline from the official government parcel layer, for orientation only: it is not a survey and does not show ownership or title. The source publishes no reuse licence; shown under the owner''s interim risk acceptance while the product is free.', '', 'https://services3.arcgis.com/n6uYoouQZW75n5WI/arcgis/rest/services/Wisconsin_Statewide_Parcels_DB/FeatureServer/0',
   'Not published by the source (TAXACQ reads it weekly)', date '2026-12-09')
on conflict (source_id) do nothing;
