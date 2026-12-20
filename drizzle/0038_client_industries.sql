-- The client industry list changed (December 2026): move the earlier names onto the new list.
-- Manufacturing and Other have no new home and stay as they are.
UPDATE "clients" SET "industry" = CASE lower(trim("industry"))
  WHEN 'oil & gas' THEN 'Oil & Gas – Operators'
  WHEN 'epc' THEN 'EPC & Construction'
  WHEN 'construction' THEN 'EPC & Construction'
  WHEN 'petrochemicals' THEN 'Refining & Petrochemicals'
  WHEN 'marine & offshore' THEN 'Marine & Shipyards'
  WHEN 'government' THEN 'Government, Regulators & Research'
  ELSE "industry" END
WHERE lower(trim("industry")) IN ('oil & gas', 'epc', 'construction', 'petrochemicals', 'marine & offshore', 'government');
