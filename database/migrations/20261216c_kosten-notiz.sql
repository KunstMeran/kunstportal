-- Migration: Notiz an manuellen und geplanten Kosten
-- Datum: 2026-12-16
--
-- Meeting "Controlling Update" 16.12.2026 (To-do C14,
-- docs/TODO_Meeting_2026-12-16.md): Notizen gab es in der Projekttabelle
-- nur bei DATEV-Rechnungen (invoices.notizen). Bei geplanten Positionen
-- war die Spalte sichtbar, aber leer und nicht bearbeitbar.
--
-- costs.notiz: freie Notiz zu einer geplanten oder manuell erfassten
-- IST-Position. Geschrieben ueber PUT /api/v1/costs/:id (Spalte wird
-- dort gegen das Schema geprueft, keine API-Aenderung noetig).
--
-- Kein eigenes BEGIN/COMMIT (api/scripts/migrate.js).
--
-- Ausfuehren:
--   cd api && npm run migrate

ALTER TABLE costs
    ADD COLUMN IF NOT EXISTS notiz text;

COMMENT ON COLUMN costs.notiz IS
    'Freie Notiz zu einer geplanten oder manuellen IST-Position (Projekttabelle, Spalte Notiz)';
