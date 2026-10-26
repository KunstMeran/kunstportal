-- =====================================================================
-- Kontrolliert und Bezahlt: eine Spalte je Sachverhalt
-- =====================================================================
--
-- Ausgangslage am 26.10.2026: datev_bookings hatte vier Spalten fuer
-- zwei Sachverhalte.
--
--   kontrolled_at / kontrolled_by      aus add-workflow-status-columns
--   kontrolliert_am / kontrolliert_von aus add-kostentyp-to-datev-bookings
--   paid_at / paid_by                  aus add-workflow-status-columns
--   bezahlt_am                         aus add-kostentyp-to-datev-bookings
--
-- Geschrieben wurde je nach Weg in verschiedene Spalten:
--
--   Klick auf das Status-Zeichen in der Rechnungsliste
--     -> kontrolled_at, paid_at (app.js, updateWorkflowStatus)
--   Massen-Zuweisung und die API-Routen /bulk-status*
--     -> kontrolled_at, paid_at
--   Die Detailmaske einer Rechnung
--     -> kontrolliert_am, kontrolliert_von, bezahlt_am
--        (data-adapter.js, setRechnungStatus)
--
-- Gelesen wurde nur kontrolled_at bzw. bezahlt_am mit paid_at als
-- Rueckfall. Ein in der Detailmaske geaendertes Kontrolldatum landete
-- damit in kontrolliert_am und wurde nirgends mehr angezeigt.
--
-- Die Tabelle invoices hat diese Doppelung nicht, dort gibt es nur
-- kontrolled_at/kontrolled_by/paid_at/paid_by. Darum sind diese vier
-- die Konvention, und die drei deutsch benannten entfallen.
--
-- Vorgehen: Werte zuerst hinueberziehen (nur, wo das Ziel leer ist -
-- ein vorhandener Wert aus dem Hauptweg ist der verlaessliche),
-- Abweichungen melden, dann die drei Spalten entfernen.
--
-- Mehrfach einspielbar: nach dem ersten Lauf sind die Quellspalten
-- weg, die Bloecke pruefen das.
-- =====================================================================

-- --------------------------------------------------------------------
-- Werte hinueberziehen und Abweichungen melden
-- --------------------------------------------------------------------
DO $$
DECLARE
    vorhanden integer;
    uebernommen integer;
    abweichend integer;
BEGIN
    SELECT count(*) INTO vorhanden
      FROM information_schema.columns
     WHERE table_name = 'datev_bookings'
       AND column_name IN ('kontrolliert_am', 'kontrolliert_von', 'bezahlt_am');

    IF vorhanden = 0 THEN
        RAISE NOTICE 'Die deutsch benannten Spalten sind schon entfernt - nichts zu tun.';
        RETURN;
    END IF;

    -- Abweichungen zaehlen, BEVOR etwas geschrieben wird: beide Seiten
    -- gesetzt und verschieden. Das ist der einzige Fall, in dem diese
    -- Migration eine Information verwirft, und er gehoert ins Protokoll.
    EXECUTE $q$
        SELECT count(*) FROM datev_bookings
         WHERE (bezahlt_am IS NOT NULL AND paid_at IS NOT NULL AND bezahlt_am <> paid_at::date)
            OR (kontrolliert_am IS NOT NULL AND kontrolled_at IS NOT NULL AND kontrolliert_am <> kontrolled_at)
    $q$ INTO abweichend;

    IF abweichend > 0 THEN
        RAISE WARNING 'In % Zeilen stehen in beiden Spalten verschiedene Datumswerte. Behalten wird der Wert aus kontrolled_at/paid_at - er kommt aus dem Weg, der tatsaechlich funktioniert hat.', abweichend;
    END IF;

    EXECUTE $q$
        UPDATE datev_bookings
           SET kontrolled_at = COALESCE(kontrolled_at, kontrolliert_am),
               kontrolled_by = COALESCE(kontrolled_by, kontrolliert_von),
               paid_at       = COALESCE(paid_at, bezahlt_am)
         WHERE (kontrolled_at IS NULL AND kontrolliert_am IS NOT NULL)
            OR (kontrolled_by IS NULL AND kontrolliert_von IS NOT NULL)
            OR (paid_at IS NULL AND bezahlt_am IS NOT NULL)
    $q$;
    GET DIAGNOSTICS uebernommen = ROW_COUNT;

    RAISE NOTICE 'Werte aus den deutsch benannten Spalten uebernommen: % Zeilen.', uebernommen;
END $$;

-- --------------------------------------------------------------------
-- Die doppelten Spalten entfernen
-- --------------------------------------------------------------------
-- Bewusst DROP und nicht nur ein Kommentar "nicht mehr verwenden":
-- solange die Spalten da sind, schreibt der naechste Weg wieder in die
-- falsche, und es fehlt wieder nichts Sichtbares - nur die Anzeige
-- bleibt leer.
ALTER TABLE datev_bookings
    DROP COLUMN IF EXISTS kontrolliert_am,
    DROP COLUMN IF EXISTS kontrolliert_von,
    DROP COLUMN IF EXISTS bezahlt_am;

COMMENT ON COLUMN datev_bookings.kontrolled_at IS
    'Datum der Kontrolle. Einzige Spalte dafuer - kontrolliert_am ist am 26.10.2026 entfallen.';
COMMENT ON COLUMN datev_bookings.paid_at IS
    'Zahldatum. Einzige Spalte dafuer - bezahlt_am ist am 26.10.2026 entfallen.';
