-- =====================================================================
-- Tagesinkasso (Kassabuch)
-- Datum: 2026-10-28
-- =====================================================================
--
-- Nachbau von "KASSABUCH 2026.xlsm" (Tagesinkassobuch / Registro dei
-- corrispettivi): ein Blatt pro Monat, eine Zeile pro Tag, Spalten nach
-- Steuersatz getrennt.
--
-- Warum eine eigene Tabelle und nicht shop_kassenabschluss: jene gehoert
-- zum alten Shop-Modul, das leer ist und dessen Schreibwege serverseitig
-- an falschen Spaltennamen scheitern (siehe
-- docs/SHOP_DURCHSICHT_20261027.md, Abschnitt 2). Diese Tabelle haengt
-- an nichts davon und traegt die echten Zahlen - unabhaengig davon, wie
-- die Entscheidung zum Shop ausfaellt.
--
-- Die Spalten heissen wie die Excel-Spalten, damit beim Vergleich klar
-- ist, was wohin gehoert. Der Steuersatz steht im Kommentar; er ist
-- Eigenschaft der Spalte, nicht der Zeile - genau wie in der Excel.
--
-- Gerechnete Werte werden NICHT gespeichert: die Summe Tagesinkasso (M)
-- ist die Summe der Kategorien, die Kassa-Eingaenge insgesamt (Y) sind
-- Summe minus POS plus andere. Beides wird beim Import gegen die Excel
-- geprueft und danach gerechnet. Der laufende Kassastand (AC) wird
-- dagegen gespeichert: er ist die Zahl, die in der Kassa liegen muss,
-- und soll nachlesbar bleiben, auch wenn spaeter jemand eine Zeile
-- aendert.
-- =====================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS shop_tagesinkasso (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    datum               date NOT NULL UNIQUE,

    -- Tagesinkasso aus Steuerbelegen und Registri (Excel-Spalten B-J)
    eintritte           numeric(12,2),   -- (B) Art. 10
    bild_vermietung     numeric(12,2),   -- (C) Art. 10
    shop_4              numeric(12,2),   -- (D) 4 %
    shop_art74          numeric(12,2),   -- (E) Art. 74
    shop_22             numeric(12,2),   -- (F) 22 %
    veranstaltungen     numeric(12,2),   -- (G) 10 %
    bartaetigkeit       numeric(12,2),   -- (H) 10 %
    unterhaltung        numeric(12,2),   -- (I) 22 %
    workshop            numeric(12,2),   -- (J) 22 %
    gratisliste         numeric(12,2),   -- (N) in der Datei durchgehend leer
    anmerkung           text,            -- (O)

    -- Kassa-Eingaenge und -Ausgaenge
    pos_inkasso         numeric(12,2),   -- (T) davon ueber Karte
    andere_eingaenge    numeric(12,2),   -- (W)
    andere_eingaenge_text text,          -- (X)
    bankeinlage         numeric(12,2),   -- (Z)
    barzahlung          numeric(12,2),   -- (AA)
    barzahlung_text     text,            -- (AB)
    kassastand          numeric(12,2),   -- (AC) Saldo am Ende des Tages

    excel_herkunft      text,            -- z.B. "Juli!16"

    created_at          timestamptz DEFAULT now(),
    updated_at          timestamptz DEFAULT now(),
    created_by          uuid,
    updated_by          uuid,
    deleted_at          timestamptz,
    deleted_by          uuid
);

CREATE INDEX IF NOT EXISTS idx_shop_tagesinkasso_datum ON shop_tagesinkasso (datum);

COMMENT ON TABLE shop_tagesinkasso IS
    'Tagesinkasso je Tag, Aufbau wie KASSABUCH <jahr>.xlsm (Registro dei corrispettivi)';
COMMENT ON COLUMN shop_tagesinkasso.kassastand IS
    'Saldo am Ende des Tages, wie in der Excel. Gespeichert, nicht gerechnet.';

-- Der Saldovortrag ist der einzige Wert, der sich aus den Tageszeilen
-- nicht ergibt: er steht vor der ersten Zeile des Jahres.
CREATE TABLE IF NOT EXISTS shop_kassa_vortrag (
    jahr                integer PRIMARY KEY,
    betrag              numeric(12,2) NOT NULL,
    excel_herkunft      text,
    created_at          timestamptz DEFAULT now()
);

COMMENT ON TABLE shop_kassa_vortrag IS
    'Kassastand vor dem ersten Tag des Jahres (Saldovortrag aus dem Kassabuch)';

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kunstmeran_app') THEN
        GRANT ALL PRIVILEGES ON TABLE shop_tagesinkasso, shop_kassa_vortrag TO kunstmeran_app;
    END IF;
END $$;

COMMIT;

SELECT 'shop_tagesinkasso' AS tabelle, COUNT(*) AS zeilen FROM shop_tagesinkasso
UNION ALL
SELECT 'shop_kassa_vortrag', COUNT(*) FROM shop_kassa_vortrag;
