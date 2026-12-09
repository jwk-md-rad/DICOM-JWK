# CT abdomen viewer

Een eigen online DICOM-viewer voor radiologieonderwijs, met een openbare CT-abdomen als eerste casus.
Het is een statische website: alleen HTML, CSS en JavaScript, zonder server of database. Daardoor kan hij gratis online staan op Vercel of GitHub Pages.

## Wat de viewer kan

- Door de coupes scrollen: scrollwiel, pijltjes, schuifbalk, afspelen
- Venster en niveau: voorinstellingen (weke delen, lever, vaten, bot, long, toetsen 1–5) of rechts slepen
- Axiaal, coronaal en sagittaal (reconstructie uit de axiale coupes)
- Zoomen en verschuiven, ook met twee vingers op een telefoon
- **Lengte**: een rechte lijn op één coupe
- **ROI**: gemiddelde HU, SD en oppervlak
- **Pad**: een lengte over meerdere coupes heen, bijvoorbeeld een darmsegment. Klik een punt, scrol naar een andere coupe en klik het volgende punt. De viewer telt de afstanden tussen de punten in 3D bij elkaar op (in mm). Backspace haalt het laatste punt weg, Enter rondt het pad af. Punten op andere coupes zie je vaag, de lijn als stippellijn, ook in coronaal en sagittaal.
- Een casuskaart met vraag en antwoord dat je kunt openklappen
- Eigen DICOM-bestanden openen (knop of slepen). Die bestanden blijven in je browser.

Beperkingen: alleen ongecomprimeerde DICOM, en alleen grijswaardenbeelden. Een padlengte is een optelsom van rechte stukken, dus bij een kronkelige darm meet je beter te kort dan te lang. Zet daarom meer punten in bochten. Dunnere coupes (≤ 1–2 mm) zijn nauwkeuriger dan de 5 mm van deze casus.

## Bestanden

```
index.html                 pagina en opmaak
js/viewer.js               de viewer
js/dicomParser.min.js      DICOM-lezer (MIT)
cases/kits-00108/          de casus: case.json + 3 series met .dcm-bestanden
```

Een nieuwe casus voeg je toe door een map onder `cases/` te maken met een `case.json` (zie het voorbeeld) en per serie genummerde bestanden `0001.dcm`, `0002.dcm`, …, van craniaal naar caudaal.

## Online zetten met Vercel

1. Ga naar vercel.com en klik op **Continue with GitHub**.
2. Klik op **Add New… → Project** en kies de repository `DICOM-JWK`.
3. Framework Preset: **Other**. Laat Build Command en Output Directory leeg.
4. Klik op **Deploy**. Je krijgt een link zoals `dicom-jwk.vercel.app`.
5. Staat de code op een andere branch dan `main`? Zet die dan bij Settings → Git → Production Branch, of merge hem eerst naar `main`.

Let op: het gratis Hobby-plan van Vercel is alleen voor persoonlijk, niet-commercieel gebruik.

Alternatief: GitHub Pages (gratis voor een openbare repo). Ga naar Settings → Pages → Deploy from a branch, kies de branch en `/ (root)`.

## Bron van de beelden

C4KC-KiTS, patiënt KiTS-00108. Heller N. et al., The Cancer Imaging Archive (2019), https://doi.org/10.7937/TCIA.2019.IX49E8NX. Licentie CC BY 3.0, dus naamsvermelding is verplicht (dat staat al in de viewer).
De uitkomst en de pathologie komen uit de klinische gegevens van de KiTS19-challenge (case_00108).

Alleen voor onderwijs, niet voor diagnostiek.

## Een nieuwe versie uitbrengen

Browsers bewaren `viewer.js` een tijdje in hun cache. Verhoog daarom bij elke wijziging aan de viewer het versienummer op twee plekken: `js/viewer.js?v=…` in `index.html` en `VERSION` bovenaan `js/viewer.js`. Rechtsonder in de viewer zie je welke versie van het script echt draait.
