-- =====================================================================
-- Importlaeufe nachvollziehbar machen
-- Datum: 2026-10-26
-- =====================================================================
--
-- Ziel: Ein kompletter DATEV-Import laesst sich in einem Zug
-- zurueckdrehen, statt Buchung fuer Buchung zu suchen.
--
-- Warum eine eigene Tabelle und nicht nur eine Spalte:
-- Der Import laeuft in Bloecken zu je 100 Buchungen (siehe
-- public/js/excel-import-service.js), eine Excel-Datei erzeugt also
-- mehrere Requests. Der Lauf wird deshalb einmal eroeffnet und seine ID
-- an jede Buchung geschrieben - egal ueber welchen Weg sie ankommt
-- (Blockimport oder Einzelfallback bei Fehlern).
--
-- Was damit abgedeckt ist:
--   "Der Import vom Dienstag war falsch" -> ein Klick, alle Buchungen
--   dieses Laufs landen im Papierkorb und sind von dort einzeln oder
--   komplett wiederherstellbar.
--
-- Was NICHT abgedeckt ist:
--   Ein Import, der bestehende Zeilen ueberschreibt. Der DATEV-Import
--   macht das derzeit nicht - er fuegt nur ein, Duplikate faengt der
--   Unique-Index ab. Sollte sich das aendern, braucht es zusaetzlich die
--   alten Werte (Aenderungshistorie), sonst gibt es nichts zurueckzudrehen.
-- =====================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS imports (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),

    -- Woher der Lauf stammt. Heute immer 'datev'; die Spalte ist da,
    -- damit spaetere Importe (Lieferanten, Mitglieder) dieselbe Tabelle
    -- nutzen koennen.
    quelle            text NOT NULL DEFAULT 'datev',

    datei             text,
    jahr              integer,
    monat             integer,

    gestartet_at      timestamptz NOT NULL DEFAULT now(),
    gestartet_von     uuid,

    -- Wird gesetzt, wenn das Frontend den Lauf abschliesst. Bleibt leer,
    -- wenn der Import abgebrochen wurde - daran erkennt man halbe Laeufe.
    abgeschlossen_at  timestamptz,
    anzahl            integer,

    rueckgaengig_at   timestamptz,
    rueckgaengig_von  uuid,

    notiz             text
);

COMMENT ON TABLE imports IS
    'Ein Eintrag je Importlauf. Buchungen verweisen ueber datev_bookings.import_id darauf.';
COMMENT ON COLUMN imports.abgeschlossen_at IS
    'Leer = Lauf wurde nicht sauber beendet (Abbruch, Browser geschlossen).';

ALTER TABLE datev_bookings ADD COLUMN IF NOT EXISTS import_id uuid;

COMMENT ON COLUMN datev_bookings.import_id IS
    'Importlauf, aus dem diese Buchung stammt. NULL bei Buchungen von vor dem 26.10.2026 oder manuell angelegten.';

-- Fremdschluessel nur anlegen, wenn er noch nicht existiert.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'fk_datev_bookings_import'
    ) THEN
        ALTER TABLE datev_bookings
            ADD CONSTRAINT fk_datev_bookings_import
            FOREIGN KEY (import_id) REFERENCES imports(id);
        RAISE NOTICE 'Fremdschluessel fk_datev_bookings_import angelegt';
    ELSE
        RAISE NOTICE 'Fremdschluessel fk_datev_bookings_import existiert bereits';
    END IF;
END $$;

-- Partieller Index: nur Buchungen MIT Lauf sind interessant. Die
-- Altbestaende (import_id IS NULL) blaehen den Index sonst unnoetig auf -
-- 8.767 Zeilen, von denen heute keine einzige eine import_id hat.
CREATE INDEX IF NOT EXISTS idx_datev_bookings_import
    ON datev_bookings (import_id)
    WHERE import_id IS NOT NULL;

-- ---------------------------------------------------------------------
-- Rechte fuer den Anwendungsbenutzer
-- ---------------------------------------------------------------------
-- Die Tabellen gehoeren postgres; der Anwendungsbenutzer
-- (kunstmeran_app) hat seine Rechte PRO TABELLE per GRANT. Ein frueher
-- einmal erteiltes "GRANT ALL ON ALL TABLES IN SCHEMA public" gilt nur
-- fuer die damals vorhandenen Tabellen - eine neu angelegte Tabelle
-- bekommt davon nichts.
--
-- Ohne diesen Block waere imports fuer die Anwendung unsichtbar, und
-- der Fehler ("permission denied for table imports") zeigte sich erst,
-- wenn jemand die Funktion benutzt.
--
-- Der Rollenname laesst sich ueberschreiben, falls er auf einem anderen
-- System anders heisst:
--     SELECT set_config('app.db_role', 'andere_rolle', false);
DO $$
DECLARE
    rolle text := coalesce(nullif(current_setting('app.db_role', true), ''), 'kunstmeran_app');
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = rolle) THEN
        EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE imports TO %I', rolle);
        RAISE NOTICE 'Rechte auf imports an % erteilt', rolle;
    ELSE
        RAISE WARNING 'Rolle % existiert nicht - keine Rechte auf imports erteilt. Die Anwendung kann die Tabelle dann nicht benutzen.', rolle;
    END IF;
END $$;

COMMIT;

-- =====================================================================
-- Kontrolle nach dem Einspielen
-- =====================================================================
--
--   \d imports
--   SELECT column_name FROM information_schema.columns
--    WHERE table_name = 'datev_bookings' AND column_name = 'import_id';
--
-- Laeufe mit Anzahl aktiver und geloeschter Buchungen:
--   SELECT i.id, i.datei, i.gestartet_at, i.rueckgaengig_at,
--          count(*) FILTER (WHERE b.deleted_at IS NULL)     AS aktiv,
--          count(*) FILTER (WHERE b.deleted_at IS NOT NULL) AS geloescht
--     FROM imports i LEFT JOIN datev_bookings b ON b.import_id = i.id
--    GROUP BY i.id ORDER BY i.gestartet_at DESC;
-- =====================================================================
