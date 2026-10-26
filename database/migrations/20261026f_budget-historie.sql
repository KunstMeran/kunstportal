-- =====================================================================
-- Budget-Aenderungen mitschreiben, mit Grund
-- =====================================================================
--
-- Gewuenscht am 26.10.2026:
--   "wenn man ein budget aendert sollte man das vorher sehen praktisch
--    ein logging"
--   "man soll, wenn man das budget erhoeht, auch einen grund eingeben
--    koennen"
--
-- Bisher stand in projects nur der aktuelle Wert. Wer wann von wie viel
-- auf wie viel erhoeht hat und warum, war nicht nachvollziehbar -
-- updated_at/updated_by sagen nur, dass irgendetwas am Projekt geaendert
-- wurde.
--
-- Umsetzung bewusst als Trigger, nicht in der Anwendung:
-- Das Budget wird an mehreren Stellen geschrieben (Projekt-Formular,
-- generischer PUT, Importe, Handarbeit per psql). Ein Trigger erfasst
-- alle davon. Eine Protokollierung in der API haette genau die Luecken,
-- die man spaeter sucht.
--
-- Der Grund kommt ueber eine Transaktionsvariable:
--
--     SELECT set_config('app.budget_grund', 'Mehrkosten Transport', true);
--     UPDATE projects SET budget = ... WHERE id = ...;
--
-- Das `true` macht sie transaktionslokal - sie wirkt nur bis zum COMMIT
-- und kann nicht versehentlich in die naechste Anfrage durchschlagen.
-- Wird sie nicht gesetzt, steht grund auf NULL: die Aenderung ist
-- trotzdem protokolliert, nur ohne Begruendung. Das ist Absicht - eine
-- fehlende Begruendung darf keine Aenderung verhindern, sonst scheitert
-- der naechste Import.
-- =====================================================================

-- Gegen PostgreSQL 16 durchgespielt (26.10.2026), sechs Faelle:
--   Aenderung mit Grund          -> protokolliert, mit Grund
--   Aenderung ohne Grund         -> protokolliert, Grund NULL
--   Aenderung ohne Budget-Bezug  -> nichts protokolliert
--   PL1 und PL2 in einem UPDATE  -> zwei Zeilen, derselbe Grund
--   NULL -> 0                    -> nichts protokolliert
--   naechste Transaktion         -> Grund greift NICHT durch
-- Ausserdem: zweiter Lauf der Migration laeuft fehlerfrei, und ein
-- geloeschtes Projekt nimmt sein Protokoll mit.

BEGIN;

CREATE TABLE IF NOT EXISTS project_budget_changes (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id  uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    feld        text NOT NULL,
    alt_betrag  numeric,
    neu_betrag  numeric,
    grund       text,
    changed_by  uuid,
    changed_at  timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE project_budget_changes IS
    'Protokoll aller Aenderungen an den Budget-Spalten von projects. Wird vom Trigger trg_log_budget_aenderung gefuellt, nicht von der Anwendung.';
COMMENT ON COLUMN project_budget_changes.feld IS
    'Welche Spalte: budget, budget_pl1, budget_pl2 oder budget_pl3.';
COMMENT ON COLUMN project_budget_changes.grund IS
    'Begruendung aus der Transaktionsvariable app.budget_grund. NULL, wenn die Aenderung nicht ueber das Formular kam.';

-- Historie eines Projekts, neueste zuerst - die einzige Abfrage, die es
-- auf diese Tabelle gibt.
CREATE INDEX IF NOT EXISTS idx_budget_changes_project
    ON project_budget_changes(project_id, changed_at DESC);

-- --------------------------------------------------------------------
-- Trigger
-- --------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_log_budget_aenderung()
RETURNS trigger AS $$
DECLARE
    grund_text text := nullif(current_setting('app.budget_grund', true), '');
    spalte     text;
    alt_wert   numeric;
    neu_wert   numeric;
BEGIN
    FOR spalte, alt_wert, neu_wert IN
        SELECT * FROM (VALUES
            ('budget',     OLD.budget,     NEW.budget),
            ('budget_pl1', OLD.budget_pl1, NEW.budget_pl1),
            ('budget_pl2', OLD.budget_pl2, NEW.budget_pl2),
            ('budget_pl3', OLD.budget_pl3, NEW.budget_pl3)
        ) AS t(spalte, alt_wert, neu_wert)
    LOOP
        -- coalesce, damit NULL -> 0 nicht als Aenderung gilt. Beides
        -- bedeutet "kein Budget".
        IF coalesce(alt_wert, 0) <> coalesce(neu_wert, 0) THEN
            INSERT INTO project_budget_changes
                (project_id, feld, alt_betrag, neu_betrag, grund, changed_by)
            VALUES
                (NEW.id, spalte, alt_wert, neu_wert, grund_text, NEW.updated_by);
        END IF;
    END LOOP;

    RETURN NULL;   -- AFTER-Trigger, der Rueckgabewert wird verworfen
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_log_budget_aenderung ON projects;
CREATE TRIGGER trg_log_budget_aenderung
    AFTER UPDATE ON projects
    FOR EACH ROW
    EXECUTE FUNCTION fn_log_budget_aenderung();

DO $$
BEGIN
    RAISE NOTICE 'Budget-Protokoll aktiv. Bestehende Budgets sind nicht rueckwirkend erfasst - die Historie beginnt mit der naechsten Aenderung.';
END $$;

-- ---------------------------------------------------------------------
-- Rechte fuer den Anwendungsbenutzer
-- ---------------------------------------------------------------------
-- Die Tabellen gehoeren postgres; der Anwendungsbenutzer
-- (kunstmeran_app) hat seine Rechte PRO TABELLE per GRANT. Ein frueher
-- einmal erteiltes "GRANT ALL ON ALL TABLES IN SCHEMA public" gilt nur
-- fuer die damals vorhandenen Tabellen - eine neu angelegte Tabelle
-- bekommt davon nichts.
--
-- Ohne diesen Block waere project_budget_changes fuer die Anwendung unsichtbar, und
-- der Fehler ("permission denied for table project_budget_changes") zeigte sich erst,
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
        EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE project_budget_changes TO %I', rolle);
        RAISE NOTICE 'Rechte auf project_budget_changes an % erteilt', rolle;
    ELSE
        RAISE WARNING 'Rolle % existiert nicht - keine Rechte auf project_budget_changes erteilt. Die Anwendung kann die Tabelle dann nicht benutzen.', rolle;
    END IF;
END $$;

COMMIT;
