-- Migration: Recht "IST-Kosten erfassen"
-- Datum: 2026-12-28
--
-- Adriana Ghimp, Mail vom 22.12.2026: "la possibilità di inserire costi
-- effettivi dovrebbe essere eliminata per i PL". Rechnungen kommen aus
-- DATEV bzw. von Barbara; bisher konnte jeder mit Schreibrecht auf
-- "Projekte" IST-Kosten von Hand erfassen.
--
-- Neues Häkchen am Workspace, wie projekt_budget_aendern:
--   workspaces.ist_kosten_erfassen  boolean, Standard false
-- Admins (users.role = 'admin') dürfen immer (api/middleware/auth.js).
-- Geprüft wird in api/routes/costs.js; die Oberfläche blendet Reiter und
-- Knöpfe nur zusätzlich aus.
--
-- WICHTIG nach dem Einspielen: im Workspace von Barbara das Häkchen
-- "IST-Kosten erfassen" setzen - sonst darf das nur noch ein Admin.
--
-- Kein eigenes BEGIN/COMMIT: der Runner fasst die Datei zusammen mit
-- dem Eintrag in schema_migrations in eine Transaktion
-- (api/scripts/migrate.js). Als Eigentümer der Tabellen ausführen, siehe
-- scripts/server/README-migrationen.md (macht scripts/server/deploy.sh).

ALTER TABLE workspaces
    ADD COLUMN IF NOT EXISTS ist_kosten_erfassen boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN workspaces.ist_kosten_erfassen IS
    'Mitglieder dürfen IST-Kosten von Hand erfassen und ändern';

-- Sicht wie in 20261216_projekt-budget-recht.sql, plus ist_kosten_erfassen
DROP VIEW IF EXISTS user_permissions;

CREATE OR REPLACE VIEW user_permissions AS
WITH zahlungsarten_je_benutzer AS (
    SELECT uw.user_id,
           array_agg(DISTINCT za ORDER BY za) AS zahlungsarten
      FROM user_workspaces uw
      JOIN workspaces w ON w.id = uw.workspace_id AND w.is_active = true
      CROSS JOIN LATERAL unnest(w.zahlungsarten) AS za
     GROUP BY uw.user_id
)
SELECT
    u.id as user_id,
    u.email as user_email,
    MAX(w.access_dashboard) as access_dashboard,
    MAX(w.access_projekte) as access_projekte,
    MAX(w.access_rechnungen) as access_rechnungen,
    MAX(w.access_bewegungen) as access_bewegungen,
    MAX(w.access_lieferanten) as access_lieferanten,
    MAX(w.access_mitglieder) as access_mitglieder,
    MAX(w.access_einnahmen) as access_einnahmen,
    MAX(w.access_konfiguration) as access_konfiguration,
    MAX(w.access_inventar) as access_inventar,
    MAX(w.access_reporting) as access_reporting,
    BOOL_OR(w.rechnungen_nur_zugewiesene) as rechnungen_nur_zugewiesene,
    BOOL_OR(uw.is_admin) as is_workspace_admin,
    COALESCE(za.zahlungsarten, '{}'::text[]) as zahlungsarten,
    COALESCE(BOOL_OR(w.projekt_budget_aendern), false) as projekt_budget_aendern,
    COALESCE(BOOL_OR(w.ist_kosten_erfassen), false) as ist_kosten_erfassen
FROM users u
LEFT JOIN user_workspaces uw ON u.id = uw.user_id
LEFT JOIN workspaces w ON uw.workspace_id = w.id AND w.is_active = true
LEFT JOIN zahlungsarten_je_benutzer za ON za.user_id = u.id
GROUP BY u.id, u.email, za.zahlungsarten;

COMMENT ON VIEW user_permissions IS
    'Aggregierte Berechtigungen pro Benutzer ueber alle aktiven Workspaces; zahlungsarten = Vereinigungsmenge, projekt_budget_aendern, ist_kosten_erfassen = in mindestens einem Workspace erlaubt';

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kunstmeran_app') THEN
        GRANT SELECT ON user_permissions TO kunstmeran_app;
        GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE workspaces TO kunstmeran_app;
    END IF;
END $$;
