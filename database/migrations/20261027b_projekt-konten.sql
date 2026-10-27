-- =====================================================================
-- Interne Projekte ziehen ihre Buchungen ueber Bilanzkonten
-- =====================================================================
--
-- Gewuenscht am 27.10.2026: "wenn es als internes projekt
-- gekennzeichnet wird brauchen wir keine verantwortlichen und auch
-- keinen datev-id aber hier sollte man die bilanzkonten irgendwo
-- auswaehlen dann werden alle bewegungen anhand vom bilanzkonto hier
-- synchronisiert und auch im anbetracht des zeitraums".
--
-- Hintergrund: eine Ausstellung hat in DATEV eine Kostenstelle, und
-- die Zuordnung einer Buchung laeuft darueber -
-- datev_bookings.projekt_id enthaelt diese Kostenstelle (die Spalte
-- ist text, nicht der Fremdschluessel auf projects). Ein internes
-- Projekt wie "Strukturkosten" oder "Verwaltung" hat keine
-- Kostenstelle; was es ausmacht, sind seine Konten: Miete, Strom,
-- Telefon. Statt jede Buchung von Hand zuzuordnen, haengen die Konten
-- am Projekt, und die Zuordnung ergibt sich daraus.
--
-- Der Zeitraum ist der des Projekts (projects.start_date /
-- projects.end_date) - dafuer braucht es keine zweite Angabe.
--
-- konto_pattern mit % als Platzhalter, wie in chart_of_accounts:
-- "2211" trifft genau dieses Konto, "22%" alle Betriebsspesen. Der
-- Vergleich laeuft mit LIKE, deshalb ist ein Muster ohne % eine exakte
-- Uebereinstimmung.
--
-- Was diese Migration NICHT tut: Buchungen zuordnen. Das ist eine
-- Handlung, nicht ein Schema - sie laeuft ueber
-- POST /api/v1/projects/:id/konten-zuordnen, nach dem Import und auf
-- Knopfdruck.
--
-- Mehrfach einspielbar.
-- =====================================================================

CREATE TABLE IF NOT EXISTS project_konten (
    id bigserial PRIMARY KEY,
    project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    konto_pattern text NOT NULL,
    created_at timestamptz DEFAULT now(),
    created_by uuid,
    CONSTRAINT project_konten_eindeutig UNIQUE (project_id, konto_pattern)
);

COMMENT ON TABLE project_konten IS
    'Bilanzkonten eines Projekts. Buchungen auf diesen Konten im Zeitraum des Projekts werden ihm zugeordnet. Gedacht fuer interne Projekte, die keine DATEV-Kostenstelle haben.';
COMMENT ON COLUMN project_konten.konto_pattern IS
    'Konto oder Muster mit % als Platzhalter, wie in chart_of_accounts. Verglichen wird mit LIKE - ohne % ist es eine exakte Uebereinstimmung.';

CREATE INDEX IF NOT EXISTS idx_project_konten_projekt
    ON project_konten (project_id);

-- --------------------------------------------------------------------
-- Rechte
-- --------------------------------------------------------------------
-- Auf diesem Server gehoeren die Tabellen postgres und die
-- Anwendungsrolle hat ihre Rechte pro Tabelle. Seit
-- 20261026g_rechte-nachziehen.sql gibt es Default-Privilegien, aber
-- die haengen am erzeugenden Benutzer - laeuft die Migration als
-- jemand anderes, fehlen sie. Darum ausdruecklich, wie in
-- 20261026b_import-laeufe.sql.
DO $$
DECLARE
    rolle text;
BEGIN
    FOR rolle IN
        SELECT rolname FROM pg_roles
         WHERE rolname IN ('kunstmeran_app', 'kunstmeran')
    LOOP
        EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON project_konten TO %I', rolle);
        EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE project_konten_id_seq TO %I', rolle);
        RAISE NOTICE 'Rechte auf project_konten fuer % erteilt.', rolle;
    END LOOP;
END $$;
