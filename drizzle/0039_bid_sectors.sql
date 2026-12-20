-- A bid's sector now uses the client industry list (December 2026): move the earlier sector names onto it.
-- Manufacturing is on the list as it is; anything unrecognised stays as it is.
UPDATE "bids" SET "sector" = CASE lower(trim("sector"))
  WHEN 'oil & gas' THEN 'Oil & Gas – Operators'
  WHEN 'chemical' THEN 'Chemicals & Industrial Gases'
  WHEN 'chemicals' THEN 'Chemicals & Industrial Gases'
  WHEN 'petrochemical' THEN 'Refining & Petrochemicals'
  WHEN 'petrochemicals' THEN 'Refining & Petrochemicals'
  WHEN 'infrastructure' THEN 'EPC & Construction'
  WHEN 'construction' THEN 'EPC & Construction'
  WHEN 'epc' THEN 'EPC & Construction'
  WHEN 'aviation' THEN 'Aviation & Aerospace'
  WHEN 'power & utilities' THEN 'Power, Utilities & Electrical'
  WHEN 'marine & offshore' THEN 'Marine & Shipyards'
  WHEN 'government' THEN 'Government, Regulators & Research'
  WHEN 'it' THEN 'Technology & Automation'
  ELSE "sector" END
WHERE lower(trim("sector")) IN ('oil & gas', 'chemical', 'chemicals', 'petrochemical', 'petrochemicals', 'infrastructure', 'construction', 'epc',
  'aviation', 'power & utilities', 'marine & offshore', 'government', 'it');
