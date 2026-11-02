# Bücher-Listen im Portal

Neben „Kunsthandwerk und Objekte auf Kommission/im Besitz" gibt es seit
02.11.2026 dieselbe Sache für Bücher: zwei weitere Reiter unter
**Shop**, nachgebaut aus

- `2026_Bücher auf KOMMISSION.xlsx` (Blätter „2026" und „Archiv")
- `2026_Bücher im BESITZ.xlsx` (ein Blatt, Gruppen in Spalte A)

Bedienung wie bei den anderen beiden Listen: schlanke Liste, Klick auf
eine Zeile öffnet die Maske mit allen Feldern, Zahlenfelder rechnen wie
in der Excel (`=3+2`), Excel-Export nimmt, was der Filter zeigt.

---

## Rechenregeln

Die Rechenspalten stehen nicht in der Datenbank, sie werden je Zeile
nach der Regel der Excel gerechnet. Wo in der Excel statt einer Formel
eine Zahl von Hand steht, liegt sie in `*_fest` und gewinnt.

**Bücher auf Kommission** (Spalten A–S)

| Spalte | Rechnung |
|--------|----------|
| H Depot Stk. | `F − G` (geliefert − verkauft) |
| J Totale EP | `I × G` (Einkaufspreis × verkaufte Stück) |
| M Totale VP | `L × G` (Verkaufspreis × verkaufte Stück) |

**Bücher im Besitz** (Spalten A–R)

| Spalte | Rechnung |
|--------|----------|
| I Depot Stk. | `G − H − J`, in 15 Zeilen `G − H` (Feld `i_basis`) |
| O Totale EP | `M × G`, in 23 Zeilen `M × H` (Feld `o_basis`) |
| P Totale VP | `H × N`, in 2 Zeilen `H × Q` (Feld `p_basis`) |

Die Varianten stehen in der Maske unter „Rechenspalten – Regel dieser
Zeile" und sind dort umstellbar.

---

## Fotos

Die Bücher-Excels haben keine Spalte Fotodokumentation, die Listen
starten also ohne Fotos. Nachgetragen wird wie bei den anderen Listen:
in der Maske über „+ Foto" oder am Handy über
`https://portal.kunstmeranoarte.org/foto.html` – beide Bücher-Listen
sind dort mit drin.

---

## Technisch

| Teil | Wo |
|------|-----|
| Tabellen | `shop_buecher_kommission`, `shop_buecher_besitz` (Migration `20261102_buecher-listen.sql`) |
| API | `api/routes/shop-listen.js`, Pfade `/buecher-kommission` und `/buecher-besitz` |
| Spalten + Rechenregeln | `public/js/shop-listen.js` (`BUECHER_*_SPALTEN`, `berechneBuecher*`) |
| Oberfläche | `public/js/app.js`, Abschnitt „SHOP-LISTEN: BÜCHER" |
| Maske | wird aus den Spalten erzeugt, Hülle in `public/app.html` (`#buecher-form-modal`) |
| Import | `database/import/import_buecher_kommission.py`, `import_buecher_besitz.py` |
| Tests | `api/test/buecher-listen.test.js` |

Beide Listen teilen sich in `app.js` einen Satz Funktionen: sie
unterscheiden sich nur in Spalten, Rechenregeln und Filtern, nicht in
der Bedienung. Die Maske wird aus den Spaltendefinitionen gebaut, damit
die 37 Felder nicht zusätzlich im HTML gepflegt werden müssen.

Gelöschte Zeilen wandern wie bei den anderen Listen in den Papierkorb
(`api/routes/papierkorb.js`).

---

## Einspielen

```bash
# 1. Migration
cd api && npm run migrate

# 2. Ordner erzeugen (am eigenen Rechner)
cd database/import
python3 import_buecher_kommission.py "../../data/quelle-20261102/.2026_Bücher auf KOMMISSION.xlsx"
python3 import_buecher_besitz.py     "../../data/quelle-20261102/.2026_Bücher im BESITZ.xlsx"

# 3. Prüfberichte lesen
#    data/shop-import/buecher-kommission/Pruefbericht_Buecher_Kommission.md
#    data/shop-import/buecher-besitz/Pruefbericht_Buecher_Besitz.md

# 4. auf den Server und einspielen
scp -r "data\shop-import\buecher-kommission" kunstmeran@<server>:~/buecher-kommission
cd /var/www/kunstmeran/app
sudo bash scripts/server/shop-liste-import.sh ~/buecher-kommission
```

### Stand der erzeugten Ordner (02.11.2026)

| Liste | Einträge | Abweichungen Excel ↔ Portal |
|-------|---------:|---------------------------|
| Bücher auf Kommission (2026 / Archiv) | 108 / 49 | 0 |
| Bücher im Besitz | 235 Titel in 3 Gruppen | 0 |

### Was beim Durchsehen auffiel

- **Drei Formeln zeigen auf eine andere Zeile oder ein anderes Blatt**
  (Kommission `2026!61 M`, `2026!62 M`, `Archiv!26 M`). Die lassen sich
  nicht als Regel der eigenen Zeile abbilden; übernommen wurde der Wert,
  den die Excel anzeigt – im Portal steht er fest. Gehört einmal
  durchgesehen, ob das so gemeint ist.
- Dasselbe bei Besitz in `2026!21 P`, `2026!136 O`, `2026!222 O`.
- **Nicht importiert**, weil es keine Daten sind: die Markierungszeile
  „kontaktiert mit Abrechnung" (Kommission, Zeile 91) und der
  Legendenblock zur Abwertung am Ende der Besitz-Liste (Zeilen 255–261).
  Die Abwertungsregeln stehen damit nirgends mehr im Portal – falls sie
  dort gebraucht werden, gehören sie in eine eigene Notiz.
- **Rechenzellen, in denen die Excel selbst `#VALUE!` zeigt** (weil eine
  Eingabespalte Text enthält, z. B. Einkaufspreis „unbekannt"), bleiben
  im Portal leer statt 0 zu zeigen.
- Ein Bild im Blatt „Bücher im Besitz" (Anker T93) wurde nicht
  übernommen – die Liste hat keine Fotospalte.
