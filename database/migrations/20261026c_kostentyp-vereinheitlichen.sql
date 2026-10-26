-- =====================================================================
-- Kostentyp: eine einzige Konvention (die ID aus cost_types)
-- =====================================================================
--
-- Ausgangslage am 26.10.2026: derselbe Wert wurde an drei Stellen
-- unterschiedlich dargestellt.
--
--   1. public/app.html hatte in zwei Dropdowns sieben fest
--      eingetragene Werte (kuration, kuenstlerausgabe, transport,
--      produktion, vermittlung, dokumentation, kommunikation).
--      Keiner dieser Werte kommt in den Daten vor.
--   2. Das Massen-Zuweisen-Dropdown wurde aus cost_types gefuellt und
--      hatte die ID (5101 ... 5204) als Wert.
--   3. Gespeichert wurde aber der NAME des Kostentyps, nicht die ID
--      (applyMassKostentyp schrieb kostentypName).
--
-- Folge: der Filter "Kostentyp/Konto" bei den Rechnungen bot sieben
-- Werte an, die in keiner Buchung stehen. Er lieferte deshalb immer ein
-- leeres Ergebnis - gemeldet als "der Filter wird nicht angewendet".
--
-- Ab jetzt gilt durchgaengig: gespeichert wird cost_types.id,
-- angezeigt wird cost_types.name.
--
-- Diese Migration zieht die bestehenden Daten nach. Betroffen war
-- Stand 26.10.2026 genau eine Buchung ("Kuenstlerhonorare"), der Rest
-- hatte keinen Kostentyp. Das Skript ist bewusst allgemein
-- geschrieben, damit es auch greift, wenn seither weitere Zeilen per
-- Namen gesetzt wurden.
--
-- Nicht zugeordnete Werte bleiben unveraendert stehen. Sie werden in
-- der Oberflaeche weiterhin angezeigt (getKostentypName faellt auf den
-- Rohwert zurueck), tauchen aber nicht mehr im Filter auf. Die
-- Meldungen am Ende listen sie auf.
-- =====================================================================

BEGIN;

-- --------------------------------------------------------------------
-- datev_bookings
-- --------------------------------------------------------------------
UPDATE datev_bookings b
   SET kostentyp = ct.id
  FROM cost_types ct
 WHERE b.kostentyp IS NOT NULL
   AND b.kostentyp <> ''
   AND b.kostentyp <> ct.id          -- schon umgestellt: nichts tun
   AND lower(btrim(b.kostentyp)) = lower(btrim(ct.name))
   AND ct.deleted_at IS NULL;

-- --------------------------------------------------------------------
-- invoices
-- --------------------------------------------------------------------
UPDATE invoices i
   SET kostentyp = ct.id
  FROM cost_types ct
 WHERE i.kostentyp IS NOT NULL
   AND i.kostentyp <> ''
   AND i.kostentyp <> ct.id
   AND lower(btrim(i.kostentyp)) = lower(btrim(ct.name))
   AND ct.deleted_at IS NULL;

-- --------------------------------------------------------------------
-- Bericht: was ist jetzt noch keiner ID zuzuordnen?
-- --------------------------------------------------------------------
DO $$
DECLARE
    rest record;
    gefunden integer := 0;   -- nicht "anzahl": kollidiert mit dem
                             -- Spaltenalias in der Abfrage unten
                             -- (column reference is ambiguous)
BEGIN
    FOR rest IN
        SELECT quelle, kostentyp, anzahl AS treffer FROM (
            SELECT 'datev_bookings' AS quelle, kostentyp, count(*) AS anzahl
              FROM datev_bookings
             WHERE kostentyp IS NOT NULL AND kostentyp <> ''
               AND kostentyp NOT IN (SELECT id FROM cost_types)
             GROUP BY kostentyp
            UNION ALL
            SELECT 'invoices' AS quelle, kostentyp, count(*) AS anzahl
              FROM invoices
             WHERE kostentyp IS NOT NULL AND kostentyp <> ''
               AND kostentyp NOT IN (SELECT id FROM cost_types)
             GROUP BY kostentyp
        ) q ORDER BY quelle, kostentyp
    LOOP
        gefunden := gefunden + 1;
        RAISE WARNING 'Kostentyp ohne Zuordnung: %.kostentyp = "%" (% Zeilen) - bleibt stehen, erscheint aber nicht im Filter',
            rest.quelle, rest.kostentyp, rest.treffer;
    END LOOP;

    IF gefunden = 0 THEN
        RAISE NOTICE 'Alle gesetzten Kostentypen entsprechen jetzt einer ID aus cost_types.';
    END IF;
END $$;

COMMIT;
