-- Migration: Wiederkehrende Stunden (Vorlagen) in der Zeiterfassung
-- Datum: 2026-12-16
--
-- Meeting "Controlling Update" 16.12.2026 (To-do E23,
-- docs/TODO_Meeting_2026-12-16.md), auch Wunsch von Helga: Bei der
-- Stundenerfassung wiederkehrende Stunden eintragen koennen - eine feste,
-- projektbezogene Zuordnung, die man per Klick fuer einen Tag eintraegt.
-- Bewusst nicht im Voraus erzeugt: wer nicht da oder krank war, soll
-- nichts loeschen muessen.
--
-- Eine Vorlage gehoert einer Person (user_id) und gilt an den gewaehlten
-- Wochentagen (ISO: 1 = Montag ... 7 = Sonntag). Eingetragen wird ueber
-- POST /api/v1/zeiterfassung/vorlagen/eintragen fuer ein Datum; schon
-- vorhandene gleiche Eintraege (Person, Projekt, Datum, Beschreibung)
-- werden uebersprungen.
--
-- Kein eigenes BEGIN/COMMIT (api/scripts/migrate.js).
--
-- Ausfuehren:
--   cd api && npm run migrate

CREATE TABLE IF NOT EXISTS zeiterfassung_vorlagen (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    project_id   uuid REFERENCES projects(id) ON DELETE CASCADE,
    hours        numeric(5,2) NOT NULL,
    description  text NOT NULL,
    wochentage   smallint[] NOT NULL DEFAULT '{1,2,3,4,5}',
    aktiv        boolean NOT NULL DEFAULT true,
    created_at   timestamptz NOT NULL DEFAULT now(),
    updated_at   timestamptz NOT NULL DEFAULT now(),
    deleted_at   timestamptz,
    CONSTRAINT zeiterfassung_vorlagen_stunden_check CHECK (hours > 0 AND hours <= 24),
    CONSTRAINT zeiterfassung_vorlagen_beschreibung_check CHECK (btrim(description) <> ''),
    CONSTRAINT zeiterfassung_vorlagen_wochentage_check CHECK (wochentage <@ ARRAY[1,2,3,4,5,6,7]::smallint[] AND cardinality(wochentage) > 0)
);

COMMENT ON TABLE zeiterfassung_vorlagen IS
    'Wiederkehrende Stunden: Vorlage je Person, per Klick fuer ein Datum als time_entries eingetragen';
COMMENT ON COLUMN zeiterfassung_vorlagen.wochentage IS
    'ISO-Wochentage, an denen die Vorlage gilt: 1 = Montag ... 7 = Sonntag';

CREATE INDEX IF NOT EXISTS idx_zeiterfassung_vorlagen_user
    ON zeiterfassung_vorlagen (user_id)
 WHERE deleted_at IS NULL;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kunstmeran_app') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE zeiterfassung_vorlagen TO kunstmeran_app;
    END IF;
END $$;
