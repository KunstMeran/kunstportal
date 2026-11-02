#!/usr/bin/env python3
"""
Import "Kunsthandwerk und Objekte auf Kommission" (Excel) -> Portal (shop_kommission + shop_fotos)

Liest die Excel-Datei 1:1 ein:
  - Eingabespalten (A-F, H, M, P-T) mit genau den Werten der Excel
  - Rechenspalten (G, I, J, K, L, N): die Formel jeder Zeile wird als Regel übernommen
    (z.B. K = I x 1,35). Fest eingetippte Werte bleiben fest.
  - Fotos (Spalte O) werden je Zeile zugeordnet, verkleinert (max. 1600 px, JPEG) und als Dateien abgelegt
  - rote/grüne Schrift wird je Zelle übernommen
Danach wird jede Rechenzelle mit dem Wert aus der Excel verglichen (muss identisch sein).

Ausgabe (Ordner, Standard: data/shop-import/kommission):
  kommission_import.sql   -> auf dem Server mit psql einspielen (ersetzt alle Kommission-Daten)
  fotos/                  -> nach STORAGE_PATH/shop-fotos kopieren
  Pruefbericht_Kommission.md

Aufruf:
  python3 import_shop_kommission.py "<Pfad zur Excel>" [Ausgabeordner]
"""
import sys, os, re, io, json, uuid, shutil, subprocess, tempfile, datetime, warnings
from collections import defaultdict, Counter

warnings.filterwarnings('ignore')
import openpyxl
from PIL import Image

NAMESPACE = uuid.UUID('6f1c2a52-6b5e-4c77-9d39-0a3c1f6b8a11')
BLAETTER = [
    # (Blattname in Excel, key, Kopfzeile)
    ('2026 Bestand auf Kommission', 'bestand', 1),
    ('Rückgabe', 'rueckgabe', 1),
    ('Archiv Verkauf', 'archiv', 2),
]
ROT, GRUEN = 'FFFF0000', 'FF00B050'
MAX_PX, JPEG_QUALITAET = 1600, 82


# Ausgabe immer relativ zum Projekt, nicht zum aktuellen Ordner:
# die Anleitung ruft die Skripte aus database/import auf.
PROJEKT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


def text(v):
    if v is None:
        return None
    if isinstance(v, (datetime.datetime, datetime.date)):
        return v.strftime('%d.%m.%Y')
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    s = str(v).strip()
    return s if s else None


def ist_formel(v):
    return isinstance(v, str) and v.startswith('=')


def normalisiere(formel, zeile):
    """'=SUM(H12*1.4)' -> 'H*1.4' (Zeilennummer der eigenen Zeile entfernt, SUM-Hülle weg)"""
    f = formel[1:].replace('$', '').replace(' ', '')
    f = re.sub(r'([A-Z]{1,2})%d(?!\d)' % zeile, r'\1', f)
    while True:
        m = re.fullmatch(r'SUM\((.*)\)', f)
        if not m:
            break
        f = m.group(1)
    return f


def arithmetik(formel):
    """Reine Rechnung ohne Zellbezug ('=5+5') -> Wert, sonst None"""
    a = formel[1:].replace(' ', '')
    if re.fullmatch(r'[0-9+\-*/().,]+', a):
        try:
            return float(eval(a.replace(',', '.'), {'__builtins__': {}}, {}))
        except Exception:
            return None
    return None


def zahl(v):
    if v is None or v == '':
        return None
    if isinstance(v, bool):
        return None
    if isinstance(v, (int, float)):
        return float(v)
    try:
        return float(str(v).replace(',', '.'))
    except ValueError:
        return None


def sql(v):
    if v is None:
        return 'NULL'
    if isinstance(v, bool):
        return 'true' if v else 'false'
    if isinstance(v, (int, float)):
        return repr(round(float(v), 10))
    return "'" + str(v).replace("'", "''") + "'"


def berechne(z):
    """Gleiche Logik wie ShopListen.berechneKommission (public/js/shop-listen.js)"""
    o = lambda v: v or 0
    E, F, H, M = z['lief_stk'], z['verkauf_stk'], z['kuenstlerpreis'], z['vk_vereinbart']
    G = z['depot_fest'] if z['depot_fest'] is not None else o(E) - o(F)
    I = z['i_fest'] if z['i_fest'] is not None else (o(H) * z['i_faktor'] if z['i_faktor'] is not None else None)
    J = z['j_fest'] if z['j_fest'] is not None else ((o(I) if z['j_basis'] == 'I' else o(H)) * o(F) if z['j_basis'] else None)
    K = z['k_fest'] if z['k_fest'] is not None else ((o(I) if z['k_basis'] == 'I' else o(H)) * z['k_faktor'] if z['k_basis'] and z['k_faktor'] is not None else None)
    L = z['l_fest'] if z['l_fest'] is not None else (o(K) * z['l_faktor'] if z['l_faktor'] is not None else None)
    N = z['n_fest'] if z['n_fest'] is not None else ((o(L) if z['n_basis'] == 'L' else o(M)) * o(F) if z['n_basis'] else None)
    return {'G': G, 'I': I, 'J': J, 'K': K, 'L': L, 'N': N}


REGELN = {
    # Spalte: (Feld für festen Wert, Muster -> Regel)
    'G': 'depot_fest', 'I': 'i_fest', 'J': 'j_fest', 'K': 'k_fest', 'L': 'l_fest', 'N': 'n_fest',
}


def regel_uebernehmen(z, col, formel_norm):
    """Setzt die Regel aus der normalisierten Formel. True = erkannt."""
    n = formel_norm
    if col == 'G':
        return n == 'E-F'
    if col == 'I':
        m = re.fullmatch(r'H\*([\d.]+)', n) or re.fullmatch(r'([\d.]+)\*H', n)
        if m:
            z['i_faktor'] = float(m.group(1))
            return True
    if col == 'J':
        if n in ('H*F', 'F*H'):
            z['j_basis'] = 'H'
            return True
        if n in ('I*F', 'F*I'):
            z['j_basis'] = 'I'
            return True
    if col == 'K':
        m = re.fullmatch(r'([HI])\*([\d.]+)', n)
        if m:
            z['k_basis'], z['k_faktor'] = m.group(1), float(m.group(2))
            return True
        m = re.fullmatch(r'([\d.]+)\*([HI])', n)
        if m:
            z['k_basis'], z['k_faktor'] = m.group(2), float(m.group(1))
            return True
    if col == 'L':
        m = re.fullmatch(r'K\*([\d.]+)', n) or re.fullmatch(r'([\d.]+)\*K', n)
        if m:
            z['l_faktor'] = float(m.group(1))
            return True
    if col == 'N':
        if n in ('M*F', 'F*M'):
            z['n_basis'] = 'M'
            return True
        if n in ('L*F', 'F*L'):
            z['n_basis'] = 'L'
            return True
    return False


def lese_blatt(ws, wv, blattname, key, kopf, bericht):
    """Liest ein Blatt. Rückgabe: (Zeilen-Dict excel_zeile -> eintrag, Excel-Summen je Rechenspalte)"""
    gruppe = None
    eintraege = {}
    summen_excel = defaultdict(float)
    summenzeile = None
    for r in range(kopf + 1, ws.max_row + 1):
        zellen = {c: ws[f'{c}{r}'] for c in 'ABCDEFGHIJKLMNOPQRST'}
        werte = {c: zellen[c].value for c in zellen}
        if all(werte[c] in (None, '') for c in 'ABCDEFGHIJKLMNPQRST'):
            continue
        # Summenzeile (z.B. Archiv: =SUM(F3:F26)) überspringen
        if not werte['B'] and not werte['C'] and any(ist_formel(werte[c]) and ':' in str(werte[c]) for c in 'EFGJN'):
            teile = ', '.join(f'{c}: {werte[c]}' for c in 'FJN' if werte[c])
            bericht['Hinweise'].append(f'{blattname}, Zeile {r}: Summenzeile ({teile}) – im Portal als Summe unter der Tabelle')
            summenzeile = r
            continue
        if summenzeile:
            bericht['Hinweise'].append(f'{blattname}, Zeile {r}: steht in der Excel UNTER der Summenzeile {summenzeile} und war dort nicht mitgezählt – im Portal zählt sie mit')
            summenzeile = None

        herkunft = f'{blattname}!{r}'
        if text(werte['A']):
            gruppe = text(werte['A'])
        z = {
            'id': str(uuid.uuid5(NAMESPACE, f'kommission|{blattname}|{r}')),
            'blatt': key, 'position': r,
            'kuenstler': text(werte['A']), 'kuenstler_gruppe': gruppe,
            'objekt': text(werte['B']), 'beschreibung': text(werte['C']),
            'lieferdatum': text(werte['D']),
            'abrechnung': text(werte['P']), 'kontakt': text(werte['Q']),
            'datum_letzte_rechnung': text(werte['R']), 'datum_rueckgabe_verkauf': text(werte['S']),
            'info': text(werte['T']), 'excel_herkunft': herkunft,
            'depot_fest': None, 'i_faktor': None, 'i_fest': None, 'j_basis': None, 'j_fest': None,
            'k_basis': None, 'k_faktor': None, 'k_fest': None, 'l_faktor': None, 'l_fest': None,
            'n_basis': None, 'n_fest': None, 'text_zellen': {},
        }

        # Eingabespalten mit Zahlen – Rechnungen wie "=5+5" bleiben als Formel erhalten
        for col, feld in (('E', 'lief_stk'), ('F', 'verkauf_stk'), ('H', 'kuenstlerpreis'), ('M', 'vk_vereinbart')):
            v = werte[col]
            z[feld + '_formel'] = None
            if ist_formel(v):
                a = arithmetik(v)
                if a is not None:
                    z[feld], z[feld + '_formel'] = a, v
                else:
                    z[feld] = zahl(wv[f'{col}{r}'].value)
                    bericht['Formel mit Zellbezug (Wert übernommen)'].append(f'{herkunft} {col}: {v} → {z[feld]}')
            else:
                z[feld] = zahl(v)
                if v not in (None, '') and z[feld] is None:
                    z['text_zellen'][col] = text(v)
                    bericht['Text in Zahlenspalte (als Text übernommen)'].append(f'{herkunft} {col}: "{v}"')

        # Rechenspalten -> Regel oder fester Wert
        for col, feld in REGELN.items():
            v = werte[col]
            if v is None or v == '':
                continue
            if ist_formel(v):
                if not regel_uebernehmen(z, col, normalisiere(v, r)):
                    z[feld] = zahl(wv[f'{col}{r}'].value)
                    bericht['Ungewöhnliche Formel (Wert fest übernommen)'].append(f'{herkunft} {col}: {v} → {z[feld]}')
            else:
                z[feld] = zahl(v)
                if z[feld] is None:
                    z['text_zellen'][col] = text(v)
                    bericht['Text in Zahlenspalte (als Text übernommen)'].append(f'{herkunft} {col}: "{v}"')

        # Kontrolle: Portal-Rechnung == Excel-Wert
        ergebnis = berechne(z)
        for col in 'GIJKLN':
            excel_wert = wv[f'{col}{r}'].value
            portal = ergebnis[col]
            if col in z['text_zellen']:
                continue  # Text wird 1:1 angezeigt
            if werte[col] in (None, ''):
                if portal is not None and col != 'G':
                    bericht['Abweichung Excel ↔ Portal'].append(f'{herkunft} {col}: Excel leer, Portal {portal}')
                continue
            ew = zahl(excel_wert)
            if ew is None or portal is None or abs(ew - portal) > 0.005:
                bericht['Abweichung Excel ↔ Portal'].append(f'{herkunft} {col}: Excel {excel_wert}, Portal {portal}')
            if ew is not None:
                summen_excel[col] += ew

        # Fest eingetippte Werte melden (mit dem, was die übliche Formel ergäbe)
        H, F, E, M = (z['kuenstlerpreis'] or 0), (z['verkauf_stk'] or 0), (z['lief_stk'] or 0), (z['vk_vereinbart'] or 0)
        ueblich = {'G': E - F, 'J': H * F, 'K': H * 1.4, 'L': (ergebnis['K'] or 0) * 1.22, 'N': M * F}
        for col, feld in REGELN.items():
            if z[feld] is not None:
                u = ueblich.get(col)
                de = lambda x: f'{x:,.2f}'.replace(',', 'X').replace('.', ',').replace('X', '.')
                zusatz = f' (Standardformel ergäbe {de(u)})' if u is not None and abs(u - z[feld]) > 0.005 else ''
                bericht['Fest eingetippt statt Formel'].append(f'{herkunft} {col}: {de(z[feld])}{zusatz}')

        # Schriftfarben je Zelle
        mark = defaultdict(list)
        for col in 'ABCDEFGHIJKLMNOPQRST':
            c = zellen[col]
            if c.value in (None, ''):
                continue
            farbe = c.font.color.rgb if c.font is not None and c.font.color is not None and c.font.color.type == 'rgb' else None
            if farbe == ROT:
                mark['rot'].append(col)
            elif farbe == GRUEN:
                mark['gruen'].append(col)
        z['markierung'] = dict(mark)
        eintraege[r] = z
    return eintraege, summen_excel


def speichere_fotos(fotos, foto_dir, bericht):
    tmp = tempfile.mkdtemp()
    ergebnis = []
    pro_eintrag = Counter()
    for f in fotos:
        z, bild = f['z'], f['bild']
        fmt = (bild.format or '').lower()
        try:
            daten = bild._data()
            if fmt in ('emf', 'wmf'):
                quelle = os.path.join(tmp, f'b{f["nr"]}.{fmt}')
                with open(quelle, 'wb') as fh:
                    fh.write(daten)
                subprocess.run(['soffice', '--headless', '--convert-to', 'png', '--outdir', tmp, quelle],
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=180)
                img = Image.open(os.path.join(tmp, f'b{f["nr"]}.png'))
                bericht['Hinweise'].append(f'{z["excel_herkunft"]}: Bild im Format {fmt.upper()} in PNG umgewandelt')
            else:
                img = Image.open(io.BytesIO(daten))
            img.load()
            if img.mode in ('RGBA', 'LA', 'P'):
                img = img.convert('RGBA')
                weiss = Image.new('RGB', img.size, 'white')
                weiss.paste(img, mask=img.split()[-1])
                img = weiss
            else:
                img = img.convert('RGB')
            img.thumbnail((MAX_PX, MAX_PX))
            sort = pro_eintrag[z['id']]
            pro_eintrag[z['id']] += 1
            name = f'kom_{z["id"][:8]}_{sort + 1}.jpg'
            img.save(os.path.join(foto_dir, name), 'JPEG', quality=JPEG_QUALITAET, optimize=True)
            ergebnis.append({'id': str(uuid.uuid5(NAMESPACE, f'foto|{z["id"]}|{sort}')), 'eintrag_id': z['id'],
                             'pfad': f'shop-fotos/{name}', 'dateiname': name, 'sortierung': sort})
        except Exception as e:
            bericht['Hinweise'].append(f'{z["excel_herkunft"]}: Bild ({fmt}) konnte nicht übernommen werden – {e}')
    shutil.rmtree(tmp, ignore_errors=True)
    return ergebnis


SPALTEN = ['id', 'blatt', 'position', 'kuenstler', 'kuenstler_gruppe', 'objekt', 'beschreibung', 'lieferdatum',
           'lief_stk', 'lief_stk_formel', 'verkauf_stk', 'verkauf_stk_formel', 'depot_fest',
           'kuenstlerpreis', 'kuenstlerpreis_formel', 'i_faktor', 'i_fest', 'j_basis', 'j_fest',
           'k_basis', 'k_faktor', 'k_fest', 'l_faktor', 'l_fest', 'vk_vereinbart', 'vk_vereinbart_formel',
           'n_basis', 'n_fest', 'abrechnung', 'kontakt', 'datum_letzte_rechnung', 'datum_rueckgabe_verkauf',
           'info', 'markierung', 'text_zellen', 'excel_herkunft']



# ---------------------------------------------------------------------------
# Fotos, die im Portal dazugekommen sind, ueberleben das Neu-Einspielen
# ---------------------------------------------------------------------------
# Die SQL ersetzt die ganze Liste. Fotos aus der Excel kommen dabei neu
# mit - Fotos, die jemand im Portal oder am Handy nachgetragen hat,
# waeren sonst weg. Die werden deshalb vorher gemerkt und danach wieder
# an ihre Zeile gehaengt.
#
# Woran man sie erkennt: der Import benennt seine Dateien
# "kom_<id8>_<laufende Nummer>.jpg", die API haengt beim Hochladen
# stattdessen einen Zeitstempel an (13 Stellen). Alles mit einer langen
# Zahl am Ende stammt also aus dem Portal.
PORTAL_FOTO = r"_[0-9]{12,}\.[A-Za-z]+$"


def sql_fotos_merken(liste, tabelle, schluessel, herkunft):
    """SQL-Block: Portal-Fotos samt Erkennungsmerkmalen ihrer Zeile sichern."""
    felder = ',\n           '.join(
        f"lower(btrim(coalesce(e.{sp}::text, ''))) AS s{i}" for i, sp in enumerate(schluessel))
    return (
        f"-- Fotos, die im Portal dazugekommen sind, mit ihrer Zeile merken\n"
        f"CREATE TEMP TABLE portal_fotos AS\n"
        f"SELECT f.id, f.pfad, f.dateiname, f.sortierung, f.created_at, f.created_by,\n"
        f"       {felder},\n"
        f"       coalesce(nullif(e.{herkunft}, ''), 'ohne Namen') AS herkunft\n"
        f"  FROM shop_fotos f\n"
        f"  JOIN {tabelle} e ON e.id = f.eintrag_id\n"
        f" WHERE f.liste = '{liste}' AND f.dateiname ~ '{PORTAL_FOTO}';\n\n")


def sql_fotos_zurueck(liste, tabelle, schluessel):
    """SQL-Block: gemerkte Fotos wieder anhaengen, Rest ins Auffangbecken."""
    bedingung = '\n           AND '.join(
        f"lower(btrim(coalesce(e.{sp}::text, ''))) = p.s{i}" for i, sp in enumerate(schluessel))
    return (
        f"-- Portal-Fotos wieder anhaengen: dieselbe Zeile wird ueber ihre\n"
        f"-- Bezeichnung wiedergefunden, weil die Zeilennummer der Excel sich\n"
        f"-- zwischen zwei Staenden verschiebt.\n"
        f"INSERT INTO shop_fotos (id, liste, eintrag_id, pfad, dateiname, sortierung, created_at, created_by)\n"
        f"SELECT p.id, '{liste}', z.id, p.pfad, p.dateiname, 1000 + p.sortierung, p.created_at, p.created_by\n"
        f"  FROM portal_fotos p\n"
        f"  JOIN LATERAL (SELECT e.id FROM {tabelle} e\n"
        f"                 WHERE {bedingung}\n"
        f"                 ORDER BY e.position LIMIT 1) z ON true;\n\n"
        f"-- Was sich nicht zuordnen liess, geht nicht verloren: die Datei\n"
        f"-- bleibt im Storage, der Eintrag wandert ins Auffangbecken.\n"
        f"INSERT INTO shop_fotos_verwaist (id, liste, pfad, dateiname, herkunft, created_at, created_by)\n"
        f"SELECT p.id, '{liste}', p.pfad, p.dateiname, p.herkunft, p.created_at, p.created_by\n"
        f"  FROM portal_fotos p\n"
        f" WHERE NOT EXISTS (SELECT 1 FROM shop_fotos f WHERE f.id = p.id);\n\n")

def schreibe_sql(pfad, excel, zeilen, foto_zeilen):
    with open(pfad, 'w', encoding='utf-8') as fh:
        fh.write('-- Import "Kunsthandwerk und Objekte auf Kommission" – erzeugt von database/import/import_shop_kommission.py\n')
        fh.write(f'-- Quelle: {os.path.basename(excel)} · erstellt {datetime.datetime.now():%d.%m.%Y %H:%M}\n')
        fh.write('-- ACHTUNG: ersetzt alle bisherigen Kommission-Einträge im Portal.\n-- Fotos aus der Excel kommen neu mit; Fotos, die im Portal nachgetragen\n-- wurden, werden gemerkt und wieder an ihre Zeile gehängt.\n\n')
        fh.write('BEGIN;\n')
        fh.write(sql_fotos_merken('kommission', 'shop_kommission', ['kuenstler_gruppe', 'objekt', 'beschreibung'], 'objekt'))
        fh.write("DELETE FROM shop_fotos WHERE liste = 'kommission';\n")
        fh.write('DELETE FROM shop_kommission;\n\n')
        for z in zeilen:
            werte = [sql(json.dumps(z[s], ensure_ascii=False)) + '::jsonb' if s in ('markierung', 'text_zellen') else sql(z.get(s))
                     for s in SPALTEN]
            fh.write(f'INSERT INTO shop_kommission ({", ".join(SPALTEN)}) VALUES ({", ".join(werte)});\n')
        fh.write('\n')
        for f in foto_zeilen:
            fh.write('INSERT INTO shop_fotos (id, liste, eintrag_id, pfad, dateiname, sortierung) VALUES '
                     f"({sql(f['id'])}, 'kommission', {sql(f['eintrag_id'])}, {sql(f['pfad'])}, {sql(f['dateiname'])}, {f['sortierung']});\n")
        fh.write('\n')
        fh.write(sql_fotos_zurueck('kommission', 'shop_kommission', ['kuenstler_gruppe', 'objekt', 'beschreibung']))
        fh.write('\nCOMMIT;\n\n')
        fh.write('SELECT blatt, COUNT(*) AS eintraege FROM shop_kommission GROUP BY blatt ORDER BY blatt;\n')
        fh.write("SELECT COUNT(*) AS verwaiste_fotos FROM shop_fotos_verwaist WHERE liste = 'kommission';\n")
        fh.write("SELECT COUNT(*) AS fotos FROM shop_fotos WHERE liste = 'kommission';\n")


def schreibe_bericht(pfad, excel, statistik, bericht):
    fmt = lambda v: f'{v:,.2f}'.replace(',', 'X').replace('.', ',').replace('X', '.')
    with open(pfad, 'w', encoding='utf-8') as fh:
        fh.write('# Prüfbericht Import „Kunsthandwerk und Objekte auf Kommission“\n\n')
        fh.write(f'Quelle: `{os.path.basename(excel)}` · erstellt {datetime.datetime.now():%d.%m.%Y %H:%M}\n\n')
        fh.write('## Übersicht\n\n| Blatt | Einträge | Fotos | Summe Depot Stk. (G) | Summe Totale Künstler (J) | Summe VK TOTALE (N) |\n')
        fh.write('|---|---:|---:|---:|---:|---:|\n')
        for s in statistik.values():
            se = s['summen_excel']
            fh.write(f"| {s['name']} | {s['zeilen']} | {s['fotos']} | {fmt(se.get('G', 0))} | {fmt(se.get('J', 0))} | {fmt(se.get('N', 0))} |\n")
        abw = bericht.get('Abweichung Excel ↔ Portal', [])
        fh.write('\n**Kontrolle:** Jede Rechenzelle (G, I, J, K, L, N) wurde mit dem Wert der Excel verglichen – '
                 + ('alle identisch.' if not abw else f'{len(abw)} Abweichungen, siehe unten.') + '\n\n')
        erklaerung = {
            'Fest eingetippt statt Formel': 'Diese Werte sind in der Excel von Hand eingetragen statt gerechnet. '
                                            'Sie bleiben im Portal genau so (dort markiert). Bitte prüfen, ob sie stimmen.',
            'Ungewöhnliche Formel (Wert fest übernommen)': 'Die Formel passt nicht ins übliche Schema – der Wert wurde fest übernommen.',
            'Formel mit Zellbezug (Wert übernommen)': 'Ein Eingabefeld enthält eine Formel mit Bezug auf andere Zellen – der berechnete Wert wurde übernommen.',
        }
        for titel in ['Abweichung Excel ↔ Portal', 'Fest eingetippt statt Formel', 'Ungewöhnliche Formel (Wert fest übernommen)',
                      'Formel mit Zellbezug (Wert übernommen)', 'Text in Zahlenspalte (als Text übernommen)', 'Hinweise']:
            eintraege = bericht.get(titel, [])
            if not eintraege:
                continue
            fh.write(f'## {titel} ({len(eintraege)})\n\n')
            if titel in erklaerung:
                fh.write(erklaerung[titel] + '\n\n')
            for e in eintraege:
                fh.write(f'- {e}\n')
            fh.write('\n')


def main():
    if len(sys.argv) < 2:
        print(__doc__)
        sys.exit(1)
    excel = sys.argv[1]
    aus = sys.argv[2] if len(sys.argv) > 2 else os.path.join(PROJEKT, 'data', 'shop-import', 'kommission')
    foto_dir = os.path.join(aus, 'fotos')
    os.makedirs(foto_dir, exist_ok=True)
    for f in os.listdir(foto_dir):
        try:
            os.remove(os.path.join(foto_dir, f))
        except OSError:
            pass

    print('Lese Formeln …', flush=True)
    wb_f = openpyxl.load_workbook(excel)
    print('Lese Werte …', flush=True)
    wb_v = openpyxl.load_workbook(excel, data_only=True)

    zeilen, fotos, statistik = [], [], {}
    bericht = defaultdict(list)
    for blattname, key, kopf in BLAETTER:
        if blattname not in wb_f.sheetnames:
            bericht['Hinweise'].append(f'Blatt "{blattname}" fehlt in der Excel')
            continue
        ws = wb_f[blattname]
        eintraege, summen = lese_blatt(ws, wb_v[blattname], blattname, key, kopf, bericht)
        zeilen.extend(eintraege.values())
        # Fotos: obere linke Ecke des Bildes bestimmt die Zeile
        nummern = sorted(eintraege)
        anzahl = 0
        for nr, bild in enumerate(ws._images):
            try:
                zeile, spalte = bild.anchor._from.row + 1, bild.anchor._from.col + 1
            except AttributeError:
                bericht['Hinweise'].append(f'{blattname}: Bild {nr + 1} ohne Position – nicht übernommen')
                continue
            ziel = zeile if zeile in eintraege else max([n for n in nummern if n <= zeile], default=None)
            if ziel is None:
                bericht['Hinweise'].append(f'{blattname}: Bild in Zeile {zeile} gehört zu keinem Eintrag – nicht übernommen')
                continue
            if ziel != zeile:
                bericht['Hinweise'].append(f'{blattname}: Bild in Zeile {zeile} (ohne Eintrag) → Zeile {ziel} zugeordnet')
            spalte_b = openpyxl.utils.get_column_letter(spalte)
            if spalte_b != 'O':
                bericht['Hinweise'].append(f'{blattname}: Bild in Spalte {spalte_b}, Zeile {zeile} → als Foto übernommen')
            fotos.append({'z': eintraege[ziel], 'bild': bild, 'nr': f'{key}{nr}'})
            anzahl += 1
        statistik[key] = {'name': blattname, 'zeilen': len(eintraege), 'fotos': anzahl, 'summen_excel': dict(summen)}

    print(f'Speichere {len(fotos)} Fotos …', flush=True)
    foto_zeilen = speichere_fotos(fotos, foto_dir, bericht)

    pfad_sql = os.path.join(aus, 'kommission_import.sql')
    pfad_b = os.path.join(aus, 'Pruefbericht_Kommission.md')
    schreibe_sql(pfad_sql, excel, zeilen, foto_zeilen)
    schreibe_bericht(pfad_b, excel, statistik, bericht)
    print(json.dumps({'zeilen': len(zeilen), 'fotos': len(foto_zeilen), 'statistik': statistik,
                      'bericht': {k: len(v) for k, v in bericht.items()}}, ensure_ascii=False, indent=1))
    print('SQL:', pfad_sql)
    print('Prüfbericht:', pfad_b)


if __name__ == '__main__':
    main()
