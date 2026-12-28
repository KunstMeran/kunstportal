-- Migration: mehrere Preventivi einer Position wählen
-- Datum: 2026-12-28
--
-- Adriana Ghimp, Mail vom 22.12.2026: "aggiungere la possibilità di
-- scegliere più di un solo preventivo e sommarli". Bisher war je Position
-- höchstens eines gewählt, erzwungen durch einen eindeutigen Teilindex
-- (20261118c_preventivi.sql). Der fällt weg; der geplante Betrag der
-- Position ist jetzt die Summe der gewählten.
--
-- Bestehende Daten ändern sich nicht. Kein eigenes BEGIN/COMMIT (Runner).

DROP INDEX IF EXISTS uq_cost_preventivi_gewaehlt;

COMMENT ON TABLE cost_preventivi IS
    'Preventivi (Angebote) zu einer geplanten Kostenposition. Beliebig viele je Position, beliebig viele gewaehlt.';
COMMENT ON COLUMN cost_preventivi.gewaehlt IS
    'Gewaehlt. Die Summe der gewaehlten ist der geplante Betrag der Position (costs.amount).';
