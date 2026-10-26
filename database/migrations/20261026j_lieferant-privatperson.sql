-- =====================================================================
-- Lieferanten koennen Privatpersonen sein
-- =====================================================================
--
-- Gemeldet im Gespraech vom 26.10.2026. Barbara wollte den Vermieter
-- als Lieferant anlegen, um die Miete von Hand erfassen zu koennen:
-- "Der hat keine Partita IVA ... Mehrwertsteuernummer hat er." Und
-- nach dem Versuch: "Ah, es ist Partitaiva. Na, logisch, die kann ja
-- gar nicht hingehen."
--
-- Derselbe Fall bei Honorarnoten von Kleinunternehmerinnen: "Das ist
-- eine Kleinunternehmerin, die braucht keine E-Rechnung machen und
-- nichts, sondern muesste ich da eben sie da hinzufuegen."
--
-- Eine Privatperson hat keine Partita IVA, sondern eine Steuernummer
-- (codice fiscale, 16 Zeichen aus Buchstaben und Ziffern). Das
-- Formular verlangte das Format "IT + 11 Ziffern oder 11 Ziffern" und
-- liess eine Steuernummer damit nicht durch.
--
-- Was diese Migration NICHT tut: suppliers.partita_iva umbenennen oder
-- auf NULL erlaubt setzen. Die Spalte ist der Schluessel, an dem
-- datev_bookings und invoices haengen (beide haben selbst eine Spalte
-- partita_iva und verknuepfen darueber), und sie ist die idColumn des
-- CRUD-Routers. Sie bleibt also die identifizierende Steuerkennung -
-- bei einer Organisation die Partita IVA, bei einer Privatperson die
-- Steuernummer. Der Spaltenname passt dann fuer Privatpersonen nicht
-- mehr genau; das steht als Kommentar an der Spalte, und ein
-- Umbenennen waere ein eigener Umbau durch alle verknuepften Tabellen.
--
-- Mehrfach einspielbar.
-- =====================================================================

ALTER TABLE suppliers
    ADD COLUMN IF NOT EXISTS typ text NOT NULL DEFAULT 'organisation';

-- Die Pruefung getrennt anlegen, damit ein zweiter Lauf nicht abbricht
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'suppliers_typ_check'
    ) THEN
        ALTER TABLE suppliers
            ADD CONSTRAINT suppliers_typ_check
            CHECK (typ IN ('organisation', 'privatperson'));
        RAISE NOTICE 'Pruefung suppliers_typ_check angelegt.';
    ELSE
        RAISE NOTICE 'Pruefung suppliers_typ_check war schon vorhanden.';
    END IF;
END $$;

COMMENT ON COLUMN suppliers.typ IS
    'organisation (Partita IVA) oder privatperson (Steuernummer/codice fiscale). Bestehende Eintraege sind Organisationen.';
COMMENT ON COLUMN suppliers.partita_iva IS
    'Identifizierende Steuerkennung und Schluessel zu datev_bookings/invoices: bei typ=organisation die Partita IVA, bei typ=privatperson die Steuernummer.';
COMMENT ON COLUMN suppliers.codice_fiscale IS
    'Steuernummer. Bei typ=privatperson identisch mit partita_iva, weil dort die Steuernummer der Schluessel ist.';
