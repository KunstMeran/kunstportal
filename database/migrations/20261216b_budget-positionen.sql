-- Migration: Budgetpositionen eines Projekts (Kostenstelle + PL + Betrag)
-- Datum: 2026-12-16
--
-- Meeting "Controlling Update" 16.12.2026 (To-dos A2/A3,
-- docs/TODO_Meeting_2026-12-16.md):
--   - Das Budget eines Projekts wurde als Text in die Beschreibung
--     geschrieben; die Summe dort stimmte nicht immer mit der Summe der
--     PL-Budgets überein.
--   - Vorschlag Adriana: jede Position (Kostenstelle) bekommt einen PL,
--     die Summen pro PL entstehen automatisch.
--   - Beschluss: Die PL-Struktur ist projektabhängig; eine Kategorie
--     gehört in einem Projekt zu genau einem PL.
--   - Meeting 2: Als Positionen dienen die Kostenstellen (cost_types).
--
-- Eine Zeile = eine Kostenstelle eines Projekts mit Budgetbetrag und PL.
-- Je Projekt höchstens eine (nicht gelöschte) Zeile pro Kostenstelle.
--
-- Beim Speichern setzt die API (api/routes/budget-positionen.js)
-- projects.budget_pl1..3 auf die Summen der Positionen je PL und
-- projects.budget auf die Gesamtsumme. Das Budget-Protokoll
-- (20261026f_budget-historie.sql) schreibt die Änderung wie bisher mit.
-- Projekte ohne Positionen bleiben unverändert (Budget von Hand).
--
-- kostentyp_id ohne Fremdschlüssel auf cost_types: Kostentypen werden
-- weich gelöscht; eine Budgetposition soll dann nicht mitverschwinden.
--
-- Kein eigenes BEGIN/COMMIT: der Runner fasst die Datei zusammen mit
-- dem Eintrag in schema_migrations in eine Transaktion
-- (api/scripts/migrate.js).
--
-- Ausfuehren:
--   cd api && npm run migrate

CREATE TABLE IF NOT EXISTS projekt_budget_positionen (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id    uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    kostentyp_id  text NOT NULL,
    pl_category   text,
    betrag        numeric(12,2) NOT NULL DEFAULT 0,
    notiz         text,
    sortierung    integer NOT NULL DEFAULT 0,
    created_at    timestamptz NOT NULL DEFAULT now(),
    updated_at    timestamptz NOT NULL DEFAULT now(),
    created_by    uuid,
    updated_by    uuid,
    deleted_at    timestamptz,
    deleted_by    uuid,
    CONSTRAINT projekt_budget_positionen_kostentyp_check CHECK (btrim(kostentyp_id) <> ''),
    CONSTRAINT projekt_budget_positionen_pl_check CHECK (pl_category IS NULL OR pl_category IN ('PL1', 'PL2', 'PL3')),
    CONSTRAINT projekt_budget_positionen_betrag_check CHECK (betrag >= 0)
);

COMMENT ON TABLE projekt_budget_positionen IS
    'Budget eines Projekts nach Kostenstellen; je Kostenstelle ein PL. Summen je PL werden nach projects.budget_pl1..3 geschrieben.';
COMMENT ON COLUMN projekt_budget_positionen.kostentyp_id IS
    'cost_types.id (Kostenstellennummer, z. B. 5105) - wie datev_bookings.kostentyp';
COMMENT ON COLUMN projekt_budget_positionen.pl_category IS
    'PL1, PL2, PL3 oder leer (keinem PL zugeordnet)';

CREATE INDEX IF NOT EXISTS idx_projekt_budget_positionen_projekt
    ON projekt_budget_positionen (project_id)
 WHERE deleted_at IS NULL;

-- Eine Kostenstelle höchstens einmal je Projekt
CREATE UNIQUE INDEX IF NOT EXISTS uq_projekt_budget_positionen_kostentyp
    ON projekt_budget_positionen (project_id, kostentyp_id)
 WHERE deleted_at IS NULL;

-- Rechte (siehe 20261026g_rechte-nachziehen.sql)
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kunstmeran_app') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE projekt_budget_positionen TO kunstmeran_app;
    END IF;
END $$;

-- Kontrolle nach dem Einspielen:
--   \d projekt_budget_positionen
--   SELECT count(*) FROM projekt_budget_positionen;   -- 0
