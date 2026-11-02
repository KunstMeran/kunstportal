-- Migration: Sichtbarkeit eines Projekts je Workspace
-- Datum: 2026-11-02
--
-- Bisher sah jeder, der ueberhaupt Zugriff auf das Modul "projekte"
-- hatte, ALLE Projekte. Gewollt ist: pro Projekt einstellbar, welche
-- Workspaces es sehen.
--
-- Zwei Spalten auf projects:
--
--   sichtbarkeit         'alle'        jeder mit Modulzugriff sieht es (Vorgabe)
--                        'workspaces'  nur die in sichtbar_workspaces
--                                      aufgefuehrten Workspaces
--                        'admin'       nur Admins (users.role = 'admin')
--
--   sichtbar_workspaces  Liste von workspaces.id - gilt NUR bei
--                        sichtbarkeit = 'workspaces'. Bei 'alle' und
--                        'admin' wird sie nicht ausgewertet; sie bleibt
--                        stehen, damit ein Hin- und Herschalten die
--                        Auswahl nicht verliert.
--
-- Regeln (festgelegt am 02.11.2026):
--   - Admins (users.role = 'admin') sehen immer alles. Das steht NICHT
--     in der Datenbank, sondern in api/middleware/auth.js - die Rolle
--     wird dort frisch gelesen.
--   - Ueber mehrere Workspaces hinweg genuegt EINE Uebereinstimmung,
--     wie bei der uebrigen Aggregation in user_permissions (MAX /
--     BOOL_OR): eine Erlaubnis in einem Workspace wird durch einen
--     anderen nicht zurueckgenommen.
--   - Interne Projekte (ist_ausstellung IS NOT TRUE - Verwaltung,
--     Strukturkosten) sind standardmaessig nur fuer Admins sichtbar.
--     Umstellbar wie jedes andere Projekt; der Wert ist eine Vorgabe,
--     keine Sperre.
--
-- Kein Fremdschluessel auf workspaces: ein uuid[] kann keinen haben.
-- Ein geloeschter Workspace hinterlaesst also eine ID ohne Zeile. Das
-- ist unkritisch - sie trifft dann auf niemanden mehr zu, und die API
-- verwirft unbekannte IDs beim Speichern (api/routes/projects.js).
--
-- Wiederholbar: alle Anweisungen sind IF NOT EXISTS bzw. werden vorher
-- verworfen. Das einmalige Nachziehen der Bestandsdaten greift nur dort,
-- wo die Spalte noch unveraendert auf dem Default steht - ein zweiter
-- Lauf ueberschreibt damit keine inzwischen von Hand gesetzte
-- Sichtbarkeit.
--
-- Ausfuehren (wiederholbar):
--   cd api && npm run migrate
--
-- Danach die API neu starten: middleware/spalten.js cacht das
-- Tabellenschema pro Prozess, sonst werden sichtbarkeit und
-- sichtbar_workspaces als unbekannte Spalten mit HTTP 400 abgewiesen.

BEGIN;

-- ==========================================================
-- Hilfsfunktion: die drei gueltigen Stufen an einer Stelle
-- ==========================================================
-- So steht der Wertebereich nur einmal im SQL. IMMUTABLE, damit er in
-- einem CHECK zulaessig ist.
CREATE OR REPLACE FUNCTION projekt_sichtbarkeit_stufen()
RETURNS text[]
LANGUAGE sql
IMMUTABLE
AS $$ SELECT ARRAY['alle', 'workspaces', 'admin']::text[] $$;

COMMENT ON FUNCTION projekt_sichtbarkeit_stufen() IS
    'Die drei gueltigen Stufen der Projekt-Sichtbarkeit: alle, workspaces, admin';

-- ==========================================================
-- Projekt: wer darf es sehen?
-- ==========================================================
ALTER TABLE projects
    ADD COLUMN IF NOT EXISTS sichtbarkeit text NOT NULL DEFAULT 'alle';

-- CHECK vorher verwerfen, damit die Migration wiederholbar bleibt -
-- ADD CONSTRAINT kennt kein IF NOT EXISTS.
ALTER TABLE projects DROP CONSTRAINT IF EXISTS projects_sichtbarkeit_check;
ALTER TABLE projects ADD CONSTRAINT projects_sichtbarkeit_check
    CHECK (sichtbarkeit IN ('alle', 'workspaces', 'admin'));

COMMENT ON COLUMN projects.sichtbarkeit IS
    'Wer sieht das Projekt: alle (jeder mit Modulzugriff), workspaces (nur sichtbar_workspaces), admin (nur users.role = admin)';

ALTER TABLE projects
    ADD COLUMN IF NOT EXISTS sichtbar_workspaces uuid[] NOT NULL DEFAULT '{}'::uuid[];

COMMENT ON COLUMN projects.sichtbar_workspaces IS
    'IDs der Workspaces, die dieses Projekt sehen - gilt nur bei sichtbarkeit = workspaces';

-- ==========================================================
-- Bestandsdaten einmalig nachziehen
-- ==========================================================
-- Interne Projekte (Verwaltung, Strukturkosten) sind standardmaessig
-- nur fuer Admins sichtbar; alle anderen bleiben auf 'alle'.
--
-- ist_ausstellung IS NOT TRUE und nicht "= false": die Spalte hat
-- DEFAULT true, kann aber NULL enthalten (Zeilen von vor
-- add-ist-ausstellung-to-projects.sql). NULL heisst hier "keine
-- Ausstellung", wie in der uebrigen Auswertung.
--
-- Das WHERE sichtbarkeit = 'alle' ist der Schutz gegen ein erneutes
-- Einspielen: nur dort, wo noch der Default steht, wird gesetzt. Wer
-- ein internes Projekt bewusst auf 'alle' oder 'workspaces' gestellt
-- hat, verliert das beim zweiten Lauf - im Fall 'alle' ist das nicht zu
-- unterscheiden und bewusst in Kauf genommen; die Migration laeuft
-- genau einmal (schema_migrations).
UPDATE projects
   SET sichtbarkeit = 'admin'
 WHERE ist_ausstellung IS NOT TRUE
   AND sichtbarkeit = 'alle';

-- ==========================================================
-- Index
-- ==========================================================
-- Gefiltert wird mit "sichtbarkeit = 'alle' OR (sichtbarkeit =
-- 'workspaces' AND sichtbar_workspaces && $1)". Der Teilindex deckt den
-- zweiten Zweig ab; GIN, weil && ein Array-Ueberschneidungsoperator
-- ist. Der erste Zweig trifft die Mehrheit der Zeilen und wird ohnehin
-- sequenziell gelesen.
CREATE INDEX IF NOT EXISTS idx_projects_sichtbar_workspaces
    ON projects USING gin (sichtbar_workspaces)
 WHERE sichtbarkeit = 'workspaces';

-- Fuer die Projektliste: aktive Projekte je Stufe.
CREATE INDEX IF NOT EXISTS idx_projects_sichtbarkeit
    ON projects (sichtbarkeit) WHERE deleted_at IS NULL;

-- ==========================================================
-- Rechte (siehe 20261026g_rechte-nachziehen.sql)
-- ==========================================================
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kunstmeran_app') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE projects TO kunstmeran_app;
        GRANT EXECUTE ON FUNCTION projekt_sichtbarkeit_stufen() TO kunstmeran_app;
    END IF;
END $$;

COMMIT;

-- Kontrolle nach dem Einspielen:
--   SELECT projekt_sichtbarkeit_stufen();
--   SELECT sichtbarkeit, count(*) FROM projects
--    WHERE deleted_at IS NULL GROUP BY sichtbarkeit ORDER BY sichtbarkeit;
--   SELECT name, ist_ausstellung, sichtbarkeit, sichtbar_workspaces
--     FROM projects WHERE deleted_at IS NULL ORDER BY name;
