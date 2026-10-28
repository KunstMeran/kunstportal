-- =====================================================================
-- Mitarbeiter umbenennen koennen
-- =====================================================================
--
-- Gemeldet am 28.10.2026 zu "Kreutzwald - Kunstmeranoarte": "kannst du
-- bitte mit helfen um den mitarbeiter umzubennen? man soll bei ihr auch
-- den vornamen Kristina Kreuzwald sehen... bei bearbeiten ist das feld
-- ausgegraut und wenn man speichert kommt ein fehler".
--
-- Zwei Ursachen, beide hier:
--
-- 1. "Fehler beim Speichern: Unbekannte Spalte(n) fuer users:
--    updated_by". Die Oberflaeche haengt an jedes Update einen
--    Audit-Eintrag (updated_at/updated_by) - users hatte die Spalte
--    als einzige Tabelle nicht, und die Spaltenpruefung in
--    middleware/spalten.js weist den ganzen Aufruf ab. Die
--    Mitarbeiterliste zeigt dieselbe Spalte uebrigens schon an
--    ("geaendert von"), sie stand nur nie drin.
--
-- 2. Der Anzeigename kommt aus dem Entra-Token und wird bei JEDEM
--    Login nachgezogen (api/routes/auth.js). Ein von Hand gesetzter
--    Name waere beim naechsten Anmelden wieder weg. Deshalb merkt
--    sich display_name_manuell, dass jemand den Namen hier gesetzt
--    hat; dann laesst der Login ihn in Ruhe.
--
-- Mehrfach einspielbar.
-- =====================================================================

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS updated_by uuid,
    ADD COLUMN IF NOT EXISTS display_name_manuell boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN users.updated_by IS
    'Wer diesen Datensatz zuletzt geaendert hat. Wie in den uebrigen Tabellen; die Mitarbeiterliste zeigt es an.';
COMMENT ON COLUMN users.display_name_manuell IS
    'true = display_name wurde in der Oberflaeche gesetzt und wird beim Login NICHT mehr aus dem Entra-Token ueberschrieben.';

-- Der Fremdschluessel ist ein eigener Schritt: er darf fehlschlagen,
-- ohne die Spalte mitzureissen (alte Zeilen mit einer Benutzer-Id, die
-- es nicht mehr gibt, waeren sonst ein Hindernis).
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
         WHERE conname = 'users_updated_by_fkey'
           AND conrelid = 'users'::regclass
    ) THEN
        BEGIN
            ALTER TABLE users
                ADD CONSTRAINT users_updated_by_fkey
                FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL;
            RAISE NOTICE 'Fremdschluessel users.updated_by -> users.id angelegt.';
        EXCEPTION WHEN others THEN
            RAISE WARNING 'Fremdschluessel users.updated_by nicht angelegt: %. Die Spalte steht trotzdem.', SQLERRM;
        END;
    ELSE
        RAISE NOTICE 'Fremdschluessel users.updated_by war schon da.';
    END IF;
END $$;

-- --------------------------------------------------------------------
-- Probe
-- --------------------------------------------------------------------
DO $$
DECLARE
    fehlend text;
BEGIN
    SELECT string_agg(s.spalte, ', ')
      INTO fehlend
      FROM (VALUES ('updated_by'), ('display_name_manuell')) AS s(spalte)
     WHERE NOT EXISTS (
            SELECT 1 FROM information_schema.columns
             WHERE table_name = 'users' AND column_name = s.spalte
     );

    IF fehlend IS NOT NULL THEN
        RAISE WARNING 'users fehlen weiterhin: %', fehlend;
    ELSE
        RAISE NOTICE 'users hat updated_by und display_name_manuell.';
    END IF;
END $$;
