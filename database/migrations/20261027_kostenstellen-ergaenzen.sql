-- =====================================================================
-- Kostenkategorien: die Kostenstellen ausserhalb der Ausstellungen
-- =====================================================================
--
-- Gewuenscht am 27.10.2026: "dann sollte man weitere Kostenkategorien
-- hinzufuegen koennen siehe excel blatt kostenstellen spalte D alle
-- ausser 5".
--
-- Quelle: data/7_2026_LISTE EINGANGSRECHNUNGEN_BW.xlsx, Blatt
-- "Kostenstellen". Spalte C ist die Kostenstellennummer, Spalte D ihre
-- Bezeichnung, Spalte A/B die uebergeordnete Gruppe.
--
-- In cost_types standen bis jetzt nur die 5xxx, also die Kosten einer
-- Ausstellung (5101 Kuratorenhonorare ... 5204 Publikation Vertrieb).
-- Alles andere - Personal, Miete, Betriebsspesen, Reparaturen,
-- Beratungen, Spesen, Werbung, Shop, Investitionen - liess sich einer
-- Buchung nicht zuordnen. Genau diese Kosten sind die
-- Strukturkosten, um die es in der Besprechung ging.
--
-- Neu dazu: 49 Kostenstellen.
--
-- Die Gruppe steht in einer eigenen Spalte und ist nicht aus der
-- Nummer errechnet. Der Zusammenhang Nummer -> Gruppe steht nur in
-- dieser Excel (2111 gehoert zu 2100 Mieten, nicht zu 2000 Gebaeude),
-- und bei einer von Hand angelegten Kategorie gibt es ihn gar nicht.
-- Eine Oberflaeche, die ihn errechnet, raet.
--
-- Bestehende Zeilen werden NICHT ueberschrieben (ON CONFLICT DO
-- NOTHING): ein von Hand geaenderter Name bleibt stehen. Die Gruppe
-- wird nur dort gesetzt, wo keine steht.
--
-- Mehrfach einspielbar.
-- =====================================================================

ALTER TABLE cost_types
    ADD COLUMN IF NOT EXISTS gruppe text;

COMMENT ON COLUMN cost_types.gruppe IS
    'Uebergeordnete Kostenstellen-Gruppe, z. B. "2200 Betriebsspesen". Gruppiert die Auswahllisten; leer = ohne Gruppe.';

-- --------------------------------------------------------------------
-- Die Kostenstellen aus Spalte D, ohne die 5xxx
-- --------------------------------------------------------------------
CREATE TEMP TABLE kst_neu (id text, name text, gruppe text) ON COMMIT DROP;

INSERT INTO kst_neu (id, name, gruppe) VALUES
    ('1100', 'Festes Team inkl. Sozialabgaben und Praktikanten', '1000 Personal'),
    ('1111', 'Betriebskantine o. Essenmarken', '1000 Personal'),
    ('1112', 'Kurse und Weiterbildung', '1000 Personal'),
    ('1113', 'Aerztliche Untersuchungen Arbeitnehmer', '1000 Personal'),
    ('1114', 'Reisekosten Mitarbeiter/Vorstand', '1000 Personal'),
    ('2111', 'Miete Kunsthaus', '2100 Mieten'),
    ('2112', 'Miete Kunsthaus Bar', '2100 Mieten'),
    ('2113', 'Miete Büro', '2100 Mieten'),
    ('2114', 'Miete Lager', '2100 Mieten'),
    ('2115', 'Mietnebenspesen', '2100 Mieten'),
    ('2211', 'Wasser', '2200 Betriebsspesen'),
    ('2212', 'Strom', '2200 Betriebsspesen'),
    ('2213', 'Gas', '2200 Betriebsspesen'),
    ('2214', 'Müll', '2200 Betriebsspesen'),
    ('2215', 'Reinigung', '2200 Betriebsspesen'),
    ('2216', 'Telefon/Internet', '2200 Betriebsspesen'),
    ('2217', 'Mobiltelefon', '2200 Betriebsspesen'),
    ('2218', 'Büromaterial', '2200 Betriebsspesen'),
    ('2219', 'Wäsche', '2200 Betriebsspesen'),
    ('2220', 'DL Webseite', '2200 Betriebsspesen'),
    ('2221', 'Versicherung', '2200 Betriebsspesen'),
    ('2222', 'Verbrauchsmaterial (Kikinger, Aspiag,...)', '2200 Betriebsspesen'),
    ('2223', 'Software/EDV', '2200 Betriebsspesen'),
    ('2301', 'Klima/Sanitär/Pumpe', '2300 Reparaturen /Instandhaltung/Wartung'),
    ('2302', 'Elektro/Maler', '2300 Reparaturen /Instandhaltung/Wartung'),
    ('2303', 'Brandschutz/Sicherheit/Alarm', '2300 Reparaturen /Instandhaltung/Wartung'),
    ('2304', 'Aufzug', '2300 Reparaturen /Instandhaltung/Wartung'),
    ('2305', 'Kassa', '2300 Reparaturen /Instandhaltung/Wartung'),
    ('2306', 'Büromaschinen', '2300 Reparaturen /Instandhaltung/Wartung'),
    ('2307', 'Anderes (Kaminkehrer, Gastherme, Bar,…)', '2300 Reparaturen /Instandhaltung/Wartung'),
    ('3101', 'Wirtschafts- und Steuerberatung', '3100 Beratungen'),
    ('3102', 'Lohn- und Personalberatung', '3100 Beratungen'),
    ('3103', 'Verwaltung und Buchhaltung', '3100 Beratungen'),
    ('3104', 'Unternehmensberatung', '3100 Beratungen'),
    ('3105', 'Rechtsberatung, Notar, andere Beratungen', '3100 Beratungen'),
    ('3201', 'Postspesen', '3200 Spesen und Gebühren'),
    ('3202', 'Register- und Stempelgebühren', '3200 Spesen und Gebühren'),
    ('3203', 'Bankspesen, Zinsen und Bürgschaften', '3200 Spesen und Gebühren'),
    ('3204', 'Repräsentationsspesen allgemein', '3200 Spesen und Gebühren'),
    ('3205', 'sonstige Gebühren und Spesen', '3200 Spesen und Gebühren'),
    ('3206', 'Abos und Bibliothek', '3200 Spesen und Gebühren'),
    ('3207', 'Mitgliedschaften', '3200 Spesen und Gebühren'),
    ('3301', 'Grafik und Druckkosten Allgemein', '3300 Werbung und Öffentlichkeitsarbeit'),
    ('3302', 'Online Marketing (Newsletter, Meta,…)', '3300 Werbung und Öffentlichkeitsarbeit'),
    ('3303', 'Werbung und Öffentlichkeitsarbeit Allgemein', '3300 Werbung und Öffentlichkeitsarbeit'),
    ('3304', 'Anzeigen in Zeitungen', '3300 Werbung und Öffentlichkeitsarbeit'),
    ('4010', 'Waren', '4000 Shop'),
    ('4020', 'Bücher', '4000 Shop'),
    ('6000', 'Investitionen', '6000 Investitionen')
;

INSERT INTO cost_types (id, name, description, is_active, gruppe)
SELECT k.id, k.name, k.name, true, NULLIF(k.gruppe, '')
  FROM kst_neu k
ON CONFLICT (id) DO NOTHING;

-- Gruppe nachtragen, wo noch keine steht - auch bei Zeilen, die es
-- vorher schon gab.
UPDATE cost_types c
   SET gruppe = NULLIF(k.gruppe, '')
  FROM kst_neu k
 WHERE c.id = k.id
   AND c.gruppe IS NULL
   AND NULLIF(k.gruppe, '') IS NOT NULL;

-- Die 5xxx sind die Kosten einer Ausstellung. Sie standen schon da,
-- hatten aber noch keine Gruppe.
UPDATE cost_types
   SET gruppe = '5000 Ausstellungen/Projekte'
 WHERE gruppe IS NULL
   AND id ~ '^5[0-9]{3}$';

-- --------------------------------------------------------------------
-- Bericht
-- --------------------------------------------------------------------
DO $$
DECLARE
    gesamt integer;
    ohne_gruppe integer;
    zeile record;
BEGIN
    SELECT count(*) INTO gesamt FROM cost_types WHERE deleted_at IS NULL;
    SELECT count(*) INTO ohne_gruppe FROM cost_types WHERE deleted_at IS NULL AND gruppe IS NULL;

    RAISE NOTICE 'Kostentypen jetzt: % (davon ohne Gruppe: %)', gesamt, ohne_gruppe;

    FOR zeile IN
        SELECT COALESCE(gruppe, '(ohne Gruppe)') AS gruppe, count(*) AS anzahl
          FROM cost_types WHERE deleted_at IS NULL
         GROUP BY 1 ORDER BY 1
    LOOP
        RAISE NOTICE '  % : %', zeile.gruppe, zeile.anzahl;
    END LOOP;
END $$;
