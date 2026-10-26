-- =====================================================================
-- Soft Delete fuer datev_bookings und invoices
-- Datum: 2026-10-26
-- =====================================================================
--
-- Ziel: Es wird nichts mehr wirklich geloescht. Ein DELETE setzt nur noch
-- deleted_at; die Zeile bleibt erhalten und ist jederzeit durch
-- "UPDATE ... SET deleted_at = NULL" wiederherstellbar.
--
-- Warum in der Datenbank und nicht nur im Code:
-- Ein Trigger greift unabhaengig davon, welcher Code-Pfad loescht - auch
-- bei Routen, die spaeter dazukommen, bei Import-Scripts und bei
-- manuellem SQL in psql. Die Anwendung setzt zusaetzlich deleted_by;
-- der Trigger ist das Sicherheitsnetz fuer alles andere.
--
-- Die Spalten deleted_at/deleted_by existieren in diesen Tabellen bereits
-- (aus add-audit-fields-all-tables.sql), wurden aber nie gesetzt. Die
-- ALTER-Befehle unten sind daher in der Regel Nulloperationen und nur
-- zur Sicherheit da.
--
-- NICHT enthalten: zusaetzliche Indizes auf deleted_at. Bei rund 7.000
-- Buchungen und 170 Rechnungen und einem Anteil geloeschter Zeilen nahe
-- null bringt ein partieller Index nichts - PostgreSQL liest ohnehin die
-- ganze Tabelle. Erst wenn die Tabellen deutlich wachsen, lohnt das.
--
-- Rueckbau (falls noetig):
--   DROP TRIGGER trg_soft_delete ON datev_bookings;
--   DROP TRIGGER trg_soft_delete ON invoices;
--   DROP FUNCTION fn_soft_delete_datev_bookings();
--   DROP FUNCTION fn_soft_delete_invoices();
-- Die Lesefilter im Code bleiben dabei wirkungslos, aber unschaedlich.
-- =====================================================================

BEGIN;

-- ---------------------------------------------------------------------
-- 1. Spalten sicherstellen
-- ---------------------------------------------------------------------
ALTER TABLE datev_bookings ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
ALTER TABLE datev_bookings ADD COLUMN IF NOT EXISTS deleted_by uuid;
ALTER TABLE invoices       ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
ALTER TABLE invoices       ADD COLUMN IF NOT EXISTS deleted_by uuid;

COMMENT ON COLUMN datev_bookings.deleted_at IS
    'Soft Delete: NULL = aktiv, Zeitstempel = geloescht. Wird vom Trigger trg_soft_delete gesetzt.';
COMMENT ON COLUMN invoices.deleted_at IS
    'Soft Delete: NULL = aktiv, Zeitstempel = geloescht. Wird vom Trigger trg_soft_delete gesetzt.';

-- ---------------------------------------------------------------------
-- 2. Trigger-Funktionen
-- ---------------------------------------------------------------------
-- Bewusst zwei kleine Funktionen statt einer dynamischen: lesbar, ohne
-- format()/EXECUTE, und beim Debuggen sieht man sofort, was passiert.
--
-- RETURN NULL in einem BEFORE-DELETE-Trigger bricht das DELETE ab. Die
-- Zeile bleibt, der Aufrufer bekommt 0 betroffene Zeilen zurueck - darauf
-- sind die Routen in api/routes/ angepasst, sie setzen deleted_at selbst
-- per UPDATE und verlassen sich nicht auf den Trigger.

CREATE OR REPLACE FUNCTION fn_soft_delete_datev_bookings()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF OLD.deleted_at IS NULL THEN
        UPDATE datev_bookings SET deleted_at = now() WHERE id = OLD.id;
    END IF;
    RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION fn_soft_delete_invoices()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF OLD.deleted_at IS NULL THEN
        UPDATE invoices SET deleted_at = now() WHERE id = OLD.id;
    END IF;
    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_soft_delete ON datev_bookings;
CREATE TRIGGER trg_soft_delete
    BEFORE DELETE ON datev_bookings
    FOR EACH ROW EXECUTE FUNCTION fn_soft_delete_datev_bookings();

DROP TRIGGER IF EXISTS trg_soft_delete ON invoices;
CREATE TRIGGER trg_soft_delete
    BEFORE DELETE ON invoices
    FOR EACH ROW EXECUTE FUNCTION fn_soft_delete_invoices();

-- ---------------------------------------------------------------------
-- 3. Unique-Indizes partiell machen
-- ---------------------------------------------------------------------
-- Ohne diesen Schritt belegt eine geloeschte Buchung ihren Platz im
-- Unique-Index weiter. Ein erneuter Import derselben Buchung scheitert
-- dann mit einem Duplikatfehler, und zwar ohne erkennbaren Grund.
--
-- Im Repo stehen zwei widersprueliche Definitionen von
-- idx_unique_datev_booking_v2, und laut TODO_MIGRATION.md wurde der Index
-- auf dem Server wegen Duplikaten entfernt. Deshalb wird hier nichts
-- angenommen: der Block liest die tatsaechlich vorhandene Definition und
-- baut sie mit WHERE deleted_at IS NULL neu auf.
--
-- Faelle, die bewusst NICHT automatisch angefasst werden:
--   - Index gehoert zu einem Constraint: ein Constraint kann nicht
--     partiell sein, das waere eine fachliche Entscheidung.
--   - Index hat bereits eine andere WHERE-Klausel: Zusammenfuehren waere
--     geraten statt gewusst.
-- Beide melden sich als WARNING und bleiben unveraendert.

DO $$
DECLARE
    tabelle text;
    idx RECORD;
    ist_constraint boolean;
BEGIN
    FOREACH tabelle IN ARRAY ARRAY['datev_bookings', 'invoices']
    LOOP
        FOR idx IN
            SELECT i.indexrelid::regclass::text AS name,
                   pg_get_indexdef(i.indexrelid)  AS definition
              FROM pg_index i
             WHERE i.indrelid = tabelle::regclass
               AND i.indisunique
               AND NOT i.indisprimary
        LOOP
            SELECT EXISTS (
                SELECT 1 FROM pg_constraint c
                 WHERE c.conindid = idx.name::regclass
            ) INTO ist_constraint;

            IF position('deleted_at' in idx.definition) > 0 THEN
                RAISE NOTICE 'Index % ist bereits partiell - unveraendert', idx.name;

            ELSIF ist_constraint THEN
                RAISE WARNING 'Index % gehoert zu einem Constraint und kann nicht partiell sein. Bitte fachlich entscheiden: %',
                    idx.name, idx.definition;

            ELSIF position(' WHERE ' in idx.definition) > 0 THEN
                RAISE WARNING 'Index % hat bereits eine WHERE-Klausel - bitte manuell pruefen: %',
                    idx.name, idx.definition;

            ELSE
                EXECUTE 'DROP INDEX ' || idx.name;
                EXECUTE idx.definition || ' WHERE deleted_at IS NULL';
                RAISE NOTICE 'Index % als partieller Index neu angelegt (WHERE deleted_at IS NULL)', idx.name;
            END IF;
        END LOOP;
    END LOOP;
END $$;

COMMIT;

-- =====================================================================
-- Kontrolle nach dem Einspielen
-- =====================================================================
--
-- Trigger vorhanden?
--   SELECT tgname, tgrelid::regclass FROM pg_trigger
--    WHERE tgname = 'trg_soft_delete' AND NOT tgisinternal;
--
-- Unique-Indizes partiell?
--   SELECT indexname, indexdef FROM pg_indexes
--    WHERE tablename IN ('datev_bookings','invoices');
--
-- Funktionstest in einer Transaktion, die zurueckgerollt wird:
--   BEGIN;
--     SELECT count(*) FROM datev_bookings;                  -- vorher
--     DELETE FROM datev_bookings WHERE id = (SELECT min(id) FROM datev_bookings);
--     SELECT count(*) FROM datev_bookings;                  -- unveraendert
--     SELECT count(*) FROM datev_bookings WHERE deleted_at IS NOT NULL;  -- 1
--   ROLLBACK;
--
-- Wiederherstellen einer geloeschten Zeile:
--   UPDATE datev_bookings SET deleted_at = NULL, deleted_by = NULL WHERE id = <id>;
--
-- ACHTUNG beim Wiederherstellen (im Test nachgestellt):
-- Wurde dieselbe Buchung nach dem Loeschen erneut importiert, existiert
-- sie inzwischen als aktive Zeile. Das Wiederherstellen scheitert dann am
-- Unique-Index mit "duplicate key value". Das ist richtig so - sonst
-- haette man die Buchung doppelt. In der Oberflaeche (Papierkorb, Schritt
-- 3) muss dieser Fall abgefangen und verstaendlich gemeldet werden:
-- "Kann nicht wiederhergestellt werden, es existiert bereits eine
-- identische Buchung."
--
-- Getestet am 26.10.2026 gegen PostgreSQL 16 mit einem Abbild des
-- Schemas: Soft Delete greift, Reimport nach Loeschen funktioniert,
-- aktive Duplikate werden weiter abgewiesen, zweites DELETE laesst den
-- Zeitstempel unveraendert, Migration ist idempotent, Unique-Constraint
-- und fehlender Index werden korrekt erkannt.
--
-- Was wurde wann geloescht:
--   SELECT id, fornitore_name, dokument_nr, datum, deleted_at, deleted_by
--     FROM datev_bookings WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC;
-- =====================================================================
