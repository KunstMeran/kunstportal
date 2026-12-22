-- Migration: Kosten einer Person zuordnen, die kein PL ist
-- Datum: 2026-12-22
--
-- Wunsch Adriana Ghimp (Mail 22.12.2026): "la possibilità di assegnare
-- una spesa a una persona specifica, inserendone manualmente il
-- nominativo, anche quando questa non corrisponde a un PL".
--
-- Bisher gab es an einer Kostenzeile nur pl_category (PL1-PL3). Neu ist
-- pl_person: der Name einer anderen Person als freier Text. Eine Zeile
-- gehoert entweder einem PL oder einer Person oder niemandem - das
-- stellt api/middleware/pl-zuordnung.js sicher, die CHECK-Bedingung
-- faengt den Rest ab.
--
-- Freier Text statt Verweis auf users: gemeint sind gerade auch Leute
-- ohne Zugang zum Portal (externe Mitarbeit, Kuratorinnen).
--
-- Bestehende Zeilen aendern sich nicht (pl_person bleibt leer).
--
-- Kein eigenes BEGIN/COMMIT: der Runner fasst die Datei in eine
-- Transaktion (api/scripts/migrate.js).
--
-- Ausfuehren (als Eigentümer der Tabellen, siehe
-- scripts/server/README-migrationen.md):
--   cd /var/www/kunstmeran/app/api
--   sudo -u postgres \
--     MIGRATE_DATABASE_URL="postgresql:///kunstmeran?host=/var/run/postgresql" \
--     node scripts/migrate.js
-- Danach die API neu starten - sie merkt sich die Spalten der Tabellen.

ALTER TABLE costs
    ADD COLUMN IF NOT EXISTS pl_person text;

ALTER TABLE datev_bookings
    ADD COLUMN IF NOT EXISTS pl_person text;

ALTER TABLE costs
    DROP CONSTRAINT IF EXISTS costs_pl_person_check;
ALTER TABLE costs
    ADD CONSTRAINT costs_pl_person_check CHECK (
        pl_person IS NULL
        OR (btrim(pl_person) <> '' AND length(pl_person) <= 120 AND pl_category IS NULL)
    );

ALTER TABLE datev_bookings
    DROP CONSTRAINT IF EXISTS datev_bookings_pl_person_check;
ALTER TABLE datev_bookings
    ADD CONSTRAINT datev_bookings_pl_person_check CHECK (
        pl_person IS NULL
        OR (btrim(pl_person) <> '' AND length(pl_person) <= 120 AND pl_category IS NULL)
    );

COMMENT ON COLUMN costs.pl_person IS
    'Person, der die Position zugeordnet ist, wenn sie keinem PL gehört (sonst pl_category)';
COMMENT ON COLUMN datev_bookings.pl_person IS
    'Person, der die Buchung zugeordnet ist, wenn sie keinem PL gehört (sonst pl_category)';

-- Kontrolle nach dem Einspielen:
--   SELECT table_name, column_name FROM information_schema.columns
--    WHERE column_name = 'pl_person';   -- costs, datev_bookings
