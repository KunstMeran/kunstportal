-- Migration: Mehrere Zahlungen pro Mitglied und Jahr erlauben
-- Datum: 2026-09-27
-- Beschreibung: Ein Mitglied kann nun mehrere Zahlungen pro Jahr haben:
--   - Zahlung von 1000€ (jemand zahlt für mehrere Jahre)
--   - Rückzahlung von -900€ (Erstattung)
--   - Normale Zahlung von 100€
-- Auch negative Beträge (Rückzahlungen) sind erlaubt.

-- 1. Alte Unique Constraint entfernen
ALTER TABLE member_payments
    DROP CONSTRAINT IF EXISTS member_payments_member_year_unique;

ALTER TABLE member_payments
    DROP CONSTRAINT IF EXISTS member_payments_member_id_year_key;

-- Keine neue UNIQUE-Constraint mehr!
-- Ein Mitglied kann jetzt mehrere Zahlungen pro Jahr haben.

-- 2. Index für schnelle Abfragen nach member_id + year (ohne UNIQUE)
DROP INDEX IF EXISTS idx_member_payments_member_year;
CREATE INDEX IF NOT EXISTS idx_member_payments_member_year
    ON member_payments(member_id, year);

-- Bestehender Index für datev_buchung_id bleibt
-- (wurde in allow-multiple-members-per-booking.sql erstellt)

-- BEISPIELE:
-- Mitglied A 2026: 1000€ (jemand zahlt für viele auf einmal)
-- Mitglied A 2026: -900€ (Rückzahlung)  <- Jetzt möglich!
-- Mitglied A 2026: 100€ (Beitrag)       <- Jetzt möglich!
