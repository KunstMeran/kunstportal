-- =====================================================================
-- Einnahmen einem Projekt zuordnen
-- =====================================================================
--
-- Gewuenscht am 26.10.2026: "bei der einnahmenplanung sollte man ein
-- projekt verlinken dann sieht man das im projekt".
--
-- funding_sources hatte bisher keinen Bezug zu einem Projekt. Die
-- Verbindung lief nur in eine Richtung und nur fuer Ausgaben: eine
-- Rechnung konnte eine Abgabestelle haben (invoices.abgabestelle ->
-- funding_sources). Welches Projekt eine Foerderung finanziert, stand
-- hoechstens im Freitext.
--
-- ON DELETE SET NULL ist Absicht: wird ein Projekt geloescht, bleibt die
-- Einnahme bestehen - das Geld ist ja geflossen. Sie ist dann nur keinem
-- Projekt mehr zugeordnet.
-- =====================================================================

BEGIN;

ALTER TABLE funding_sources
    ADD COLUMN IF NOT EXISTS project_id uuid;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
         WHERE conname = 'funding_sources_project_id_fkey'
    ) THEN
        ALTER TABLE funding_sources
            ADD CONSTRAINT funding_sources_project_id_fkey
            FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE SET NULL;
        RAISE NOTICE 'Fremdschluessel funding_sources.project_id -> projects.id angelegt.';
    ELSE
        RAISE NOTICE 'Fremdschluessel funding_sources_project_id_fkey besteht schon.';
    END IF;
END $$;

-- Teilindex: nur zugeordnete Einnahmen. Die Abfrage "Einnahmen dieses
-- Projekts" fragt nie nach NULL, und nicht zugeordnete Einnahmen sind
-- der haeufigere Fall.
CREATE INDEX IF NOT EXISTS idx_funding_sources_project
    ON funding_sources(project_id)
 WHERE project_id IS NOT NULL;

COMMENT ON COLUMN funding_sources.project_id IS
    'Projekt, das diese Einnahme finanziert. NULL = nicht projektbezogen (z. B. allgemeine Jahresfoerderung).';

COMMIT;
