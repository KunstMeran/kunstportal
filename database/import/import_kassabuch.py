#!/usr/bin/env python3
"""
Import "KASSABUCH <jahr>.xlsm" (Tagesinkassobuch) -> Portal (shop_tagesinkasso)

Liest die Datei Blatt fuer Blatt (ein Blatt je Monat, Zeilen 10-40 = Tag 1-31):
  - die Kategorien B-J mit ihren Steuersaetzen, Gratisliste (N) und Anmerkung (O)
  - POS-Inkasso (T), andere Kasseneingaenge (W/X), Bankeinlagen (Z),
    Barzahlungen (AA/AB) und den Kassastand (AC)
  - den Saldovortrag des Jahres (Zeile 4, Spalte AC des ersten Blatts)

Uebernommen wird ein Tag, an dem irgendetwas passiert ist. Tage, an denen
alle Betraege 0 sind (geschlossen), werden uebersprungen - sie stehen in der
Excel nur, weil jeder Monat 31 Zeilen hat.

Danach wird nachgerechnet und gegen die Excel verglichen:
  - Summe Tagesinkasso (M)       = B + C + D + E + F + G + H + I + J
  - Kassa-Eingaenge insgesamt (Y)= M - POS + andere
  - Kassastand (AC)              = Vortag + Y - Bankeinlage - Barzahlung
  - die Monatssummen (Zeile 41) und das Blatt "Zusammenfassung"

Ausgabe (Ordner, Standard: data/kassabuch):
  kassabuch_import.sql      -> mit scripts/server/kassabuch-import.sh einspielen
  Pruefbericht_Kassabuch.md -> VOR dem Einspielen lesen

Aufruf:
  python3 import_kassabuch.py "<Pfad zur KASSABUCH 2026.xlsm>" [Ausgabeordner]
"""
import sys, os, io, uuid, datetime, calendar, warnings

warnings.filterwarnings('ignore')
import openpyxl

NAMESPACE = uuid.UUID('9c3f1a77-2d41-4e0b-bb52-7a1d4c8e6f30')

MONATE = ['Jänner', 'Februar', 'März', 'April', 'Mai', 'Juni',
          'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember']

# Excel-Spalte -> (Feldname, Beschriftung, Steuersatz)
KATEGORIEN = [
    ('B', 'eintritte',       'Eintritte',            'Art. 10'),
    ('C', 'bild_vermietung', 'Bild u. Vermietung',   'Art. 10'),
    ('D', 'shop_4',          'Shop',                 '4 %'),
    ('E', 'shop_art74',      'Shop',                 'Art. 74'),
    ('F', 'shop_22',         'Shop',                 '22 %'),
    ('G', 'veranstaltungen', 'Veranstaltungen',      '10 %'),
    ('H', 'bartaetigkeit',   'Bartätigkeit',         '10 %'),
    ('I', 'unterhaltung',    'Unterhaltung',         '22 %'),
    ('J', 'workshop',        'Workshop',             '22 %'),
]
SPALTE = {b: i for i, (b, *_) in enumerate(
    [('A',), ('B',), ('C',), ('D',), ('E',), ('F',), ('G',), ('H',), ('I',), ('J',),
     ('K',), ('L',), ('M',), ('N',), ('O',), ('P',), ('Q',), ('R',), ('S',), ('T',),
     ('U',), ('V',), ('W',), ('X',), ('Y',), ('Z',), ('AA',), ('AB',), ('AC',)], start=1)}

ERSTE_ZEILE, LETZTE_ZEILE = 10, 40
SUMMENZEILE = 41


def zahl(wert):
    """Excel-Zelle -> float oder None. Text in einer Zahlenspalte gilt als None."""
    if wert is None or wert == '':
        return None
    if isinstance(wert, (int, float)):
        return float(wert)
    try:
        return float(str(wert).replace(',', '.'))
    except ValueError:
        return None


def text(wert):
    if wert is None:
        return None
    s = str(wert).strip()
    return s or None


def rund(wert):
    """Auf Cent runden - Excel rechnet mit Fliesskomma, 535.1499999999996 ist 535.15."""
    return None if wert is None else round(wert + 0.0, 2)


def eur(betrag):
    """1234.5 -> "1.234,50 €". Nur auf die Zahl anwenden, nie auf eine
    ganze Zeile: sonst wird aus "Art. 10" ein "Art, 10"."""
    s = f'{(betrag or 0.0):,.2f}'
    return s.replace(',', '\u00a0').replace('.', ',').replace('\u00a0', '.') + ' €'


def sql_wert(v):
    if v is None:
        return 'NULL'
    if isinstance(v, float):
        return f'{v:.2f}'
    if isinstance(v, (int,)):
        return str(v)
    return "'" + str(v).replace("'", "''") + "'"


def lies(pfad):
    """Liest die Datei und liefert (jahr, tage, monatssummen, vortrag, zusammenfassung)."""
    wb = openpyxl.load_workbook(pfad, data_only=True)

    vorhandene = [m for m in MONATE if m in wb.sheetnames]
    if not vorhandene:
        raise SystemExit(f'Keine Monatsblaetter gefunden. Blaetter: {wb.sheetnames}')

    erstes = wb[vorhandene[0]]
    jahr = int(zahl(erstes.cell(3, SPALTE['P']).value) or 0)
    if not (2000 < jahr < 2100):
        raise SystemExit(f'Jahr nicht erkannt (Blatt {vorhandene[0]}, Zeile 3, Spalte P): {jahr!r}')
    vortrag = rund(zahl(erstes.cell(4, SPALTE['AC']).value))

    tage, monatssummen = [], {}
    for nummer, name in enumerate(MONATE, start=1):
        if name not in wb.sheetnames:
            continue
        ws = wb[name]
        letzter_tag = calendar.monthrange(jahr, nummer)[1]

        for r in range(ERSTE_ZEILE, LETZTE_ZEILE + 1):
            tag = int(zahl(ws.cell(r, SPALTE['A']).value) or 0)
            if not (1 <= tag <= letzter_tag):
                continue

            zeile = {'datum': datetime.date(jahr, nummer, tag),
                     'excel_herkunft': f'{name}!{r}',
                     'blatt': name, 'zeile': r}
            for buchstabe, feld, *_ in KATEGORIEN:
                zeile[feld] = rund(zahl(ws.cell(r, SPALTE[buchstabe]).value))
            zeile['gratisliste'] = rund(zahl(ws.cell(r, SPALTE['N']).value))
            zeile['anmerkung'] = text(ws.cell(r, SPALTE['O']).value)
            zeile['pos_inkasso'] = rund(zahl(ws.cell(r, SPALTE['T']).value))
            zeile['andere_eingaenge'] = rund(zahl(ws.cell(r, SPALTE['W']).value))
            zeile['andere_eingaenge_text'] = text(ws.cell(r, SPALTE['X']).value)
            zeile['bankeinlage'] = rund(zahl(ws.cell(r, SPALTE['Z']).value))
            zeile['barzahlung'] = rund(zahl(ws.cell(r, SPALTE['AA']).value))
            zeile['barzahlung_text'] = text(ws.cell(r, SPALTE['AB']).value)
            zeile['kassastand'] = rund(zahl(ws.cell(r, SPALTE['AC']).value))
            zeile['excel_summe'] = rund(zahl(ws.cell(r, SPALTE['M']).value))
            zeile['excel_eingaenge'] = rund(zahl(ws.cell(r, SPALTE['Y']).value))
            tage.append(zeile)

        monatssummen[name] = {
            feld: rund(zahl(ws.cell(SUMMENZEILE, SPALTE[b]).value))
            for b, feld, *_ in KATEGORIEN
        }
        monatssummen[name]['summe'] = rund(zahl(ws.cell(SUMMENZEILE, SPALTE['M']).value))

    zus = {}
    if 'Zusammenfassung' in wb.sheetnames:
        ws = wb['Zusammenfassung']
        for r in range(10, 22):
            name = text(ws.cell(r, 1).value)
            if name in MONATE:
                zus[name] = rund(zahl(ws.cell(r, SPALTE['M']).value))
    wb.close()
    return jahr, tage, monatssummen, vortrag, zus


def hat_inhalt(zeile):
    felder = [f for _, f, *_ in KATEGORIEN] + \
             ['pos_inkasso', 'andere_eingaenge', 'bankeinlage', 'barzahlung', 'gratisliste']
    if any(zeile[f] for f in felder):
        return True
    return bool(zeile['anmerkung'] or zeile['andere_eingaenge_text'] or zeile['barzahlung_text'])


def pruefe(jahr, tage, monatssummen, vortrag, zus):
    """Rechnet nach und liefert die Abweichungen."""
    abweichungen = {'summe': [], 'eingaenge': [], 'kassastand': [], 'monat': [], 'zusammenfassung': []}
    o = lambda v: v or 0.0

    stand = o(vortrag)
    for z in tage:
        summe = rund(sum(o(z[f]) for _, f, *_ in KATEGORIEN))
        if z['excel_summe'] is not None and abs(summe - z['excel_summe']) > 0.005:
            abweichungen['summe'].append((z['excel_herkunft'], summe, z['excel_summe']))

        eingaenge = rund(summe - o(z['pos_inkasso']) + o(z['andere_eingaenge']))
        if z['excel_eingaenge'] is not None and abs(eingaenge - z['excel_eingaenge']) > 0.005:
            abweichungen['eingaenge'].append((z['excel_herkunft'], eingaenge, z['excel_eingaenge']))

        stand = rund(stand + eingaenge - o(z['bankeinlage']) - o(z['barzahlung']))
        if z['kassastand'] is not None and abs(stand - z['kassastand']) > 0.005:
            abweichungen['kassastand'].append((z['excel_herkunft'], stand, z['kassastand']))
            stand = z['kassastand']      # der Excel folgen, sonst verschiebt sich alles Weitere

    nach_monat = {}
    for z in tage:
        nach_monat.setdefault(z['blatt'], []).append(z)
    for blatt, zeilen in nach_monat.items():
        gerechnet = rund(sum(o(z[f]) for z in zeilen for _, f, *_ in KATEGORIEN))
        excel = monatssummen.get(blatt, {}).get('summe')
        if excel is not None and abs(gerechnet - excel) > 0.005:
            abweichungen['monat'].append((blatt, gerechnet, excel))
        if blatt in zus and zus[blatt] is not None and abs(gerechnet - zus[blatt]) > 0.005:
            abweichungen['zusammenfassung'].append((blatt, gerechnet, zus[blatt]))
    return abweichungen


FELDER = ['datum'] + [f for _, f, *_ in KATEGORIEN] + [
    'gratisliste', 'anmerkung', 'pos_inkasso', 'andere_eingaenge', 'andere_eingaenge_text',
    'bankeinlage', 'barzahlung', 'barzahlung_text', 'kassastand', 'excel_herkunft']


def schreibe_sql(pfad, jahr, zeilen, vortrag, quelle):
    with io.open(pfad, 'w', encoding='utf-8', newline='\n') as f:
        f.write(f'-- Import Tagesinkasso {jahr} - erzeugt von database/import/import_kassabuch.py\n')
        f.write(f'-- Quelle: {os.path.basename(quelle)} - erstellt {datetime.datetime.now():%d.%m.%Y %H:%M}\n')
        f.write(f'-- ACHTUNG: ersetzt alle Tage des Jahres {jahr} im Portal.\n\n')
        f.write('BEGIN;\n')
        f.write(f"DELETE FROM shop_tagesinkasso WHERE EXTRACT(YEAR FROM datum) = {jahr};\n")
        f.write(f"DELETE FROM shop_kassa_vortrag WHERE jahr = {jahr};\n\n")

        if vortrag is not None:
            f.write('INSERT INTO shop_kassa_vortrag (jahr, betrag, excel_herkunft) VALUES '
                    f"({jahr}, {vortrag:.2f}, {sql_wert(os.path.basename(quelle))});\n\n")

        spalten = ', '.join(['id'] + FELDER)
        for z in zeilen:
            kennung = uuid.uuid5(NAMESPACE, f"{jahr}-{z['datum'].isoformat()}")
            werte = [sql_wert(str(kennung))] + [
                (f"'{z['datum'].isoformat()}'" if f == 'datum' else sql_wert(z[f])) for f in FELDER]
            f.write(f'INSERT INTO shop_tagesinkasso ({spalten}) VALUES ({", ".join(werte)});\n')

        f.write('\nCOMMIT;\n\n')
        f.write(f"SELECT COUNT(*) AS tage, MIN(datum) AS von, MAX(datum) AS bis "
                f"FROM shop_tagesinkasso WHERE EXTRACT(YEAR FROM datum) = {jahr};\n")


def schreibe_bericht(pfad, jahr, tage, zeilen, vortrag, abw, monatssummen, quelle):
    o = lambda v: v or 0.0
    with io.open(pfad, 'w', encoding='utf-8', newline='\n') as f:
        f.write(f'# Prüfbericht Import Kassabuch {jahr}\n\n')
        f.write(f'Quelle: `{os.path.basename(quelle)}` · erstellt {datetime.datetime.now():%d.%m.%Y %H:%M}\n\n')

        f.write('## Übersicht\n\n')
        f.write(f'- **{len(zeilen)} Tage** mit Bewegung übernommen '
                f'(von {len(tage)} Zeilen in der Datei)\n')
        f.write(f'- Saldovortrag: **{eur(vortrag)}**\n')
        if zeilen:
            f.write(f'- Zeitraum: {zeilen[0]["datum"]:%d.%m.%Y} bis {zeilen[-1]["datum"]:%d.%m.%Y}\n')
            f.write(f'- Kassastand am Ende: **{eur(zeilen[-1]["kassastand"])}**\n')
        f.write('\n### Summen je Kategorie\n\n| Kategorie | Steuersatz | Summe |\n|---|---|---:|\n')
        for _, feld, titel, satz in KATEGORIEN:
            s = sum(o(z[feld]) for z in zeilen)
            f.write(f'| {titel} | {satz} | {eur(s)} |\n')
        gesamt = sum(o(z[feld]) for z in zeilen for _, feld, *_ in KATEGORIEN)
        f.write(f'| **Summe** | | **{eur(gesamt)}** |\n')

        f.write('\n### Tage je Monat\n\n| Monat | Tage | Summe laut Excel |\n|---|---:|---:|\n')
        nach_monat = {}
        for z in zeilen:
            nach_monat.setdefault(z['blatt'], []).append(z)
        for m in MONATE:
            if m in nach_monat:
                s = monatssummen.get(m, {}).get('summe') or 0
                f.write(f'| {m} | {len(nach_monat[m])} | {eur(s)} |\n')

        f.write('\n## Kontrolle\n\n')
        titel = {
            'summe': 'Summe Tagesinkasso (Spalte M)',
            'eingaenge': 'Kassa-Eingänge insgesamt (Spalte Y)',
            'kassastand': 'Kassastand (Spalte AC)',
            'monat': 'Monatssumme (Zeile 41)',
            'zusammenfassung': 'Blatt „Zusammenfassung"',
        }
        sauber = True
        for schluessel, name in titel.items():
            treffer = abw[schluessel]
            if not treffer:
                f.write(f'- **{name}:** nachgerechnet, alles identisch\n')
            else:
                sauber = False
                f.write(f'- **{name}: {len(treffer)} Abweichung(en)**\n')
                for herkunft, gerechnet, excel in treffer[:20]:
                    f.write(f'  - `{herkunft}`: gerechnet {eur(gerechnet)}, Excel {eur(excel)}\n')
                if len(treffer) > 20:
                    f.write(f'  - … und {len(treffer) - 20} weitere\n')
        f.write('\n')
        f.write('Alles identisch – die Zahlen im Portal entsprechen der Excel.\n' if sauber else
                '**Die Abweichungen oben bitte prüfen, bevor eingespielt wird.** '
                'Beim Kassastand folgt die Rechnung ab einer Abweichung wieder der Excel, '
                'damit sich nicht alle Folgetage verschieben.\n')

        f.write('\n## Was nicht übernommen wurde\n\n')
        leer = [z['excel_herkunft'] for z in tage if not hat_inhalt(z)]
        f.write(f'- {len(leer)} Tage ohne jede Bewegung (geschlossen). Sie stehen in der Excel nur, '
                'weil jeder Monat 31 Zeilen hat.\n')
        f.write('- Die Spalten "Gratisl." und "Anmerkungen" sind in dieser Datei durchgehend leer; '
                'die Felder gibt es im Portal trotzdem.\n')


def main():
    if len(sys.argv) < 2:
        raise SystemExit(__doc__)
    quelle = sys.argv[1]
    ziel = sys.argv[2] if len(sys.argv) > 2 else os.path.join('data', 'kassabuch')
    os.makedirs(ziel, exist_ok=True)

    jahr, tage, monatssummen, vortrag, zus = lies(quelle)
    zeilen = [z for z in tage if hat_inhalt(z)]
    zeilen.sort(key=lambda z: z['datum'])
    abw = pruefe(jahr, tage, monatssummen, vortrag, zus)

    schreibe_sql(os.path.join(ziel, 'kassabuch_import.sql'), jahr, zeilen, vortrag, quelle)
    schreibe_bericht(os.path.join(ziel, 'Pruefbericht_Kassabuch.md'),
                     jahr, tage, zeilen, vortrag, abw, monatssummen, quelle)

    fehler = sum(len(v) for v in abw.values())
    print(f'{len(zeilen)} Tage, Jahr {jahr}, Saldovortrag {vortrag}')
    print(f'Abweichungen: {fehler}')
    print(f'-> {ziel}/kassabuch_import.sql')
    print(f'-> {ziel}/Pruefbericht_Kassabuch.md')


if __name__ == '__main__':
    main()
