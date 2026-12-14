# Návrh: vlastní „Photoshop“ v TypeScriptu

Zadání viz [prace.md](./prace.md). Implementace je ve složce [app/](./app) (návod ke spuštění v [app/README.md](./app/README.md)).

Inspirace:
- **Photopea** – rozložení UI (menu, lišta voleb nástroje, nástroje vlevo, panely vrstev a historie vpravo), klávesové zkratky.
- **photocraft** (Rust) – oddělené jádro dokumentu od UI, příkazová historie, verzovaný formát projektu.

## Technologie

| Oblast | Volba | Proč |
|---|---|---|
| Jazyk / build | TypeScript (strict) + Vite | rychlý vývoj, HMR, malý produkční balík (~50 kB) |
| Vykreslování | Canvas 2D (každá vrstva má vlastní canvas) | v prohlížeči je akcelerovaný GPU, jednoduchý; blend módy jsou nativně přes `globalCompositeOperation` |
| UI | bez frameworku (malý helper `h()`) | žádná režie, plná kontrola nad překreslováním; dá se později vyměnit za Preact/Solid |
| Projektový soubor | `fflate` (ZIP) | `.ptsp` = `project.json` + PNG pro každou vrstvu |
| Testy | Vitest | testy jádra (historie, příkazy) běží bez prohlížeče |

Později podle potřeby: WebGL/WebGPU renderer (velmi velké obrázky), `OffscreenCanvas`. Filtry a úpravy obrazu se od verze 0.19 počítají ve Web Workeru (core/compute.ts), magická hůlka a magnetické laso zatím v hlavním vlákně.

## Architektura

```
src/
  core/               jádro – nezávislé na UI
    ImageDocument.ts  dokument: rozměry, vrstvy (index 0 = spodní), aktivní vrstva, události změn
    Layer.ts          rastrová vrstva: canvas + vlastnosti (název, viditelnost, krytí, prolnutí, posun x/y)
    History.ts        historie příkazů (undo/redo, skok na libovolný krok)
    commands/         vratné příkazy (přidat/smazat/přesunout vrstvu, vlastnosti, pixely)
    Editor.ts         stav aplikace: dokument, historie, viewport, nástroje, akce, nastavení
    Viewport.ts       zoom / posun, převod souřadnic obrazovka ↔ dokument
    actions.ts        registr akcí (menu + klávesové zkratky)
  render/             skládání vrstev a vykreslení do viewportu
  tools/              nástroje (rozhraní Tool + implementace, PlaceholderTools = připravené nástroje)
  ui/                 panely, menu, lišty, pravítka, dok, dialogy, plátno
  app/                definice akcí (actions.ts) a struktury menu podle Photopea (menus.ts)
  io/                 projekt (.ptsp), export PNG/JPEG, práce se soubory
```

### Klíčové principy

1. **Každá změna dokumentu je příkaz (`Command`)** s metodami `do()` a `undo()`. `History` drží celý lineární seznam a ukazatel pozice → undo, redo a klik na libovolný krok v panelu Historie. Nová akce po undo zahodí „budoucnost“ (jako Photoshop).
   - Pixelové změny (`PaintCommand`) ukládají jen **dotčený obdélník** před/po, ne celou vrstvu → nízká paměť.
   - Interaktivní změny (tah štětcem, tažení vrstvy, posuvník krytí) se aplikují naživo a do historie se zapíše jen výsledek (`history.push`).
2. **Dokument vysílá události** (`structure`, `active`, `props`, `pixels`); UI a renderer na ně reagují. Překreslení je sloučené do jednoho snímku (`requestAnimationFrame`).
3. **Renderer** cachuje složený obraz; při posunu/zoomu jen překreslí hotový obrázek, vrstvy znovu skládá jen při změně dokumentu.
4. **Modularita**:
   - nový nástroj = třída implementující `Tool` (`pointerDown/Move/Up`, `drawOverlay`, `createOptions`) + `editor.tools.register(...)`;
   - nová funkce v menu = `editor.actions.register({ id, label, shortcuts, run, isEnabled })` + id v `app/menus.ts`;
   - připravenou položku menu (`todo(...)` v `app/menus.ts`) nebo nástroj (`PlaceholderTool`) stačí nahradit skutečnou akcí / nástrojem se stejným umístěním;
   - nová vratná operace = nová třída `Command`.

## Rozhraní podle Photopea

Rozložení a položky menu jsou převzaté z Photopea (prošlé menu, podnabídky, skupiny nástrojů a lišty voleb):
menu Soubor / Úpravy / Obraz / Vrstva / Výběr / Filtr / Zobrazení / Okno / Další, lišta voleb nástroje,
levá lišta se skupinami nástrojů, záložky dokumentů, pravítka, stavový řádek (zoom, rozměr) a pravý dok
(sloupec ikon Info / Vlastnosti / Štětec / Znak / Odstavec / CSS / Galerie, panely Historie | Vzorník a Vrstvy | Kanály | Cesty).
Nehotové funkce jsou v UI připravené (zašedlé položky, štítek „Připravujeme“). Filtry nejsou v plánu – menu Filtr je jen kvůli rozložení.

## Verze 0.1 (hotovo)

- Vrstvy: přidat, duplikovat, smazat, přejmenovat (dvojklik), skrýt/zobrazit, krytí, režim prolnutí, pořadí (tažením myší nebo menu Vrstva → Uspořádat), náhledy, kontextové menu.
- Historie: krok zpět/vpřed (`Ctrl+Z`, `Ctrl+Shift+Z` / `Ctrl+Y`), panel Historie s přeskakováním na libovolný krok.
- Nástroje: Přesun (V), Štětec (B), Guma (E), Ruka (H, mezerník, prostřední tlačítko), Lupa (Z, Alt = oddálit); velikost štětce `[` `]`; barva popředí/pozadí, vzorník.
- Zoom kolečkem k místu kurzoru, přizpůsobit oknu (`Ctrl+0`), pixel na pixel (`Ctrl+1`), pravítka (`Ctrl+R`), celá obrazovka.
- Nový dokument, otevření obrázku, vložení obrázku jako vrstvy (menu, přetažení souboru, `Ctrl+V` ze schránky).
- Uložení/otevření projektu `.ptsp` (`Ctrl+S`, `Ctrl+O`), export PNG (`Ctrl+Alt+S`) a JPEG.

## Verze 0.2 – Výběr oblasti (hotovo)

- **Model:** `SelectionMask` (`core/selection/`) – neměnná maska 0..255 o velikosti dokumentu; operace vrací novou masku,
  takže historie (`SetSelectionCommand`) drží jen reference. Obrys („pochodující mravenci“) se počítá z hran pixelů a cachuje.
- **Režimy:** nový / přidat (Shift) / odečíst (Alt) / průnik (Shift+Alt) nebo přepínačem v liště; prolnutí, vyhlazování.
- **Nástroje:**
  - Obdélníkový a eliptický výběr (M) – Shift = čtverec/kruh, Alt = od středu, styl normální / pevný poměr / pevná velikost.
  - Laso a mnohoúhelníkové laso (L) – uzavření klikem na počátek, dvojklikem nebo Enterem, Backspace smaže bod, Esc zruší, Shift = násobky 45°.
  - Magnetické laso (L) – livewire: mapa hran (Sobel) + Dijkstra v okně kolem kurzoru, přichycení k nejsilnější hraně v okolí („Šířka“),
    práh hran („Kontrast“), automatické kotvy („Frekvence“).
  - Kouzelná hůlka (W) – scanline flood fill, tolerance, souvislé, ze všech vrstev.
- **Menu Výběr:** vše, odznačit, znovu vybrat, inverze, Upravit → ohraničení / vyhladit / rozšířit / zúžit / prolnout, vybrat pixely vrstvy (také Ctrl+klik na náhled).
- **Úpravy ve výběru:** štětec a guma kreslí jen uvnitř výběru; vymazat (Delete), vyplnit barvou popředí/pozadí (Alt/Ctrl+Backspace),
  kopírovat / kopírovat sloučené / vyjmout / vložit na původní místo, vrstva kopírováním / vyjmutím (Ctrl+J / Shift+Ctrl+J), oříznout plátno na výběr.
- Výpočty zatím běží v hlavním vlákně (pro běžné velikosti obrázků stačí); přesun do Web Workeru je připravený tím, že jádro výběru je čistý kód bez DOM.

## Verze 0.2.x – 0.4 (hotovo)

- **0.2.x:** přesun vybraných pixelů nástrojem Přesun (plovoucí výběr, Alt = duplikát, šipky), posun obrysu výběru,
  transformace výběru, Zvětšit / Podobné, Upřesnit okraj, Rychlý výběr.
- **0.3 – masky vrstev:** `Layer.mask` (hodnota v alfa kanálu), přidat / skrýt / z výběru / z průhlednosti, upravovat masku
  (`Ctrl+\`), použít / smazat / vypnout masku, výběr z masky; ukládá se do `.ptsp`.
- **0.4 – velikost a transformace:** Velikost obrazu a plátna (s kotvou), nástroj Oříznutí, Ořezat, Odkrýt vše,
  otočení / převrácení plátna i vrstvy, volná transformace (`Ctrl+Alt+T`). Vše jako příkazy se snapshotem (`DocStateCommand`).

## Verze 0.5 – Kreslicí nástroje a slučování (hotovo)

- **Kapátko (I)** – bod nebo průměr 3×3 … 31×31, zdroj aktuální vrstva / aktuální a nižší / všechny vrstvy, vzorkovací kroužek
  (nahoře nová, dole původní barva); Alt = barva pozadí. Ve štětci, plechovce a přechodu funguje Alt+klik jako kapátko
  (sdílí volby nástroje Kapátko – `ColorPicker` v `tools/EyedropperTool.ts`).
- **Plechovka (G)** – oblast podobné barvy (stejný flood fill jako kouzelná hůlka), barva popředí / pozadí, režim prolnutí,
  krytí, tolerance, vyhlazování (poloprůhledný lem `softenEdge`), souvislé, ze všech vrstev; omezená výběrem, v masce kreslí jasem.
- **Přechod (G)** – lineární, kruhový, úhlový, zrcadlený, kosočtverečný; předvolby popředí → pozadí / → průhledná / černá → bílá,
  obrátit, rozptýlení (dither), režim prolnutí, krytí, Shift = po 45°. Počítá se po pixelech (`core/paint/gradient.ts`), protože
  Canvas 2D neumí kosočtverečný přechod ani rozptýlení.
- **Štětec** – funkční režim prolnutí.
- **Slučování** – Sloučit dolů (`Ctrl+E`), Sloučit viditelné (`Ctrl+Shift+E`), Zploštit obraz (`core/merge.ts`).
  Zápis do historie přes `LayerListCommand` (výměna seznamu vrstev, drží jen reference → levné undo).
- Skládání vrstev je rozdělené na `drawLayer` / `compositeLayers` (podmnožina vrstev s posunem) – používá ho slučování
  i vzorkování „aktuální a nižší“.

## Verze 0.5.1 – Více dokumentů a ovládání touchpadem (hotovo)

- **Záložky dokumentů:** `Editor.sessions` (`DocSession` = dokument + vlastní `History`, název, uložený pohled, poslední výběr,
  stav uložení). `editor.doc` / `editor.history` jsou gettery na aktivní záložku, takže zbytek aplikace se nemění.
  Přepnutí záložky dokončí rozpracovanou operaci nástroje (`deactivate`), uloží a obnoví zoom/posun a vyšle událost `document`.
  Neuložené změny = poslední krok historie se liší od kroku při uložení; zavření se zeptá, stejně tak zavření stránky.
- **Touchpad / kolečko:** dva prsty posouvají pohled všemi směry, sevření (Chrome/Firefox: kolečko s `ctrlKey`,
  Safari: `gesturechange`) a Ctrl/Cmd/Alt + kolečko přibližují k místu kurzoru. Stránka se gesty nepřibližuje ani nepřescrolluje
  (`overscroll-behavior: none`), takže švihnutí do strany nespustí navigaci zpět.
- **Levý panel:** neposouvá se; při nízkém okně se nástroje rozloží do 2–3 sloupců (dříve se skrytě posouval a „odskakoval“).

## Verze 0.6 – Text a skupiny vrstev (hotovo)

- **Textové vrstvy** (`core/text.ts`, `tools/TextTool.ts`): `TextData` (obsah, písmo, řez, velikost, barva, zarovnání, řádkování)
  je svázaná s **konkrétním plátnem** vrstvy (WeakMap). Operace, které plátno nahradí (transformace, oříznutí, sloučení),
  tak vrstvu automaticky zrastrují a undo vrátí původní plátno i s textem – zbytek aplikace se kvůli textu nemusel měnit.
  Úpravy pixelů na místě (štětec, výplň, mazání) volají `Editor.rasterizeLayer` (vlastní krok historie). Velikost obrazu
  text nerastruje – zvětší písmo a vykreslí znovu. Editor: průhledné `<textarea>` přesně nad vykresleným textem
  (stejné CSS písmo, řádkování a okraje), text se překresluje naživo, do historie jde jen výsledek (nová vrstva = `AddLayerCommand`,
  úprava = `LayerStateCommand`). Zarovnaný okraj a první řádek zůstávají při změnách na místě (`anchoredPosition`).
- **Skupiny vrstev** (`core/groups.ts`): seznam vrstev zůstává plochý (odspodu nahoru), skupina je záhlaví (`Layer.isGroup`,
  plátno 1 × 1) nad souvislým blokem potomků s `parentId`. Strukturální operace (seskupit, zrušit, přesun nad / pod / do skupiny,
  posun mezi sourozenci, smazání, duplikát, sloučení skupiny) se počítají nad stromem čistými funkcemi a zapisují jedním
  `LayerListCommand` (pořadí + rodiče). Skládání: skupina se 100 % a Normální je průchozí, jinak se složí do pomocného plátna
  a vykreslí se svým krytím a režimem. Nová vrstva vložená mezi vrstvy skupiny do ní automaticky patří (`parentForInsertion`).
- Formát projektu verze 3: textová data a skupiny (starší verze otevřou text jako obrázek).

## Verze 0.7 – Více vrstev, zámky, automatické ukládání (hotovo)

- **Výběr více vrstev:** `ImageDocument` drží vedle aktivní vrstvy množinu dalších vybraných (mimo historii;
  `LayerListCommand` ji při undo vrací). Operace pracují s „kořeny výběru“ (`selectionRoots` – vrstvy, jejichž skupina není také
  vybraná). Seskupit / sloučit / smazat více vrstev = `collapseNodes` (odebere uzly a na místo nejvyššího vloží skupinu,
  sloučenou vrstvu nebo nic). Přesun posouvá všechny vybrané kromě zamčených.
- **Zámky vrstev:** `lockTransparency`, `lockPixels`, `lockPosition` jsou vlastnosti vrstvy (undo, ukládání); zámek skupiny platí
  pro obsah (`Editor.isLocked`). Zamčené pixely blokují `paintTarget` / `paintLayer`, transformaci a úpravu textu;
  zamčená průhlednost po každé úpravě vrátí původní alfu (`core/paint/alpha.ts`) – štětec po každém úseku, výplně a přechod v `paintLayer`.
- **Automatické ukládání** (`io/autosave.ts`): neuložené záložky se po 2,5 s nečinnosti a při skrytí stránky ukládají jako `.ptsp`
  do IndexedDB; po startu se nabídne obnova (obnovený dokument je „neuložený“, dokud se neuloží do souboru).
- **Export WEBP** (s průhledností); prohlížeč bez kodéru WEBP ohlásí, že ho neumí.

## Verze 0.8 – Ořezové masky, zarovnání, další nástroje (hotovo)

- **Ořezové masky:** vlastnost vrstvy `clipped`. Při skládání se základ (nejbližší neořezaný sourozenec pod ní, ne skupina)
  a ořezané vrstvy nad ním složí do pomocného plátna – normální režim přes `source-atop` (přesně), jiné režimy přes
  oříznutí alfou základu – a výsledek se vykreslí s krytím a režimem základu (`drawClipGroup` v `render/composite.ts`).
  Sloučit dolů do základu ořezanou vrstvu do něj ořízne.
- **Zarovnání / rozmístění** (`core/align.ts`, čisté funkce): obdélníky obsahu vrstev (neprůhledné pixely), reference = výběr,
  sjednocení vybraných vrstev nebo plátno. Krytí, režim a viditelnost se mění u všech vybraných vrstev.
- **Tužka** (BrushTool v režimu `pencil`: body na středech pixelů, alfa tahu prahovaná na 0 / 255), **Kouzelná guma**
  (sdílí hledání oblasti s plechovkou – `floodRegion`), **Úpravy → Obrys…** (`core/paint/stroke.ts`: pás kolem výběru
  z přesné euklidovské vzdálenostní transformace – kulaté rohy, vyhlazený okraj).

## Verze 0.9 – Výkon a paměť (hotovo)

- **CompositeCache** (`render/CompositeCache.ts`): kořenové uzly stromu vrstev se dělí na *pod* (předskládáno), *střed*
  (uzel s aktivní vrstvou, u ořezové masky celá ořezová skupina) a *nad* (předskládáno – jen když se celý skládá režimem
  Normální, protože operace „přes“ je asociativní; jinak se nedělí). Změna pixelů / vlastností vrstvy ve středu přeskládá jen
  střed, změna pixelů jen ve změněném výřezu (`DocChange.pixels.rect`; výřez omezuje i pomocná plátna skupin a ořezových masek).
  Jakákoli jiná změna (struktura, aktivní vrstva, jiná vrstva) = úplné přeskládání.
- **Zmenšený obraz pro okno** při zoomu < 1 se cachuje a při změně se aktualizuje jen výřez → posun pohledu nic nepřepočítává.
  Stín plátna se vykresluje jednou do obrázku.
- Měření (Chromium bez GPU, 4000 × 3000, 10 vrstev, čistý čas práce na snímek): tah štětcem 194 → 24 ms, přesun vrstvy
  172 → 59 ms, krytí posuvníkem 221 → 61 ms, posun pohledu 33 → 0,5 ms. Správnost hlídá test, který po náhodných úpravách
  porovnává cache se složením počítaným od nuly (shoda pixelů ± 2 úrovně z 255).
- **Limit paměti historie:** příkazy hlásí odhad paměti (`Command.bytes` – pixely stavu, které drží jen historie);
  `History` nad limitem zahazuje nejstarší kroky (aktuální stav i poslední krok zůstávají). Limit v Předvolbách
  (`localStorage`), panel Historie ukazuje obsazenou paměť, *Vymazat historii* uvolní vše (dokument zůstane neuložený).

## Verze 0.10 – PSD (hotovo)

- `io/psd.ts` nad knihovnou **ag-psd** (načítá se dynamicky až při otevření / uložení PSD, hlavní balík se nezvětší).
  Vrstvy v ag-psd jsou stejně jako u nás odspodu nahoru; strom skupin ↔ plochý seznam přes `buildTree`
  (záhlaví skupiny se při otevření vkládá až po jejích vrstvách).
- Převod: názvy, viditelnost, krytí, režimy prolnutí (nepodporované se nahradí nejbližším a ohlásí), poloha, masky
  (PSD maska má vlastní obdélník a výchozí barvu → převzorkuje se na obdélník vrstvy; šedá v R ↔ alfa), ořezové masky,
  zámky, sbalení skupin; skupina 100 % Normální ↔ „pass through“. Při uložení se přidá sloučený obraz a náhled.
- Neumíme (ohlásí se): efekty vrstev, úpravové vrstvy, vektorové masky; text a inteligentní objekty jako obrázek (efekty a text řeší 0.11).
- Test: dokument se vším výše → uložit PSD → nezávislá kontrola souboru knihovnou v Node → otevřít zpět
  → shodné vlastnosti všech vrstev i pixely složeného obrazu.

## Verze 0.11 – Styly vrstvy, PSD text a efekty (hotovo)

- Model `core/effects.ts`: `LayerEffects` (vržený stín, vnější záře, tah, překrytí barvou) jako vlastnost vrstvy
  (`SetLayerPropsCommand` → undo zdarma), čisté pomocné funkce (`shadowOffset`, `effectPadding` = přesah efektů za vrstvu).
- Vykreslení `render/effects.ts`: z alfy vrstvy (s maskou) se spočítá `under` (stín, záře, vnější tah), `pixels` (vrstva
  s překrytím barvou a vnitřním tahem) a `over`; výsledek se cachuje podle `Layer.pixelVersion` (zvyšuje `notifyPixels`),
  masky a nastavení. Stín/záře přes `shadowBlur` s posunutým tvarem, tah přes vzdálenostní transformaci (`core/paint/stroke.ts`).
- Skládání: `drawLayer` kreslí vrstvu i s efekty; u ořezové masky se efekty základu kreslí kolem celé skupiny
  (stín pod, ořezané vrstvy jen v pixelech základu). Špinavé obdélníky cache i rozměry při slučování počítají s přesahem efektů.
- Dialog *Styl vrstvy* (`app/layerStyle.ts`) s náhledem naživo, odznak *fx* v panelu vrstev; nové pole formuláře `color`.
- PSD: efekty tam i zpět (globální světlo, RGB / FRGB barvy, nepodporované efekty se ohlásí), textové vrstvy → `TextData`
  (PostScriptový název písma → rodina + řez, velikost × měřítko transformace, zarovnání, proklad, `origin` = počátek účaří).
  Text si nechá pixely z PS; `TextTool` ho při otevření k úpravě vykreslí znovu na `origin`, potvrzení beze změny nic nemění.
- Testy: jednotkové převody (efekty tam a zpět, písma, text), e2e styly vrstvy (náhled, undo, kreslení, slučování, `.ptsp`)
  a PSD „z Photoshopu“ (text, stín, tah → úprava textu na stejném účaří → uložení efektů zpět do PSD).

## Verze 0.12 – Další styly vrstvy, text do PSD (hotovo)

- Nové efekty: vnitřní stín, vnitřní záře (okraj / střed), překrytí přechodem (dvě barvy, lineární / kruhový, úhel, obrácení
  – přechod se rozkládá přes obsah vrstvy, `gradientLine`). Stíny, záře a překrytí mají `blendMode` (chybí = Normální,
  styly z 0.11 se kreslí stejně jako dřív; nové mají výchozí režimy Photoshopu).
- Vnitřní efekty (`applyInterior`): obsah se zkopíruje jako neprůhledný, efekty se do něj prolnou svými režimy a pak se vrátí
  původní alfa – barva je přesně „obsah prolnutý s efektem“ i na poloprůhledných okrajích. Vnitřní stín / záře = rozostřený
  stín „okolí“ tvaru (s okrajem proti světlání u kraje plátna); záře ze středu = 1 − záře od okraje.
- Vržený stín a vnější záře se kreslí zvlášť (`RenderedEffects.under` s režimy) přímo do okolí, obsah s tahem (`top`) režimem
  vrstvy; u ořezové masky totéž kolem celé skupiny.
- Dialog *Styl vrstvy* jako ve Photoshopu: seznam efektů vlevo, nastavení vpravo (`showSectionedForm` v ui/dialogs.ts);
  menu Vrstva → Styl vrstvy otevře konkrétní efekt. Ukládají se jen zapnuté efekty.
- PSD: nové efekty a režimy tam i zpět (vícebarevný / šumový přechod a „stažení“ stínu se ohlásí); text z editoru se ukládá
  jako textová vrstva (`textToPsd`, PostScriptový název písma `fontToPsd`, počátek účaří `textOrigin`) s pixely editoru.
- Alt+klik na vrstvu v panelu přepne ořezovou masku (`Editor.toggleClippingOf`), s Alt nad panelem se mění kurzor.
- Testy: převody efektů a písem tam a zpět, `gradientLine`, `textOrigin` × `positionForClick`; e2e nový dialog, vnitřní
  efekty, režimy stínu, zachování průhlednosti, PSD tam a zpět (efekty i obraz), text do PSD a zpět s úpravou na stejném
  místě, Alt+klik.

## Verze 0.13 – Vícebarevné přechody, krytí výplně, úkos a reliéf (hotovo)

- `GradientDef` (core/paint/gradient.ts): barevné zastávky a zvlášť zastávky krytí jako ve Photoshopu; `gradientStops`
  je sjednotí (přesně – obojí je po částech lineární) pro `buildLut` / CSS. Knihovna přechodů, `presetGradient`
  (předvolby nástroje + „Vlastní“).
- Editor přechodů (ui/gradientEditor.ts) přes nový `showCustomDialog`; pole formuláře `gradient` (hodnota JSON, klik otevře
  editor nad dialogem stylu). Nástroj Přechod: klik na náhled = editor.
- Překrytí přechodem: `gradient` místo `from` / `to` (styly z 0.12 se čtou přes `overlayGradient`), všech 5 typů a měřítko
  přes `renderGradient` (`overlayPoints` = body podle obsahu vrstvy). PSD: všechny zastávky, typ, měřítko.
- Krytí výplně `Layer.fillOpacity`: bez stylů = `globalAlpha`, se styly se násobí `fx.pixels` (obsah + vnitřní efekty)
  až po vnitřních efektech; vržený stín je pod tvarem vykrojený (výchozí „vrstva vykrojí stín“). Sloučení výplň zapeče.
  Panel Vrstvy (dosud nefunkční jezdec *Výplň*), `.ptsp`, PSD `fillOpacity`.
- Úkos a reliéf (core/paint/bevel.ts): znaménková vzdálenost od okraje (dvě EDT + subpixel z alfy) → výškový profil podle
  stylu (vnitřní, vnější, reliéf, polštář) a techniky (hladký = sinus, dláto = lineární) → vyhlazení → normála → osvětlení
  (úhel + výška světla); světla a stíny 0..1 se obarví a prolnou svými režimy. Vnitřní část v `applyInterior`, vnější
  (vnější úkos, reliéf, polštář) jako další položky `under`, maskované mimo tvar. PSD `bevel` (měkké dláto, reliéf tahu
  a textura se ohlásí).
- Testy: vícebarevné přechody, znaménková vzdálenost, profil, směr osvětlení, rozostření, převody PSD; e2e editor přechodů
  (knihovna, přidání / posun / smazání zastávek, Esc), nástroj Přechod, překrytí přes editor, styl z 0.12, výplň (vykrojení
  stínu, historie, bez stylů, sloučení), úkos naživo a reliéf mimo tvar, `.ptsp` a PSD tam a zpět (obraz beze změny).

## Verze 0.14 – Satén, vzorky, knihovna přechodů (hotovo)

- Satén: rozdíl (xor) dvou kopií tvaru posunutých o ±vzdálenost ve směru úhlu, rozostřený o velikost, volitelně obrácený;
  vnitřní efekt mezi překrytím barvou a vnitřní září (pořadí Photoshopu).
- Vzorky (core/patterns.ts): `PatternDef` (RGBA), registr (vestavěné generované vzorky, knihovna, vzorky ze souborů),
  `patternsVersion` v klíči cache efektů a `onPatternsChange` → překreslení (vzorek z knihovny se načítá asynchronně).
  `canvasPattern` = `CanvasPattern` s počátkem a měřítkem.
- Překrytí vzorkem: vzorek začíná v levém horním rohu vrstvy (svázaný s vrstvou), měřítko, režim; celočíselné zvětšení bez
  vyhlazení. Pole formuláře `pattern` + výběr vzorků (ui/patternPicker.ts).
- Úpravy → Definovat vzorek (sloučený obraz ve výběru, `Editor.patternSource`) a Vyplnit vzorkem (`Editor.fillPattern`,
  dlaždice od počátku dokumentu, jen ve výběru); nové pole formuláře `text`.
- Knihovna (io/library.ts, localStorage): vlastní přechody (editor přechodů: *Přidat do knihovny*, mazání) a vzorky (PNG).
- Soubory nesou vzorky s sebou: `.ptsp` (`patterns/*.png` + `manifest.patterns`, jen nevestavěné), PSD (`psd.patterns`
  včetně vestavěných – Photoshop je nezná); při otevření se zaregistrují.
- Testy: vestavěné vzorky (determinismus), registr a posluchači, použité vzorky, převody PSD; e2e satén, výběr vzorku
  a měřítko, posun se vzorkem, Definovat / Vyplnit vzorkem (i ve výběru), projekt a PSD nesou vlastní vzorek na čistou stránku,
  cizí PSD se vzorkem a saténem, knihovna přechodů a vzorků přes obnovení stránky.

## Verze 0.15 – Úpravy obrazu (hotovo)

- core/adjust.ts: popis úpravy jako data (`Adjustment`, sjednocení podle `kind`) – připraveno pro vrstvy úprav.
  Tabulkové úpravy (`adjustmentLuts`: jas/kontrast, úrovně, křivky – monotónní kubická interpolace Fritsch–Carlson,
  expozice v lineárním světle, invertovat, posterizace; kanál se počítá před složeným RGB jako v GIMPu) a pixelové
  (odstín/sytost v HSL – šedá zůstane šedá, živost, vyvážení barev s váhami tónů a zachováním jasu, černobílý podle
  vzorce Photoshopu min + (střed − min)·dvojbarva + (max − střed)·hlavní barva, fotofiltr, práh, mapa přechodu, odbarvit).
  `applyAdjustment(data, a, weights)` – váhy = měkký výběr. Histogram (jas / kanál, bez průhledných a nevybraných
  pixelů), `autoLevels` (tón po kanálech, kontrast společně, ořez 0,1 %).
- core/adjustSession.ts: náhled naživo přímo ve vrstvě (z originálu, do `notifyPixels`), maska jako šedá z alfy;
  `commit` přes `paintLayer` (zámky, rastrování textu až po OK, `PaintCommand`), beze změny = žádný krok; `cancel`.
- app/adjustments.ts: obecný dialog s posuvníky (`slider` u číselného pole, dvojklik = výchozí hodnota), vypínač
  Náhled, přepočet nejvýš jednou za snímek; Úrovně (histogram, kanály, automaticky) a Křivky (vlastní editor na plátně)
  přes nové pole formuláře `element`. Menu Obraz → Úpravy a zkratky Photoshopu.
- Výkon: odstín/sytost na 2400 × 1600 px ≈ 0,3 s na změnu (bez GPU); tabulkové úpravy výrazně rychleji.
- Testy: tabulky, křivky (body, monotonie, pořadí), neutrální výchozí hodnoty, pixelové úpravy (odstín, šedá, kolorovat,
  živost, černobílý, vyvážení), váhy výběru, histogram, automatické úrovně; e2e Úrovně (kanály, náhled, historie), Křivky
  (přidání, tažení, pole, smazání, kanál), Zrušit / Esc, posuvník, měkký výběr, maska, automatické úpravy, ostatní dialogy,
  zamčená vrstva, text (rastruje se až po OK), výkon.

## Verze 0.16 – Vrstvy úprav a výplňové vrstvy (hotovo)

- `Layer.adjustment: Adjustment | null` (vlastnost vrstvy → změna nastavení = `SetLayerPropsCommand`, ukládá se v `.ptsp`
  s ostatními vlastnostmi). Plátno přes celý dokument zůstává prázdné, maska nese sílu.
- Skládání (`applyAdjustmentLayer` v render/composite.ts): vrstva úprav vezme to, co už je v cílovém kontextu, ve výřezu
  `region`, a upraví to `applyAdjustment` s váhami krytí × maska (Normální přesně po pixelech, průhlednost zůstane;
  jiné režimy přes plátno). Průchozí skupina → upraví vše pod ní, izolovaná skupina → jen svůj obsah, ořezaná vrstva
  úprav → jen základ (v bufferu ořezové masky). Vrstva úprav nemůže být základem ořezové masky.
- Cache skládání: úsek „nad“ s vrstvou úprav nejde předskládat (`overSafe`), klíč struktury zná vrstvy úprav.
- Kreslení na vrstvu úprav jde do masky (`paintTarget`), trvalé úpravy jsou na ní vypnuté, do vrstvy úprav nejde sloučit;
  sloučení vrstvy úprav dolů ji zapeče.
- Výplňové vrstvy (core/fillLayer.ts): `FillContent` (barva / přechod se stylem, úhlem a měřítkem / vzorek) vázaný na
  plátno přes WeakMap jako text; `renderFill`, úprava = `LayerStateCommand` s novým plátnem, kreslení zrastruje.
- Dialogy (app/adjustments.ts) nad rozhraním `AdjustTarget`: trvalá úprava (AdjustmentSession) nebo vrstva úprav (náhled
  změnou vlastnosti, histogram ze složení pod vrstvou). Popisy dialogů (`DialogSpec`) berou počáteční hodnoty – úprava
  existující vrstvy otevře její nastavení. Nová vrstva během dialogu je jen náhled (`Editor.previewNewLayer`), OK = jeden
  krok (s maskou z výběru a jeho zrušením).
- PSD: vrstvy úprav všech 13 druhů tam i zpět (`adjustmentFromPsd` / `adjustmentToPsd`, kanály úrovní a křivek v pořadí
  RGB, R, G, B, kolorování odstínu/sytosti, 32bitová čísla expozice zaokrouhlena), výplňové vrstvy přes `vectorFill`
  (tvary s vektorovou maskou zůstávají obrázkem). Vzorky výplní se ukládají se souborem (`layerPatternIds`).
- Testy: PSD tam a zpět přes ag-psd pro všechny úpravy a výplně (jednotkově); e2e nová vrstva úprav (náhled, zrušit, OK),
  krytí, kreslení do masky, nastavení dvojklikem, skrytí, kreslení pod vrstvou úprav, sloučení, ořez, skupina, maska
  z výběru, Úrovně jako vrstva, výplně (barva, úprava, rastrování, přechod, vzorek), `.ptsp` a PSD tam a zpět (obraz beze
  změny), cache = složení od nuly ve všech případech.

## Verze 0.17 – Filtry (hotovo)

- core/filters.ts: popis filtru jako data (`Filter`), čisté funkce nad RGBA. Rozostření s předem vynásobenou alfou
  (průhledné okolí neztmaví okraj): Gauss = přesné oddělitelné jádro pro σ < 1,5, jinak 3× rámeček (`boxesForGauss`),
  vodorovně po řádcích, svisle běžícím součtem celých řádků (souvislé čtení paměti); rámečkové, pohybem (vzorky podél
  úsečky), průměr (váženě alfou a výběrem). Šum se semínkem (opakovatelný náhled), medián Huangovým posuvným histogramem
  (ověřen proti hrubé síle), odstranit skvrny (medián 3 × 3 mimo hrany), maska rozostření s prahem, zostřit / více,
  horní propust, posun (zalomit / opakovat / průhledné), mozaika, barva na alfu (algoritmus GIMPu).
- core/filterSession.ts: `FilterSession` – vstup = oblast výběru + okolí podle dosahu filtru (`filterReach`), výsledek se
  smíchá podle výběru (všechny kanály, se zamčenou průhledností bez alfy), maska jako šedá. `FadeSession` (Zeslabit) –
  poslední `PaintCommand` filtru / úpravy (`Editor.fadeable`, platí jen jako poslední krok historie) se prolne krytím
  a režimem; výsledek je nový krok „Zeslabit: …“.
- app/filters.ts: dialogy s posuvníky a Náhledem, pamatují si poslední nastavení; Poslední filtr; menu Filtr podle
  Photoshopu (Rozostření, Šum, Zostření, Pixelizace, Jiné).
- Výkon (2400 × 1600 px, kontejner bez GPU): Gauss r = 20 ≈ 0,4 s výpočet, maska rozostření ≈ 0,35 s, medián r = 3 ≈ 0,75 s.
- Testy: rozptyl rámečků, Gauss (plocha, okraj na průhledném, zachování alfy), pohyb, průměr, šum (semínko), medián
  (proti hrubé síle), maska rozostření (práh), horní propust, posun, mozaika, barva na alfu; e2e náhled / zrušit / OK,
  Poslední filtr, Zeslabit (0 %, 50 %, zpět), výběr s okolím, všechny filtry, maska, vrstva úprav, zámky, výkon.

## Verze 0.18 – Další filtry, rychlý náhled (hotovo)

- Deformace přes společné `warp` (pro každý cílový pixel zdrojový bod, bilineární vzorek z předem vynásobených dat
  oblasti): zkroucení (otočení klesající od středu), sevření (r · sin(π/2 · r)^(−míra/200)), kulovitost (koule
  1 − √(1 − r²) / promáčknutí), zvlnění (sinus kolmo, vlnová délka 8 / 16 / 32 px), polární souřadnice oběma směry
  (horní okraj do středu). Vše v elipse vepsané do oblasti výběru.
- Radiální rozostření otočením (oblouk ≈ míra ve stupních) a přiblížením (paprsek ≈ míra v % vzdálenosti), nejvýš 64
  vzorků na pixel. Najít hrany (Sobel po kanálech, převrácený), reliéf (rozdíl jasu po směru světla kolem šedé 128),
  solarizace, mraky (hodnotový šum 5 oktáv se semínkem, mezi barvou popředí a pozadí, neprůhledně).
- Rychlý náhled (`FilterSession.showDraft`): u oblasti nad 0,6 Mpx se během změn originál s okolím zmenší plátnem,
  přefiltruje se zmenšeným filtrem (`scaleFilter` zmenší délky v px) a zvětší zpět; výběr se přimíchá maskou na plátně.
  Plné rozlišení 250 ms po poslední změně a vždy při OK. 2400 × 1600 px: náhled ≈ 0,2 s místo ≈ 1 s (kontejner bez GPU).
- Menu Filtr podle Photoshopu: Rozostření, Zkreslení, Šum, Pixelizace, Vykreslit, Zostření, Stylizace, Jiné.
- Testy: nulové hodnoty deformací beze změny, zkroucení jen v elipse, kulovitost / sevření (zvětšení / zmenšení středu),
  polární tam a zpět, radiální rozostření, hrany, reliéf, solarizace, mraky (opakovatelné, mezi barvami), `scaleFilter`;
  e2e všechny nové dialogy (náhled = výsledek), filtry bez dialogu, mraky ve výběru + Poslední filtr, rychlý náhled
  (čas, podobnost, plné rozlišení po pauze, výběr).

## Verze 0.19 – Výpočet na pozadí (hotovo)

- core/jobs.ts: `Job` (filtr s oblastí a vahami výběru / úprava) a `runJob` – stejný kód běží ve workeru
  (core/computeWorker.ts) i na hlavním vlákně. Worker se vytváří zápisem
  `new Worker(new URL('./computeWorker.ts', import.meta.url), { type: 'module' })`, který Vite sestaví jako samostatný soubor.
- core/compute.ts: `computeJob(img, job)` – jeden worker, data se předávají bez kopírování (transfer). Platí jen nejnovější
  požadavek: čekající starší skončí `Cancelled`, rozpracovaný výpočet starší než 100 ms se přeruší ukončením workeru
  (kratší doběhne – nový worker by se jen zbytečně načítal). Bez workeru (testy v Node, zakázané workery, chyba při
  spuštění) se počítá na hlavním vlákně.
- core/pixelSession.ts: společný základ `AdjustmentSession` a `FilterSession` (cíl, výběr, okolí pro rozostření, míchání podle
  výběru, zamčená průhlednost, maska jako šedá, zmenšený náhled, potvrzení jako `PaintCommand`). `update` je asynchronní
  a ukáže výsledek jen, pokud mezitím nepřišla novější změna (pořadové číslo); `commitWith(p, label)` dopočítá plné
  rozlišení (pokud už není spočítané pro stejné nastavení) a zapíše krok. Úprava bez změny krok nezapíše, filtr ano.
- Zmenšený náhled (0,6 Mpx) i pro úpravy obrazu: odstín/sytost na 2400 × 1600 px ukáže náhled ≈ 0,1 s, plné rozlišení
  po 250 ms bez změn.
- ui/busy.ts: `withBusy(promise)` – po 120 ms překryv s kolečkem „Počítám…“, do konce pohltí myš i klávesnici (dokument se
  během dopočtu nesmí změnit, např. Ctrl+Z). `idle()` (v dev buildu na `window`) počká na konec výpočtů – pro e2e testy.
- Testy: `runJob` = `applyFilter` / `applyAdjustment`, výpočet bez workeru; e2e worker se spustí, během výpočtu plného
  rozlišení se dál kreslí snímky, po rychlých změnách platí poslední nastavení, Zrušit během výpočtu, indikátor a blokované
  klávesy, odstín/sytost (rychlý náhled, výsledek v plném rozlišení), úpravy ve výběru, chod bez workeru.

## Verze 0.20 – Razítko a vzorkové razítko (hotovo)

- tools/StampTool.ts (`mode` 'clone' | 'pattern'): tah se kreslí jako u štětce do samostatné stopy (bílá, plná, ořezaná
  výběrem); v dotčeném výřezu se z originálu na začátku tahu složí cíl + obraz zdroje maskovaný stopou s krytím a režimem
  prolnutí. Zamčená průhlednost přes `restoreAlpha`, celý tah = jeden `PaintCommand`.
- Zdroj razítka: `{ doc, x, y }` v souřadnicích dokumentu (Alt+klik), posun zdroj − cíl; zarovnané = posun platí, dokud se
  nezmění zdroj, jinak se počítá od začátku každého tahu. Obraz zdroje se vezme na začátku tahu: aktuální vrstva
  (u téhož dokumentu kopie cíle), aktuální a nižší / všechny vrstvy (`compositeLayers`), u jiného dokumentu jeho aktivní
  vrstva. Zavřený zdrojový dokument = zdroj zrušen.
- Maska: hodnota = původní + (zdroj − původní) · stopa · krytí (u vzorku jas), počítá se v JS jen ve výřezu.
- Vzorkové razítko: `canvasPattern` s počátkem v (0, 0) dokumentu, nezarovnané v bodě začátku tahu; výběr vzorku
  tlačítkem v liště voleb (`showPatternPicker`).
- Overlay: kruh štětce a zaměřovač zdroje (Alt = zaměřovač na místě kurzoru, kurzor `crosshair`).
- `Editor.notice(text)` + ui/toast.ts: krátká bublina dole (např. „Nejdřív nastavte zdroj“).
- Testy e2e: bez zdroje upozornění, Alt+klik, klon, zarovnané / nezarovnané, krytí, výběr, zpět, zdroj aktuální / nižší /
  všechny vrstvy, zdroj z jiného dokumentu, maska, vzorek zarovnaný / nezarovnaný, volba vzorku, lišta voleb.

## Verze 0.21 – Retušovací štětce (hotovo)

- core/paint/heal.ts: `healRegion(dst, src, inside)` = zdroj + d, kde d = cíl − zdroj je známé mimo oblast a uvnitř se
  dopočítá jako harmonická funkce (Laplaceova rovnice, membrána). `membrane`: multigrid (hrubší úroveň = průměr známých
  z bloku 2 × 2, bilineární odhad, 12 iterací červeno-černého Gauss–Seidela), pak doladění sdruženými gradienty
  (≤ 50 iterací, všechny kanály najednou) – hrubé úrovně posouvají okraje o půl pixelu a zbylá hladká chyba by
  Gauss–Seidelem mizela pomalu. Oblast 300 × 300 s 56 tis. neznámými ≈ 0,3 s v Node, běžný tah desítky ms.
- `findPatchOffset`: bodové retušování zkouší 16 směrů × vzdálenosti 1,1–3,2 × velikost štětce; posunutá oblast musí
  být celá v obrázku a mimo vadu, skóre = rozdíl okraje (3 px kolem vady) proti okraji posunutého místa, bližší mírně
  zvýhodněné.
- tools/StampTool.ts rozšířen o režimy 'heal' (Retušovací štětec, zdroj jako razítko, během tahu náhled klonu) a 'spot'
  (Bodový, během tahu poloprůhledné ztmavení). Po puštění `finishHeal`: výřez tahu (u bodového i s okolím), cíl = vrstva
  nebo složený obraz (vzorek ze všech vrstev → retuš na prázdnou vrstvu), výsledek maskovaný stopou přes originál
  s režimem prolnutí; celý tah jeden krok historie. Maska: upozornění, retušují se jen pixely.
- Lišta: retušování bez krytí, bodové bez zarovnání, s volbou „Vzorek všech vrstev“.
- Testy: membrána (lineární průběh mezi sloupci, bez známých), retuš (textura ze zdroje, jas z cíle), okraj, hledání
  zdroje; e2e retušovací štětec vs. razítko (jas), napojení na okraji, bodové odstranění vady, zpět, retuš na prázdnou
  vrstvu, maska, výběr.

## Verze 0.22 – Záplata a guma pozadí (hotovo)

- tools/PatchTool.ts: mimo výběr deleguje na vnitřní `LassoTool('free')` (výběr včetně režimů Shift / Alt), tah uvnitř
  výběru posouvá záplatu. Během tažení se posouvá obrys (`doc.setSelection` bez historie) a v měněném výřezu je náhled
  (zdrojové pixely maskované výběrem přes kopii originálu). Po puštění: originál zpět, `healRegion` (výřez výběru + 2 px
  okraj, uvnitř = výběr > 0), smíchání podle síly výběru a `paintLayer` = jeden krok „Záplata“. Zdroj: měněné místo =
  výběr, zdroj posunutý; Cíl: měněné místo = posunutý výběr, zdroj = původní výběr. Výběr zůstane na místě.
- tools/BackgroundEraserTool.ts: otisky po ¼ velikosti podél tahu; barva vzorku (průběžně z originálu pod středem /
  jednou / barva pozadí), rozdíl = největší rozdíl kanálů, do ½ tolerance maže úplně, do tolerance lineárně zčásti;
  chránit barvu popředí; souvislé = flood fill od středu v kruhu. Alfa i barvy se berou z originálu na začátku tahu
  a nová alfa = min(aktuální, originál · (1 − síla)), takže se překrývající otisky nesčítají. Výběr násobí sílu.
- Nástroje Záplata a Guma pozadí nahradily zástupné; ikony Puzzle a BrushCleaning.
- Testy e2e: laso záplatou, náhled a posunutý obrys během tažení, odstranění vady, zpět, režim Cíl (textura s jasem
  cíle), zámek; guma pozadí průběžně, tolerance, nesouvislé / souvislé, jednou, barva pozadí, chránit popředí, výběr,
  měkká tolerance bez sčítání, maska.

## Verze 0.23 – Rozostření, zostření, rozmazání, zesvětlení, ztmavení, houba (hotovo)

- core/paint/retouch.ts (čisté funkce): `brushWeight` (měkký okraj podle tvrdosti, smoothstep; 100 % = kruh s vyhlazeným
  okrajem), `toneCurve` / `toneImage` (střední tóny = gama, stíny / světla s vahou podle hodnoty, všechny křivky rostoucí
  i při expozici 100 %; Chránit tóny = křivka z jasu a škálování barev k černé / bílé, jinak po kanálech), `spongeImage`
  (posun od / k šedé stejného jasu, živost bez ořezu kanálů), `blurImage` (Gauss σ = 0,5 + 3 · síla), `sharpenImage`
  (maska rozostření 1 px, 0–200 %), `smudgeDab` / `smudgeCarry` (nesená barva jako v GIMPu, předem vynásobená alfa),
  `mixByWeight` (míchání s předem vynásobenou alfou, zamčená průhlednost).
- tools/RetouchTool.ts – jeden nástroj, šest režimů. Efektové režimy: stopa = maximum otisků (Uint8 přes plátno cíle),
  efekt se počítá z obrazu na začátku tahu po dlaždicích 128 × 128 (rozostření s okolím) až při prvním dotyku tahu,
  dotčený obdélník = originál + (efekt − originál) · stopa · výběr. V jednom tahu se tak efekt nesčítá, další tah ano.
  Rozostření / zostření ze všech vrstev = efekt ze složeného obrazu zapsaný do aktivní vrstvy. Rozmazání: otisky po
  1/25 velikosti (řidší nechávaly „žebra“), síla přepočtená na úbytek nesené barvy na 1/10 velikosti štětce.
  Maska se upravuje jako šedý obraz (hodnota v RGB, zpět do alfy); houba masku nemění (upozornění).
- Nahradily zástupné nástroje; ikony Droplet, Triangle, Pointer, Sun, Moon, SprayCan; volby Tvrdost, Síla / Expozice /
  Tok, Ze všech vrstev, Malování prstem, Rozsah, Chránit tóny, Režim, Živost.
- Testy: stopa, tónové křivky (gama, rozsahy, monotónnost, chránit tóny), houba, rozostření / zostření hrany, rozmazání
  (přenos, průhledné okolí, mimo vrstvu, malování prstem), míchání; e2e všech šesti nástrojů (hodnoty, nesčítání v jednom
  tahu, zpět, výběr, zamčená průhlednost, ze všech vrstev do prázdné vrstvy, maska, zkratka O a lišta voleb, tah myší).

## Verze 0.24 – Nahrazení barvy, červené oči, vzorkovač barev, pravítko (hotovo)

- core/paint/recolor.ts: `recolor` = neoddělitelné režimy W3C (odstín, sytost, barva, světlost – SetLum / SetSat /
  ClipColor), `redness` (poměr červené k průměru zelené a modré, práh podle velikosti zornice, tmavé pixely ne),
  `redEyeMask` (klik = oblast spojená s nejčervenějším pixelem do 12 px od kliku, obdélník = všechny červené; okraj
  změkčený 3 × 3), `removeRedEye` (červená = průměr G a B, ztmavení až na 20 %).
- core/paint/tolerance.ts: `colorDiff`, `toleranceWeight` (s vyhlazením / bez), `keepConnected` – přesunuté z gumy pozadí,
  sdílené s nahrazením barvy.
- tools/ColorReplaceTool.ts: stavba jako guma pozadí (otisky po ¼ velikosti, barvy z originálu, síla v pixelu jen roste,
  takže se otisky nesčítají), Alt = kapátko. tools/RedEyeTool.ts: klik hledá v okolí ±150 px, tah = obdélník, zápis přes
  `paintLayer` (zámky, rasterizace textu), bez nálezu upozornění.
- tools/ColorSamplerTool.ts: až 4 body na dokument (WeakMap), hodnoty v liště z `samplePixels` (sdílená mezipaměť
  složeného obrazu); po změně obrazu se obnovují nejvýš 4× za sekundu. tools/RulerTool.ts + core/measure.ts: úhel proti
  směru hodinových ručiček, `straightenAngle` srovná k nejbližší ose, narovnání = `TransformSession` (jako Úpravy →
  Transformovat) a úsečka se smaže.
- Testy: režimy přebarvení (jas, sytost, rozsah), tolerance, souvislost, červenost, maska zornice (klik / obdélník / mimo),
  oprava, úhel a narovnání; e2e nahrazení barvy (jednou / průběžně, souvislé, světlost, zpět, Alt = kapátko), červené
  oči (klik, druhé oko, odlesk, obdélník, pleť), vzorkovač myší (přidání, hodnoty, posun, obnova, limit, Alt+klik),
  pravítko myší (hodnoty, Shift, narovnání, zpět, vymazat).

## Verze 0.25 – Vodítka, přichytávání, panel Info (hotovo)

- core/guides.ts (čisté funkce): `Guide` (`h` = vodorovné ve výšce pos, `v` = svislé), přepočet při změně velikosti,
  posunu (plátno s kotvou, oříznutí), otočení a převrácení; `snapValue` / `snapPoint` / `snapRectOffset` (okraje nebo střed
  obdélníku, nejbližší cíl vyhrává), `hitGuide`.
- ImageDocument: `guides` + `setGuides` (změna `guides` – nemění verzi pixelů, CompositeCache ani panel Vrstvy ji
  neřeší); `DocState.guides` – operace s celým dokumentem vracejí i přepočtená vodítka, takže zpět/vpřed funguje samo.
  `GuidesCommand` pro přidání / posun / smazání.
- Editor: `viewOptions` (pomocné prvky, vodítka, okraje výběru, zámek, přichytávání a jeho cíle; v předvolbách),
  `guideDrag` (náhled taženého vodítka), `snapTargets` (vodítka, hranice a střed dokumentu, okraje a středy obsahu
  viditelných vrstev mimo posouvané; mezipaměť podle verze dokumentu a vodítek), `snap`, `snapRect`; dosah 8 px obrazovky.
- CanvasView: tažení z pravítka (posluchače na okně, bez zachycení ukazatele), posun vodítka nástrojem Přesun nebo s Ctrl
  (má přednost před nástrojem), puštění mimo plátno = smazat; kurzor nad vodítkem. Renderer kreslí vodítka (azurová
  1 px, zamčená tlumeně) a okraje výběru jen při zapnutých pomocných prvcích.
- Přichytávání v nástrojích: Výběr (oba body tažení i pevná velikost), Oříznutí (nový rámeček a úchyty), Pravítko,
  Přesun (obdélník obsahu posouvaných vrstev nebo výběru; Shift drží osu).
- Menu Zobrazení: Pomocné prvky, Zobrazit → Vodítka / Okraje výběru, Přichytávání, Přichytit k → Vodítka / Vrstvy /
  Hranice dokumentu, Zamknout / Smazat vodítka, Nové vodítko…; zkratka se středníkem i podle fyzické klávesy (CZ rozložení).
- ui/InfoPanel.ts: záložka Info (barva ze složeného obrazu rendereru – levné i během kreslení, poloha, rozměry, výběr,
  vzorkovače, pravítko); obnova jednou za snímek a jen při zobrazení (`PanelTab.onShow`). Ikona Info v doku je funkční.
- Projekt `.ptsp` (volitelné `guides`, verze formátu beze změny) a PSD (`gridAndGuidesInformation`) nesou vodítka.
- Oprava rozvržení: panel Vrstvy (řádek zámků a výplně) byl o 14 px širší než dok – celá aplikace přetékala a při tažení
  se posunula (oříznuté menu vlevo, kliky mimo cíl). Panel má `min-width: 0`, řádek je užší.
- Testy: přepočet vodítek (velikost, posun, otočení proti otočení bodu, převrácení), přichytávání, zásah vodítka; e2e
  vodítka myší z pravítek, zrušení, posun, smazání, zpět, Ctrl + jiný nástroj, zámek, Ctrl+H / Ctrl+;, přichycení výběru
  a přesunu vrstvy, bez přichytávání, velikost obrazu, oříznutí, dialog, projekt a PSD, Smazat vodítka, panel Info.

## Verze 0.26 – Mřížka, narovnání s ořezem, Navigátor (hotovo)

- core/guides.ts: `GridSettings` (vzdálenost čar, dílky, barva, styl čáry / čárkovaně / tečky), `gridStep` (nejmenší
  krok = dílek), `gridLines` (čáry v intervalu, hlavní každá n-tá, od počátku dokumentu). `SnapTargets.grid` = krok
  mřížky – `snapValue` / `snapPoint` / `snapRectOffset` přichytávají i k nejbližšímu násobku kroku (výslovné cíle
  – vodítka, okraje – mají při stejné vzdálenosti přednost), takže výběr, oříznutí, pravítko, Přesun i nová vodítka se
  přichytávají k mřížce bez dalších úprav nástrojů.
- Editor: `viewOptions.grid` / `snapGrid`, `grid` + `setGrid`, `gridVisible` (jen s pomocnými prvky); klíč mezipaměti
  cílů přichytávání obsahuje krok mřížky. Renderer kreslí mřížku jen přes viditelnou část dokumentu (dvě `Path2D`
  – hlavní čáry a slabší dílky), čáry hustší než 5 px obrazovky vynechá.
- Menu Zobrazení → Zobrazit → Mřížka (`Ctrl+'`), Přichytit k → Mřížka (`Ctrl+Shift+'`; zkratky i podle fyzické klávesy
  `Quote`). Úpravy → Předvolby: vzdálenost, dílky, styl, barva; ukládá se do předvoleb prohlížeče.
- core/measure.ts: `straightenCropSize` – největší obdélník se stejným poměrem stran a středem uvnitř otočeného obrazu
  (roh promítnutý na osy otočeného obdélníku), 1 px rezerva na vyhlazený okraj.
- core/imageOps.ts: `rotateDocumentBy` – otočení všech vrstev (i masek) o libovolný úhel kolem středu dokumentu
  (`transformLayerState`); bez ořezu plátno = ohraničující obdélník a otočí se i výběr, s ořezem se pixely mimo nové
  plátno odstraní (`cropLayer`, vytažené z `cropDocument`) a výběr zruší. Vodítka se posunou se středem. Textové
  a výplňové vrstvy se tím zrastrují (data jsou vázaná na plátno – jako u otočení o 90°).
- Pravítko: *Narovnat obraz* + volba *Oříznout* (výchozí zapnuto) vedle *Narovnat vrstvu*. Obraz → Transformovat →
  Libovolně… (úhel, směr, ořez; dialog si pamatuje poslední volby).
- ui/NavigatorPanel.ts: záložka Navigátor (vedle Info) a ikona kompasu v doku, Okno → Navigátor. Náhled se překresluje
  ze složeného obrazu rendereru nejvýš 4× za sekundu (časovač + snímek po rendereru), rámeček pohledu při každé změně
  pohledu; vše jen při zobrazeném panelu. Klik mimo rámeček = vystředit, tažení bez skoku, kolečko = zoom, pole s procenty,
  − / + a logaritmický posuvník (MIN_ZOOM..MAX_ZOOM).
- Oprava rozvržení: plátno svislého pravítka (grid s `min-height: auto`) drželo výšku řádku – po zmenšení okna plocha
  plátna přetékala a obdélník pohledu (i Navigátor) počítal se špatnou výškou. `.ruler` má `min-width/min-height: 0`.
- Testy: přichytávání k mřížce (krok, přednost vodítka, obdélník), čáry mřížky, ořez po narovnání (poměr stran, rohy
  uvnitř, 90°, 180°); e2e mřížka (`Ctrl+'`, kreslení, styl a barva z předvoleb, `Ctrl+H`), přichycení výběru k mřížce
  a bez něj, narovnání pravítkem s ořezem / bez ořezu (rozměry, neprůhledné rohy, šikmá čára je po narovnání vodorovná,
  zpět), Libovolně… (90° ↺, 12,5° s ořezem), Navigátor (klik, tažení, procenta, posuvník, − / +, obnova náhledu po
  změně obrazu a přepnutí dokumentu).

## Verze 0.27 – Řezy, narovnání v Oříznutí (hotovo)

- core/slices.ts (čisté funkce): `Slice` (id, obdélník, název), `autoSlices` (dokument rozdělený hranami uživatelských
  řezů na mřížku, nepokryté buňky spojené do vodorovných pásů a stejně široké pásy pod sebou do jednoho obdélníku),
  `numberedSlices` (shora dolů, zleva doprava; bez uživatelských řezů celý dokument = 01), `hitSlice` (přednost má
  naposledy přidaný uživatelský řez), `slicesFromGuides`, `divideSlice` (bez mezer), přepočty `offsetSlices` /
  `scaleSlices` / `rotateSlices` / `flipSlices` s oříznutím na dokument.
- ImageDocument: `slices` + `setSlices` (změna `slices` – nemění pixely, CompositeCache a panel Vrstvy ji ignorují),
  `DocState.slices`, `SlicesCommand`. Všechny operace s celým dokumentem (velikost obrazu a plátna, oříznutí, otočení
  o 90° i libovolně, převrácení) vracejí i přepočtené řezy, takže zpět / vpřed funguje samo.
- Editor: `viewOptions.slices` / `snapSlices`, `slicesVisible` (nástroje Řez a Výběr řezu je ukazují vždy, jinak jen
  s pomocnými prvky a existujícími řezy), `setSlices` / `clearSlices`; hrany řezů jsou cíle přichytávání (posouvaný řez
  se vyřadí podle id). Renderer: automatické řezy čárkovaně (každá hrana s fází podle polohy, aby se společné hrany
  sousedů kryly), uživatelské plnou modrou čarou, číslo v rohu (číslování v mezipaměti podle `doc.slices` a velikosti).
- tools/SliceTools.ts: `SliceTool` (tažení, Shift = čtverec, pevný poměr / velikost, Řezy z vodítek) a `SliceSelectTool`
  (výběr uživatelského i automatického řezu pro každý dokument zvlášť, posun s přichycením, úchyty přes
  `hitTestBox` / `dragHandle`, náhled tažení bez historie a jeden krok po puštění, šipky, Delete, Povýšit, Rozdělit…,
  Možnosti… – název, poloha, velikost). Zástupné nástroje Řez a Výběr řezu nahrazeny.
- io/export.ts: `exportSlices` – sloučený obraz jednou, každý řez PNG / JPG (bílý podklad) / WEBP do ZIP (fflate, bez
  komprese), názvy `<dokument>_<číslo>` nebo název řezu (duplicitní s příponou `_2`). Soubor → Exportovat jako →
  Řezy (ZIP)…. Projekt `.ptsp` (volitelné `slices`, verze formátu beze změny) a PSD (`imageResources.slices` – zápis všech
  řezů s čísly, čtení jen uživatelských).
- Oříznutí: tlačítko *Narovnat* – čára → `rotateDocumentBy` bez ořezu (krok „Narovnat“) a rámeček
  `straightenCropSize` uprostřed; opakovaná čára vrátí předchozí otočení a otočí o součet úhlů, Esc ho vrátí (jen dokud
  je posledním krokem historie), Enter ořízne (krok „Oříznout“).
- Testy: automatické řezy (pokrytí beze zbytku, slučování pásů), číslování a zásah, překryv, řezy z vodítek, rozdělení,
  přepočty (posun, oříznutí, měřítko, otočení, převrácení); e2e kreslení řezů, posun, úchyt, šipky, automatický řez
  a povýšení, Delete a zpět, Rozdělit… a Možnosti…, Řezy z vodítek, skrytí, přichytávání, export ZIP (PNG i JPG,
  rozměry a názvy), projekt a PSD tam a zpět, řezy po otočení / oříznutí / změně velikosti, narovnání v Oříznutí
  (rozměry, Esc, opakování bez dalšího kroku, Enter, neprůhledné rohy).

## Verze 0.28 – Výpočty ve více workerech, výběr na pozadí (hotovo)

- core/jobs.ts: `splitJob` / `mergeStrips` – filtr závislý jen na okolí pixelu (rozostření gaussovské, rámečkové
  a pohybem, medián, odstranění šumu, doostření, maska rozostření, horní propust, hrany, reliéf, solarizace, barva
  do alfy) se rozdělí na vodorovné pruhy výstupu (nejméně 64 řádků) se vstupem přesahujícím o `filterReach`. Filtry podle
  celé oblasti (zkroucení, polární souřadnice, mozaika, posun, průměr, radiální rozostření), mraky a šum (posloupnost
  náhodných čísel) se nedělí.
- core/compute.ts: skupina workerů (počet jader − 1, nejvýš 6). Úkol nad 1 Mpx se rozdělí do pruhů a pošle všem workerům
  najednou, výsledky se složí do kopie vstupu; jinak jeden worker jako dřív. Pravidla zůstala: platí jen nejnovější
  požadavek, rozpracovaný výpočet se po 100 ms přeruší (ukončí se celá skupina), bez workerů se počítá na hlavním vlákně.
  Měřeno na 4000 × 3000 (16 jader): Gauss 8 px 857 → 462 ms, medián 3 px 1573 → 574 ms, maska rozostření 1208 → 552 ms,
  výsledek se od výpočtu vcelku neliší o víc než 1 (průběžné svislé součty ve float32 začínají v pruhu jinde).
- core/selection/selectionJobs.ts + selectionWorker.ts + selectionCompute.ts: výběrový worker drží poslední obraz
  dokumentu (id podle instance `ImageData` z `samplePixels` – kopie se pošle jen po změně dokumentu, předáním bez dalšího
  kopírování) a jeho mapu hran (Sobel jen jednou); po minutě bez použití obraz uvolní. Požadavky: výplň (kouzelná hůlka),
  přichycení k hraně, livewire s přichycením cíle. Bez workeru stejný kód na hlavním vlákně; `idle()` čeká i na výběr.
- Kouzelná hůlka: výplň ve workeru s indikátorem „Vybírám…“ (u velkých obrázků), výsledek se zahodí po přepnutí záložky.
- Magnetické laso: první bod se ukáže hned a nahradí ho přichycený; livewire nejvýš jeden požadavek naráz (pohyb myši jen
  přepíše cíl, po odpovědi se spočítá k poslednímu cíli), odpověď ke změněné cestě (ruční kotva, Backspace) se zahodí
  a spočítá znovu; uzavření dopočítá spojnici na začátek na pozadí a nástroj je hned volný. `edgeMap` na hlavním vlákně
  odstraněna.
- Testy: pruhy = výpočet vcelku pro všechny dělitelné filtry (jen zanedbatelně hodnot s rozdílem > 1), co se nedělí,
  počet pruhů podle výšky; stav výběrového workeru = funkce hlavního vlákna (výplň, přichycení, livewire, zastaralý obraz,
  uvolnění), asynchronní API bez workeru; e2e rychlost a shoda pruhů (4000 × 3000), hůlka myší (i Shift = přidat),
  magnetické laso myší kolem obdélníku (přichycení na hrany, Enter).

## Verze 0.29 – Masky skupin, ořezová maska nad skupinou (hotovo)

- Maska skupiny v `layer.mask` záhlaví skupiny: plátno záhlaví zůstává 1 × 1 (žádná paměť navíc), maska má vlastní velikost
  (při vzniku velikost dokumentu) a polohu `group.x / y`. `addMask` u skupiny: odkrýt / skrýt vše, odkrýt / skrýt výběr,
  z průhlednosti složeného obsahu skupiny; záhlaví se přitom vrátí do počátku (jeden krok historie). `maskFromSelection` /
  `maskFromAlpha` jsou obecné (obdélník masky, zdrojové plátno).
- Skládání (render/composite.ts): skupina s aktivní maskou se skládá izolovaně a obsah se ořízne maskou (`destination-in`,
  mimo plátno masky skryto, jen ve výřezu skládání). `drawClipGroup` přijímá i skupinu jako základ – ořezané vrstvy se ořežou
  do složeného (a maskou oříznutého) obsahu skupiny, celek dostane krytí a režim skupiny.
- groups.ts: `clippingBase` / `isClippingBase` uznávají skupinu jako základ (skupina sama ořezaná být nemůže); Editor
  `canToggleClipping` / `toggleClippingOf` povolí ořez do skupiny pod vrstvou.
- Úpravy masky skupiny: `paintTarget` (štětec, guma, plechovka, přechod, obrys…), `sessionTarget` (filtry a úpravy obrazu),
  akce filtrů / úprav povolené při cíli „maska skupiny“; *Použít masku* jen u vrstev s pixely.
- Posun: `movableLayers` bere i záhlaví skupin s maskou, takže Přesun, šipky, zarovnání a rozmístění posouvají masku spolu
  s obsahem. Operace s dokumentem (`mapLayers`) přepočítají masku skupiny jako plátno vrstvy (velikost obrazu i plátna,
  oříznutí, otočení o 90° i libovolně, převrácení). *Sloučit skupinu* masku použije, *Duplikovat skupinu* ji zkopíruje.
- Panel Vrstvy: náhled masky i u řádku skupiny (klik = upravovat masku, Shift = zapnout / vypnout, Ctrl = výběr z masky,
  pravé tlačítko = menu masky); geometrie náhledu podle rozměrů masky; název skupiny-základu podtržený.
- Projekt: maska skupiny s rozměry (`mask.width / height`), verze formátu beze změny. PSD: maska skupiny při čtení přes celé
  plátno (barva mimo obdélník podle PSD), při zápisu s barvou mimo masku 0; ořezaná skupina z PSD se ohlásí.
- Testy: základ ořezové masky ve skupině / nad skupinou; e2e maska skupiny ze skrytého výběru (pixely v mezipaměti i výpočtu
  od nuly), vypnutí, posun se skupinou, ořez zelené vrstvy do skupiny, štětec do masky skupiny myší, povolený filtr,
  projekt a PSD tam a zpět, otočení dokumentu, Sloučit skupinu a zpět, náhled v panelu.

## Verze 0.30 – Mezipaměť složení uvnitř skupin a menší přeskládání (hotovo)

- groups.ts: `expandPassThrough` – průchozí skupiny (viditelné, 100 %, Normální, bez masky) se pro dělení složení
  rekurzivně nahradí svým obsahem; kreslí se stejně (`drawNodes` je u průchozí skupiny kreslí přímo do okolí). Nerozvine
  se skupina, která je základem ořezové masky, ani skupina, jejíž spodní vrstva je ořezaná (ořez by se napojil jinam).
- CompositeCache: dělí rozvinutý seznam, takže při úpravě vrstvy uvnitř skupiny se „pod“ a „nad“ předskládají i ze
  sourozenců ve skupině a střed je jen vrstva (ořezová skupina). Klíč struktury zahrnuje i viditelnost a masku skupin
  (mění rozvinutí).
- Změna vlastností ve středu (krytí, režim, posun, maska, nový obsah vrstvy bez výřezu): přeskládá se jen sjednocení
  rozsahu středu před změnou (`midExtent` z posledního skládání) a po ní – vrstvy včetně přesahu stylů, vrstva úprav =
  celý dokument; výřez oříznutý na dokument (mimo něj nic). Renderer pak i zmenšenou kopii obrazu obnoví jen ve výřezu.
- Testy: rozvinutí (vnořené, krytí, režim, maska, skrytí, ořezová maska nad skupinou i uvnitř); e2e 120 náhodných operací
  (tah, krytí, posun, masky vrstev a skupin, ořez, skrytí a krytí skupiny, režim, zpět) – mezipaměť = výpočet od nuly
  (odchylka nejvýš 1); dokument 4000 × 3000 s 21 vrstvami ve skupině: střed = 1 vrstva, posun malé vrstvy přeskládá
  325 × 200 px a krytí 300 × 200 px místo celé skupiny přes celých 12 Mpx.

## Verze 0.31 – Tok, airbrush, tlak pera, vyhlazení tahu, náhled zdroje razítka (hotovo)

- CanvasView: tlak z `PointerEvent.pressure` jen u pera (`pointerType === 'pen'`), myš a dotyk mají 1.
- paint/dabs.ts: `placeDabs` rozmístí otisky se stálým rozestupem přes více úseků (zbytek přechází do dalšího úseku, tlak
  se interpoluje), `smoothTowards` posune bod k cíli o (1 − vyhlazení · 0,9).
- BrushTool: s tokem pod 100 %, airbrushem nebo tlakem kreslí otisky (kruh, rozestup 10 % průměru) do vrstvy tahu s
  krytím = tok, takže se přejetím sčítají až do krytí štětce (to se uplatní při skládání tahu jako dřív). Airbrush přidává
  otisk v místě kurzoru každých 50 ms. Tlak → velikost zmenší poloměr otisku; tlak → krytí kreslí do zvláštního plátna
  stropu šedou = tlak (`lighten`, tedy maximum) a alfa tahu se jím ve výřezu vynásobí – přejetí stejného místa krytí
  nezvýší. Bez těchto voleb zůstává původní kreslení čarou (i Tužka, která tok ani airbrush nemá).
- Vyhlazení: kreslený bod se táhne za kurzorem, po puštění tah dojede do posledního bodu.
- StampTool: *Náhled zdroje* (výchozí zapnuto) – v kruhu štětce se vykreslí zvětšený výřez zdroje se stejným posunem, jaký
  by měl příští tah (zarovnaný = posun z minulého tahu, jinak ze zdrojového bodu); vzorek „aktuální vrstva“ bere plátno
  vrstvy, ostatní složení vrstev (mezipaměť podle verze dokumentu). Platí i pro retušovací štětec, ne v režimu masky.
- Testy: rozmístění otisků přes úseky, interpolace tlaku, vyhlazení; e2e: výchozí tah beze změny, tok 30 % sčítá,
  tlak 0,3 → tah 6 px místo 20, tlak 0,5 → krytí 50 % i po přejetí, airbrush za 0,8 s ztmaví bod z 10 % na 84 %,
  razítko nakreslí to, co ukázal náhled.

## Verze 0.32 – Tvar a dynamika štětce, panel Štětec, Definovat štětec (hotovo)

- paint/brushTip.ts: `BrushTip` (tvar z obrázku nebo kulatý s tvrdostí, úhel, kulatost, rozestup; kolísání velikosti
  s nejmenším průměrem, úhlu, kulatosti, úhel podle směru tahu; rozptyl jednou nebo oběma osami, počet a jeho kolísání;
  kolísání krytí a toku), `normalizeTip` (uložené hodnoty, meze), `tipDabs` – z bodu tahu udělá otisky (měřítko z tlaku
  a kolísání, natočení, posun kolmo / podél směru tahu, tok a strop krytí), generátor náhody se předává (v testech
  a náhledu se semínkem). `dabSpacing` měří rozestup od kratší osy otisku (úzká kaligrafická špička nemá zubatý okraj),
  `tipReach` = dosah otisku pro obdélník překreslení (tvar z obrázku × √2, rozptyl). Registr tvarů: vestavěné čtverec,
  hvězda a křída (rastrované s převzorkováním), `tipShapeFromImage` – krytí = (255 − jas) × alfa, ořez na kresbu,
  zmenšení průměrováním na nejvýš 500 px.
- paint/brushDraw.ts: `createTipPaint` připraví špičku pro tah – ostrá kulatá = elipsa, měkká = radiální přechod
  v jednotkovém kruhu (průběh `softness`: plné krytí do tvrdosti, pak hladký pokles), tvar = obarvený obrázek zmenšený
  na průměr; otisk se kreslí s transformací (posun, natočení, měřítko × kulatost). Strop krytí: elipsa, u tvaru jeho
  obrys v šedé (64 úrovní, kešované). Náhled špičky a esovitý náhled tahu pro panel.
- BrushTool: špička se bere z `editor.brushTip` na začátku tahu; tah z otisků i při jiné než výchozí špičce (výchozí
  dál kreslí souvislou čarou), směr tahu se drží pro natočení a rozptyl, strop krytí i pro kolísání krytí. Tužka kreslí
  otisky na středy pixelů; ostrá (tvrdost 100 %, tvar z obrázku) se zbaví poloprůhledného okraje, měkká ne. Obrys
  kurzoru podle úhlu a kulatosti (tvar jako obdélník). V liště voleb náhled špičky (otevře panel) a *Tvrdost*.
- Editor: `brushTip` + `updateBrushTip` (událost `brushTip`), ukládá se do předvoleb hned při změně. Akce
  `window.brush` (F5), `brush.softer` / `brush.harder` (Shift+[ / ], po 25 %), `brush.reset`, `edit.defineBrush`.
- ui/BrushPanel.ts: záložka Štětec ve spodní skupině doku – mřížka špiček (kulatá tvrdá / měkká, tvary, vlastní
  se smazáním), oddíly Tvar špičky, Dynamika tvaru, Rozptyl, Přenos (posuvník + číslo, dvojklik = výchozí), náhled
  tahu přes šířku panelu.
- io/library.ts: vlastní tvary v knihovně jako PNG s alfou (`tips`), načtení při startu.
- Testy: výchozí špička, normalizace, tlak a kolísání velikosti s nejmenším průměrem, úhel / směr tahu / kulatost,
  rozptyl kolmo i oběma osami, počet, kolísání krytí a toku, rozestup, průběh měkkosti, generátor se semínkem,
  tvar z obrazu (tmavé kreslí, ořez, zmenšení), registr. E2e: výchozí tah beze změny, měkká vs. tvrdá špička, kulatost
  a úhel, úhel podle směru tahu, rozptyl, tvar čtverec, kolísání krytí a velikosti, ostrá tužka jen plné pixely, měkká tužka souměrná kolem středu pixelu, guma
  s měkkou špičkou a zpět, měkká špička v masce, Shift+[ / ], F5 a panel (číslo, výběr tvaru), zapamatování po obnovení
  stránky, Definovat štětec (60 × 20 px, velikost 60) a jeho zachování po obnovení a smazání; regrese toku a tlaku z 0.31.

## Verze 0.33 – Špička a tlak u razítek a retuše, předvolby štětce (hotovo)

- paint/dabStroke.ts: `DabStroke` – stopa z otisků špičky vytažená ze štětce (rozestup, směr tahu, dynamika, tok,
  strop krytí pro tlak a kolísání krytí, tužka na středy pixelů); `output` = stopa × strop, `update(výřez)` ho obnoví
  po kreslení a ořezu výběrem, `reachRect` = dosah úseku. Používá ji štětec, guma, tužka i razítka.
- tools/tipParts.ts: sdílený náhled špičky + *Tvrdost* do lišty voleb a obrys špičky u kurzoru.
- StampTool (razítko, vzorkové razítko, retušovací a bodový retušovací štětec): bílá stopa z otisků špičky panelu
  Štětec, *Tok* (razítka), tlak pera na krytí a velikost; s výchozí špičkou, tokem 100 % a bez tlaku dál souvislá čára.
  Klonování, vzorek, maska i retušování berou výslednou stopu (měkký okraj = plynulé napojení).
- RetouchTool (rozostření, zostření, rozmazání, zesvětlení, ztmavení, houba): tlak pera řídí sílu (stopa drží nejsilnější
  otisk, takže slabší tlak efekt nezesílí; u rozmazání násobí sílu) a velikost (poloměr otisku). Tvrdost zůstává vlastní.
- paint/brushPresets.ts: předvolby = název, velikost a špička; 7 vestavěných (kulatý tvrdý / měkký, kaligrafický, sprej,
  hvězdičky, křída, lístky), vlastní v registru (normalizace, náhrada stejného id), `matchesPreset` pro zvýraznění.
  io/library.ts ukládá vlastní předvolby (`presets`), akce `brush.newPreset` (tlačítko + a nabídka panelu).
- BrushPanel: oddíl Předvolby (náhledy tahu 3 vedle sebe, smazání křížkem, + = nová z aktuálního nastavení).
- Testy: předvolby (platnost vestavěných, shoda, normalizace, náhrada, smazání, události). E2e: razítko s výchozí
  špičkou beze změny, měkká špička, tok (jeden otisk 30 %, tři 66 %), tlak krytí 50 % i po přejetí a tlak velikosti,
  tvar čtverec, vzorkové razítko s měkkou špičkou a tlakem, bodový i obyčejný retušovací štětec s měkkou špičkou,
  ztmavení s tlakem síly a velikosti, rozmazání s tlakem, předvolby v panelu (výběr, zvýraznění, nová, po obnovení
  stránky, smazání); regrese štětce z 0.31 a 0.32.

## Verze 0.34 – Barevná dynamika a textura štětce, plechovka se vzorkem (hotovo)

- color.ts: `rgbToHsb` / `hsbToRgb`.
- paint/brushTip.ts: nová pole špičky – barevná dynamika (`fgBgJitter`, `hueJitter` ±180° při 100 %, `saturationJitter`,
  `brightnessJitter`, `purity` −1..1, `colorPerTip`) a textura (`texture` = id vzorku, `textureScale`, `textureDepth`,
  `textureInvert`, `textureMode` násobit / odečíst); normalizace, `isPlainTip` je bere v úvahu. `dabColor` – náhodně
  mezi popředím a pozadím, posun v HSB, čistota; `textureLuminance` (průhledné = bílá) a `applyTexture`.
- paint/brushDraw.ts: `drawTipDab` umí jinou barvu než výchozí (ostrá elipsa = výplň, měkká = vlastní přechod, tvar
  z obrázku přebarvený v pomocném plátně).
- paint/dabStroke.ts: barvy `colors` (jen štětec a tužka na pixelech – ne guma, maska, automatické mazání ani razítka)
  pro každý otisk, nebo jedna náhodná barva celého tahu; textura ve výstupu stopy (`update`: alfa × strop × textura,
  dlaždice podle polohy v dokumentu `origin`). `drawStrokePreview` je teď tady a kreslí přes `DabStroke` (náhled ukazuje
  texturu i barvy).
- BrushPanel: oddíly Barevná dynamika a Textura (výběr vzorku dialogem, Žádná, měřítko, hloubka, invertovat, režim);
  s barevnou dynamikou náhled tahu v barvách popředí a pozadí.
- FillTool: *Výplň: Vzorek* s výběrem vzorku – dlaždice od počátku dokumentu; do masky ani se smazaným vzorkem ne
  (upozornění).
- Testy: HSB tam a zpět, barva otisku (popředí / pozadí, odstín, jas, sytost, čistota), normalizace nových polí,
  jas textury a ubrání krytí. E2e: odstín na každý otisk vs. jednou za tah, popředí / pozadí bez zelené složky,
  čistota, maska bez barevné dynamiky, textura šachovnice podle dokumentu (i na posunuté vrstvě), hloubka 0, razítko
  s texturou, plechovka se vzorkem a odmítnutí v masce, výběr textury v panelu; regrese 0.31–0.33.

## Verze 0.35 – Panely Znak a Odstavec, odstavcový text (hotovo)

- core/text.ts: `TextData` má nová nepovinná pole (starší projekty a PSD je nemusí mít, `textProps` doplní výchozí) –
  `tracking` (‰ velikosti), `caps`, `underline`, `strikethrough`, `indentLeft / Right / First`, `spaceBefore / After`,
  `box` (rámeček odstavcového textu); zarovnání `justify`. Nové rozložení `layoutText`: odstavce podle Enter,
  u rámečku hladové zalamování po slovech (`wrapParagraph`, dlouhé slovo po znacích, mezery na konci řádku se
  nepočítají), odsazení, mezery mezi odstavci, zarovnání zapečené do řádků, do bloku = mezera navíc za každou mezerou
  (kromě posledního řádku odstavce), řádky mimo výšku rámečku skryté (`overflow`). Řádky nesou polohy hranic znaků
  → `caretPosition` a `indexAtPoint`. Verzálky po znacích (`displayText` – indexy zůstanou). Prostrkání přes
  `ctx.letterSpacing`, podtržení / přeškrtnutí jako obdélníky; odstavcový text drží levý horní roh rámečku.
- TextTool: tažení = odstavcový text (kratší než 8 px = bodový), úchyty rámečku (pravá a spodní hrana, roh; i nad
  textovým polem), značka přetečení. Textové pole jen přijímá vstup (neviditelný kurzor i výběr); kurzor (bliká)
  a výběr se kreslí podle rozložení editoru, klik / tažení / Shift / dvojklik nastavují výběr přes `indexAtPoint`.
  Posluchači `onChange` (lišta voleb, panel) místo jednoho callbacku; `applyOption` a `toggleBox` (převod bodový ↔
  odstavcový) veřejné. V liště voleb čtvrté zarovnání (do bloku) a tlačítko panelu.
- ui/TextPanel.ts: záložka Text ve spodní skupině doku (Okno → Znak / Odstavec, ikony Tt a ¶) – písmo, řez, barva,
  velikost, řádkování, prostrkání, verzálky / podtržení / přeškrtnutí; zarovnání, odsazení, mezery, převod a rozměry
  rámečku. Stejné chování jako lišta voleb (během psaní naživo, jinak krok historie aktivní vrstvy, jinak výchozí písmo).
  Záložky panelů se při nedostatku místa zúží.
- PSD: tracking, underline, strikethrough, fontCaps, justification (`justify-left`), startIndent / endIndent /
  firstLineIndent, spaceBefore / spaceAfter, rámečkový text (`shapeType: 'box'`, `boxBounds`, počátek = levý horní roh);
  kapitálky se ohlásí (zobrazí se jako verzálky).
- Testy: zalomení (slova, dlouhé slovo, mezery na konci), rámeček a přetečení, odsazení a mezery, do bloku, verzálky,
  kurzor na hranici zalomení a index z bodu, poloha odstavcového textu, PSD tam a zpět. E2e: bodový text, odstavcový
  tažením, klik do textu a psaní na místě kurzoru, úchyt rámečku (přeskládání), výběr tažením, panel z ikony v doku
  (prostrkání, do bloku, odsazení, podtržení, zpět), verzálky, převod bodový ↔ odstavcový, PSD a projekt tam a zpět.

## Verze 0.36 – Drobnosti a připravené ovládání (hotovo)

- Výběrové nástroje: tlačítko *Upřesnit okraj…* v liště napojené na `select.refineEdge`.
- Guma: `eraserMode` Štětec / Tužka (jako tužka – středy pixelů, bez vyhlazení) / Blok (čtverec 16 px obrazovky
  = `16 / zoom` px dokumentu, plné krytí, po celé dráze po 1 px, kurzor čtverec).
- Lupa: výchozí směr v liště (`zoomOut`, kurzor zoom-in / zoom-out), Ruka a Lupa s *Všechny dokumenty* –
  `Editor.syncViewToAll` dá ostatním záložkám stejný zoom a stejné relativní místo uprostřed okna.
- Přesun: *Automatický výběr* (nebo Ctrl+klik) – `layerAt` = nejvyšší viditelná vrstva s neprůhledným pixelem (i maska),
  volba Skupina = nejvyšší skupina; *Transformační úchyty* – rámeček jako u volné transformace (plátno vrstvy / výběr),
  tažení úchytu spustí `TransformTool.begin` a předá mu stisk; *Vzdálenosti* – `distancesTo` (core/align.ts) k obsahu
  okolních vrstev a okrajům dokumentu, kreslené během tažení; *Uložit vybrané vrstvy* (`exportLayers` – vrstva / skupina
  se styly a maskou oříznutá na obsah, PNG nebo ZIP); *Další možnosti zarovnání* (`Editor.alignTo`: auto / plátno /
  klíčový objekt) a *Uspořádat do mřížky* (`gridOffsets`: ⌈√n⌉ sloupců, buňka podle největší vrstvy, mezera 10 %).
- Vrstvy: nové vlastnosti `color` (barevný štítek, `LAYER_COLORS`) a `linkGroup` (propojení). `movableSelection`
  bere i propojené vrstvy (`linkedRoots`), `toggleLink` propojí vybrané / zruší propojení. Projekt (bez změny verze)
  a PSD (`layerColor`, `linkGroup` – barvy navíc se mapují na nejbližší).
- Panel Vrstvy: podbarvená buňka oka podle štítku, ikona řetězu u propojených, tlačítko Propojit; nabídka ≡ – filtr
  (druh + název, řádky bez odsazení), dialog zámků, tři velikosti náhledů (CSS proměnné `--thumb-w/h`, `--row-h`),
  náhledy podle vrstvy (obsah vrstvy, mezipaměť podle `pixelVersion`) / dokumentu; nastavení v předvolbách.
  Šachovnice v náhledu oříznutá na obdélník náhledu.
- core/snapshot.ts: snímky historie – `copyContent` (hluboká kopie vrstev se stejnými id, text, výplň, masky, styly),
  `RestoreSnapshotCommand` vymění celý obsah dokumentu (rozměry, vrstvy, výběr, vodítka, řezy) jako krok historie;
  snímky patří záložce (`DocSession.snapshots`). Panel Historie: snímky nad kroky (klik, dvojklik = přejmenovat, ×).
  `duplicateDocument` – kopie s novými id (rodiče přemapované) nebo jen sloučený obraz (Obraz → Duplikovat…).
- io/swatches.ts: vzorník v prohlížeči, čtení ACO (verze 1 a 2 se jmény; RGB, HSB, CMYK, Lab, šedá), ASE (RGB, CMYK,
  Gray, LAB) a GPL; Lab (D50) → sRGB. Panel Vzorník: + na konci, smazání pravým tlačítkem, nabídka (přidat, načíst –
  přidat / nahradit, obnovit výchozí).
- Další → O aplikaci (`APP_VERSION`). Build: limit varování velikosti balíku 800 kB (hlavní balík ~500 kB).
- Testy: mřížka, vzdálenosti, vzorníky (GPL, ACO 1+2, ASE, CMYK, Lab), štítky z PSD. E2e: Upřesnit okraj z lišty,
  Lupa oddálit, všechny dokumenty, guma Tužka / Blok, automatický výběr (vrstva, skupina, Ctrl+klik, vypnuto),
  úchyty → volná transformace a zpět, vzdálenosti, zarovnání k plátnu / klíčovému objektu, mřížka, uložení vrstev
  (PNG, ZIP), propojení (posun obou, odznak, zrušení), štítky a propojení v PSD a projektu, filtr vrstev, náhledy,
  dialog zámků, snímek (obnovení, zpět, znovu, nedotčený snímek), vzorník (přidat, smazat, GPL, nahradit), duplikát
  (nezávislý, nové id, jen sloučené), O aplikaci; regrese 0.31–0.35.

## Verze 0.37 – Režimy prolnutí a Možnosti prolnutí (hotovo)

- core/blend.ts: výpočet po pixelech nad nenásobenými RGBA daty podle W3C Compositing (αo = αs + αb·(1 − αs), barva
  z Cs, B(Cb, Cs) a Cb podle αs a αb) pro všechny režimy – oddělitelné přes tabulky 256 × 256 (počítají se při prvním
  použití), neoddělitelné (odstín, sytost, barva, světlost, tmavší / světlejší barva = celá barva podle součtu kanálů)
  přímo. Nové režimy: Rozpustit (pixel celý / vůbec s pravděpodobností krytí, šum podle polohy ve zdroji – stálý vzor),
  Lineární ztmavení / zesvětlení, Tmavší / Světlejší barva, Jasné / Lineární / Kolíkové světlo, Tvrdé míchání (Cb + Cs ≥ 255),
  Odečíst, Dělit. `BlendMode` + `BLEND_MODES` (27 režimů, skupiny jako Photoshop) a `PASS_THROUGH`.
- render/blendDraw.ts: `blendDraw(ctx, zdroj, x, y, režim, { clip, blending, src })` = drawImage s režimem a krytím
  `globalAlpha`; režimy canvasu přes `globalCompositeOperation`, ostatní getImageData → `blendPixels` → putImageData jen ve
  výřezu (zdroj ∩ plátno ∩ `clip` – oříznutí kontextu getImageData nezná). Použité ve skládání vrstev, skupin a ořezových
  masek, ve stylech vrstvy (vnitřní efekty přes pomocné plátno, stín / záře / vnější úkos), u vrstvy úprav, štětce, razítek,
  plechovky, přechodu; *Zeslabit* počítá přímo `blendPixels`.
- Průchod: skupina má explicitní režim `pass-through` (nová skupina ho dostane v konstruktoru, u vrstvy se změní
  na Normální); Normální skupina je izolovaná. Průchod se 100 % bez masky kreslí potomky přímo, s krytím / maskou do kopie
  podkladu a pak podklad·(1 − k) + složení·k (destination-out + lighter, k = krytí × maska). `expandPassThrough` rozvíjí jen
  Průchod (a ne se mělkým vykrojením uvnitř), `overSafe` bere Průchod podle potomků. Projekt verze 4: starší skupina
  Normální 100 % bez (zapnuté) masky se načte jako Průchod (vykreslí se stejně jako dřív). PSD: `pass through` ↔ Průchod,
  všechny režimy přesně (3D režimy → Normální s hlášením).
- Možnosti prolnutí (`Layer.blending`, null = výchozí; `normalizeBlending` hlídá pořadí jezdců): kanály R / G / B (vypnutý
  kanál zůstane z podkladu), Prolnout, pokud (šedá = 0,299 R + 0,587 G + 0,114 B, R, G, B; rozsah [černá, černá, bílá, bílá]
  pro tuto a podkladovou vrstvu, mezi rozdělenými jezdci lineárně – váha násobí alfu zdroje) – platí pro obsah + tah vrstvy,
  izolovanou skupinu, celou ořezovou masku (podle základu) i vrstvu úprav. Vykrojení (`knockOut` v composite.ts): tvar vrstvy
  (pixely × maska × krytí) nahradí podklad podkladem vykrojení – mělké = snímek na začátku průchozí skupiny (`knockScope`,
  u izolované skupiny a v kořeni průhlednost), hluboké = průhlednost; obsah se pak kreslí s krytím výplně.
  Mezipaměť složení: vrstva s možnostmi prolnutí není „přes“ (úsek nad aktivní vrstvou se nepředskládá), klíč struktury je zná.
- Dialog *Možnosti prolnutí…* (app/blendingOptions.ts; kontextové menu, nabídka panelu Vrstvy, Vrstva → Styl vrstvy):
  režim (u skupiny i Průchod), krytí, krytí výplně, kanály, vykrojení, Prolnout, pokud s výběrem kanálu a dvěma jezdci
  (ui/blendRange.ts – poloviny trojúhelníku, Alt + tažení rozdělí podle směru, rozdělené se táhnou samostatně, dvojklik =
  celý rozsah). Náhled naživo, OK = jeden krok, Zrušit vrátí. Panel Vrstvy: Průchod v nabídce režimu jen u skupiny.
- PSD: `blendingRanges` (šedá + R, G, B), `channelBlendingRestrictions`, `knockout` (ag-psd zná jen zapnuto → hluboké
  se otevře jako mělké, vykrojení skupiny se nepoužije).
- Testy: vzorce nových režimů a režimů canvasu, skládání přes průhlednost, tmavší / světlejší barva, světlost / barva,
  Rozpustit (podíl, stálý vzor), váha rozsahu, Prolnout, pokud (tato / podkladová, i s jiným režimem), kanály, normalizace;
  PSD převody (režimy, Průchod, možnosti prolnutí tam a zpět); rozvinutí průchozích skupin. E2e: 11 režimů = vzorec,
  Průchod / izolovaná / Průchod 50 %, Prolnout, pokud, vykrojení mělké (průchozí i izolovaná skupina) a hluboké, mezipaměť
  složení = celé složení, PSD a projekt tam a zpět, převod skupin projektu verze 3, režim z panelu (historie), dialog (jezdce
  i s Alt, náhled, OK = krok, zpět, Zrušit), Průchod u nové skupiny a v panelu, štětec v režimu Odečíst, překrytí barvou
  a stín v nových režimech, vrstva úprav s Prolnout, pokud, ořezaná vrstva v režimu Dělit. Výkon: 2000 × 2000 px
  v režimu po pixelech ~170 ms.

## Verze 0.38 – Kanály, alfa kanály, uložení výběru, rychlá maska (hotovo)

- core/channels.ts: `AlphaChannel extends Layer` – zástupná vrstva (skupina 1 × 1 px), jejíž maska je plátno kanálu
  velikosti dokumentu (hodnota v alfě, jako maska skupiny). Díky tomu všechno, co umí kreslit do masky (štětec, guma,
  plechovka, přechod, razítka, retuš, filtry, úpravy obrazu, `PaintCommand`, `SetMaskCommand`, filterSession), funguje
  i na kanálu beze změny. Volby `overlayColor`, `overlayOpacity`, `selectedAreas` (jen u rychlé masky – data se při změně
  obrátí, aby výběr zůstal), `quick` = rychlá maska. Pomocné funkce: hodnoty kanálu přes dokument, plátno z hodnot, výběr
  z kanálu / hodnoty z výběru, `combineValues` (nahradit / přidat = max / odečíst = a·(1 − b) / průnik = min),
  `colorChannelValues` (R / G / B / jas × alfa), `nextChannelName`, `maskLabelSuffix` (popis kroku „(kanál)“ /
  „(rychlá maska)“).
- ImageDocument: `channels`, `getChannel`, `getTarget` (vrstva nebo kanál – příkazy pixelů a masek hledají cíl přes ni),
  `quickMask`, `insertChannel` / `removeChannel` / `setChannels`; změny `channels` (seznam, volby) a `channelPixels`
  (výřez) – složení vrstev ani panel Vrstvy je nepřepočítávají. `captureState` / `applyState` a `mapLayers` v imageOps
  (velikost obrazu, plátna, otočení, převrácení, oříznutí) zahrnují kanály; `Editor.applyDocState` je pak srovná na celé
  plátno v (0, 0) (mimo dokument je kanál černý). Snímky historie a *Duplikovat* kanály kopírují (duplikát bez rychlé masky).
- commands/channelCommands.ts: `AddChannelCommand`, `RemoveChannelCommand`, `ChannelPropsCommand` (název, barva, krytí,
  význam barvy).
- Editor: stav zobrazení `channelView` za dokument (`colors` = zobrazené barevné kanály, `target` = upravovaný alfa
  kanál). `setChannelTarget(id)` zobrazí jen ten kanál (šedě, barevné vypne), `null` = zpět na RGB a skryje ostatní alfa
  kanály; nová rychlá maska se stane cílem automaticky, výběr vrstvy cíl (kromě rychlé masky) zruší, maska vrstvy
  a kanál se vylučují. `paintTarget` a `sessionTarget` (pixelSession) vracejí kanál jako cíl typu `mask`; `canAdjust`
  a `canFilter` kanál povolí. Zobrazení jednoho barevného kanálu je jen pohled – kreslí se dál do celé vrstvy.
- render/channelView.ts: obraz pro zobrazení počítaný ze složení vrstev v ohraničení změn (z mezipaměti složení
  a změn kanálů) – výchozí stav vrací přímo složení (žádná režie). Jeden barevný kanál = šedě (přes bílou), dva = barevně
  bez skrytého, bez barevných = první viditelný alfa kanál šedě; ostatní viditelné kanály = překryv barvou kanálu
  s krytím (255 − v)/255 × krytí (černá = barva, jako maskované oblasti ve Photoshopu).
- ui/ChannelsPanel.ts (náhrada atrapy): řádky RGB, R, G, B (náhledy ze složení), alfa kanály a rychlá maska
  (kurzíva), oka, zkratky Ctrl+2…5 (akce `channel.show.*`), klik / Shift+klik, Ctrl(+Shift/Alt)+klik = výběr, dvojklik
  na název = přejmenování, na náhled = Možnosti kanálu, přetažení řádku na Nový / Koš, patička (Načíst výběr, Uložit
  výběr, Nový, Smazat), nabídka ≡ panelu. Náhledy se překreslují nejvýš jednou za snímek (rafThrottle).
- app/channelActions.ts: Nový / Duplikovat (i barevný kanál) / Smazat kanál, Možnosti kanálu, Načíst výběr (zdroj:
  alfa kanál, průhlednost nebo maska aktivní vrstvy, R / G / B / RGB z panelu; invertovat; operace s výběrem), Uložit výběr
  (nový kanál s názvem nebo existující s operací – jeden krok historie). Rychlá maska (`Q`, tlačítko v nástrojích – klik
  = přepnout, dvojklik = možnosti): vstup = `MacroCommand` [přidat kanál z výběru (bez výběru celý bílý), zrušit výběr],
  výstup = [výběr z kanálu, odebrat kanál]; obojí jde vrátit. Možnosti rychlé masky (barva, krytí, Maskované / Vybrané
  oblasti) se ukládají v předvolbách (`preferences.quickMask`).
- Projekt: `channels` v manifestu (název, volby, `quick`) + `channels/N.png` (hodnota v alfě); verze formátu zůstává 4
  (pole je volitelné). PSD (io/psdChannels.ts): ag-psd alfa kanály přeskakuje a zapisovat je neumí – při čtení najdeme
  sekci sloučeného obrazu (hlavička → barevná data → zdroje → vrstvy a masky; záporný počet vrstev = průhlednost
  jako 4. kanál), dekódujeme kanály za barevnými (+ průhledností) z RLE (PackBits) nebo raw; názvy z `alphaChannelNames`,
  barva / krytí / význam z `alphaChannelDisplayInfo` (přímá barva → alfa kanál s hlášením). Při ukládání zapíše ag-psd
  názvy a zobrazení do zdrojů a my za sloučený obraz připíšeme RLE data (tabulka délek řádků se vloží za stávající,
  opraví se počet kanálů v hlavičce). Rychlá maska se do PSD neukládá. Jen 8bitové RGB PSD (ne PSB).
- Testy: kombinace hodnot, barevné kanály, název kanálu, PackBits tam a zpět, připsání a přečtení alfa kanálů v PSD
  z ag-psd (neprůhledné i s průhledností – ag-psd soubor dál čte stejně), nepodporovaný soubor. E2e: panel (řádky,
  zkratky), nový kanál, štětec do kanálu (vrstva beze změny, popis kroku), Invertovat na kanálu, Gaussovo rozostření
  na kanálu, Ctrl+klik, zobrazení R (šedě), Uložit výběr (nový / odečíst od kanálu), Načíst výběr (invertovat + průnik),
  Možnosti kanálu + zpět, rychlá maska (Q, kreslení, výstup, zpět, tlačítko, Vybrané oblasti), otočení dokumentu
  s kanály, smazání + snímek, projekt a PSD tam a zpět (data, názvy, barvy, krytí).

## Verze 0.39 – Zkosit, zkreslit, perspektiva; perspektivní oříznutí (hotovo)

- core/transform/perspective.ts (čisté, bez DOM): homografie `squareToQuad` (Heckbert; rovnoběžník = afinní matice),
  `rectToQuad`, `quadToQuad`, `multiply`, `invert`, `project`; `isParallelogram`, `isConvexQuad`, `polygonArea`,
  `pointInPolygon`; `warpImage` – projektivní převzorkování po řádcích (čitatelé i jmenovatel lineární v x, stačí
  přičítat), bilineárně s předem vynásobenou alfou (měkké okraje, mimo zdroj průhledno) nebo nejbližší soused (náhled);
  `orderQuad` (rohy zadané klikáním v libovolném pořadí → pořadí čtyřúhelníku), `autoCropSize` (delší z protějších stran).
- geometry.ts: `Transform.quad` – volitelné rohy rámečku (pořadí rámečku, ne zdroje; převrácení dál platí, `sourceQuad`
  vrací rohy zdroje). Bez `quad` vše jako dřív (cx, cy, w, h, angle). S `quad` platí rohy, (cx, cy) je střed otáčení
  a w / h / angle jmenovité hodnoty pro pole v liště. `corners`, `handlePosition` (strana = průměr dvou rohů),
  `containsPoint` a `drawBox` / `hitTestBox` tak fungují pro oba druhy. `dragDistort(start, úchyt, posun, režim,
  souměrně)`: zkreslit (roh volně, strana oba rohy), zkosit (strana podél sebe, roh podél sousední strany s větším
  průmětem), perspektiva (roh podél sousední strany a sousední roh zrcadlově, strana = zkosení), Alt = protější
  roh / strana opačně; nekonvexní výsledek se zahodí. `moveTransform`, `scaleTransform` (kolem bodu v osách rámečku),
  `rotateTransformTo`, `dragHandle` u zkresleného rámečku = měřítko od protějšího úchytu; `sameTransform`.
- render.ts: `renderTransformed` s `quad` → `renderQuad`: rovnoběžník (zkosení) přes `setTransform` Canvas 2D, jinak
  `warpImage`; silně zmenšovaný zdroj se nejdřív zmenší (`drawImage` high), pixely zdroje se drží ve WeakMap (během
  tažení se nemění). `warpCanvas` pro perspektivní oříznutí.
- TransformSession: `apply(t, preview)` – během tažení projektivní náhled nejbližším sousedem, po puštění a před
  zápisem do historie plná kvalita; `commit` vrací, jestli se něco změnilo; `matrix` = homografie rohů zdroje → nové
  rohy (v souřadnicích dokumentu). Oprava: obrys výběru se při transformaci vybraných pixelů ořízne na rámeček pixelů
  (dřív se výběr větší než vrstva „smáčkl“ do rámečku).
- TransformTool: `begin(selectionOnly, mode)` (v rozpracované transformaci jen přepne režim), výběr *Režim* v liště
  (Volná transformace / Zkosit / Zkreslit / Perspektiva), modifikátory jako Photoshop (Ctrl = zkreslit, Ctrl+Shift
  strana = zkosit, Ctrl+Alt = souměrně, Ctrl+Shift+Alt roh = perspektiva), pole X / Y / Š / V / úhel fungují
  i u zkresleného rámečku. Akce `transform.skew` / `distort` / `perspective` (Úpravy → Transformovat).
- Transformovat znovu (`edit.transformAgain`, Ctrl+Shift+T): `Editor.lastTransform` = homografie poslední potvrzené
  transformace (volná, zkosit…, otočit / převrátit z menu) + zda šlo o obrys výběru; zopakování zobrazí rohy nového
  rámečku stejnou maticí (rámeček přes „horizont“ perspektivy se odmítne).
- tools/PerspectiveCropTool.ts (náhrada atrapy): obdélník tažením nebo 4 kliknutí, úchyty rohů a stran, posun
  uvnitř, přichytávání rohů, ztmavení okolí, mřížka v perspektivě, Š / V (prázdné = automaticky) a prohození.
  `perspectiveCropDocument` (imageOps): všechny vrstvy, masky a alfa kanály přes `mapLayers` → `warpCanvas` do
  obdélníku výsledku, plátno vrstvy jen v ohraničení jejího obrazu (když vrstva nepřesahuje horizont), výběr / vodítka /
  řezy se zruší; jeden `DocStateCommand` „Perspektivní oříznutí“.
- Testy: homografie (rohy, afinní případ, inverze, čtyřúhelník → čtyřúhelník), konvexnost, převzorkování (identita
  bilineárně i nejbližším sousedem, měkký okraj), zkosit / zkreslit / perspektiva / souměrně / nekonvexní, posun,
  měřítko a otočení zkresleného rámečku, převrácení, pořadí kliknutých rohů, velikost výsledku. E2e: Perspektiva
  z menu (lichoběžník, plná kvalita po puštění, krok, zpět), Ctrl+roh = zkreslit, Esc, Zkosit, Transformovat znovu
  (30° + 30°), zkreslení vybraných pixelů s výběrem, perspektivní oříznutí klikáním (rozměr, obsah vyplní výsledek,
  zpět) i tažením s Š / V. Výkon: perspektiva vrstvy 2000 × 2000 px ~60 ms náhled, ~110 ms plná kvalita.

## Verze 0.40 – Deformace, referenční bod, menu transformace (hotovo)

- core/transform/warp.ts (čisté, bez DOM): `Warp` = styl (`custom` + 15 předvoleb jako Photoshop), ohyb, zkreslení
  H / V (−1..1), orientace a u vlastní deformace `mesh` – 16 řídicích bodů bikubické Bézierovy plochy v dokumentu
  (po řádcích, v pořadí zdroje). `bezierPoint`; `fitMesh` – síť proložená zobrazením v bodech mřížky 4 × 4 (inverze
  Bernsteinovy matice, předpočítaná Gaussovou eliminací) – převod předvolby na vlastní i výchozí síť ve tvaru rámečku
  (afinní rámeček přesně, perspektivní v 16 bodech). `dragSurface` – tažení plochy v (u, v): body se posunou úměrně
  vlivu Bᵢ(u)·Bⱼ(v) / Σ B², takže bod pod kurzorem jde přesně s ním; `moveMeshCorner` (roh + 2 úchyty + vnitřní bod).
  `presetPoint` – předvolby jako funkce v normovaných souřadnicích rámečku (oblouk = soustředné oblouky v poměru stran
  s omezením poloměru, zkroucení v poměru stran; ostatní polynomy / sinusy), `presetWarpPoint` přidá orientaci
  a zkreslení H / V. `warpFunction(t)` – zobrazení zdroje (u, v) → dokument: vlastní síť, nebo předvolba vůči rámečku
  (`rectToQuad` rohů rámečku, s převrácením). `inverseWarp` (nejbližší vzorek 25 × 25 + Newton s numerickým Jakobiánem)
  pro zásah do plochy. `warpRender` – plocha rozdělená na buňky ~6 px (náhled 12 px, max. 256 × 256), každá na dva
  afinní trojúhelníky; rasterizace s přírůstkovými barycentrickými souřadnicemi a rozsahem řádku z hran, vzorek
  `sampleInto` (vytaženo z `warpImage`, sdílené). Plocha se o ~1,5 px protáhne za okraj (polynom i předvolby platí i tam)
  – vzorky mimo zdroj jsou průhledné, okraj vyjde vyhlazený bez zvláštního průchodu. Přeložení plochy: později kreslený
  trojúhelník vyhraje.
- geometry.ts: `Transform.warp` a `Transform.ref` (referenční bod). `mapPoints` – posun, měřítko i otočení zobrazí stejně
  střed, rohy, vlastní síť i referenční bod; `rotateTransformTo` a `dragRotate` otáčí kolem `pivot(t)` (referenční bod,
  jinak střed), Alt při změně velikosti od něj; `dragDistort` přenese síť a referenční bod homografií starých rohů na nové;
  `sameTransform` porovná i deformaci.
- render.ts: `renderTransformed` s `warp` → `renderWarp`; náhled plochy nad 1 Mpx se spočítá zmenšený a roztáhne.
  TransformSession: náhled v rychlé kvalitě i u deformace; `matrix` je u deformace null (Transformovat znovu ji neopakuje,
  zůstane předchozí transformace).
- TransformTool: režim `warp` (výběr *Režim*, akce `transform.warp`, Úpravy → Transformovat → Deformace). Při vstupu
  vznikne vlastní síť ve tvaru rámečku. Zásah: úchyt ohybu (kosočtverec, u předvolby), úchyty a rohy sítě, plocha
  (`inverseWarp`); tah plochy nebo rohu u předvolby ji převede na vlastní. Lišta se při změně režimu sestaví znovu
  (`Editor.refreshToolOptions`); v režimu deformace styl, orientace, ohyb / H / V (u Vlastní vypnuté). Překryv: mřížka
  plochy (okraje a třetiny, mimo režim deformace slabě), úchyty jako ve Photoshopu. Referenční bod: kroužek s křížkem
  (tažení s přichycením) a mřížka 3 × 3 v liště (`handlePosition` rámečku, střed = bez bodu). `quick` – otočení o 90° /
  180° kolem referenčního bodu a převrácení (u vlastní sítě se zrcadlí pořadí bodů) uvnitř rozpracované transformace.
- Kontextové menu nástroje: `Tool.contextMenu?(p)` → CanvasView na pravé tlačítko zavolá `showContextMenu`. Transformace
  nabízí režimy (zaškrtnutý aktuální – `isChecked`) a otočit / převrátit; akce `transform.cw` … `flipV` v rozpracované
  transformaci volají `quick`, jinak `Editor.transformQuick` jako dřív.
- PSD: deformace běžných vrstev je v PSD už v pixelech; parametry `warp` mají jen inteligentní objekty a text (0.45, 0.51).
- Testy: proložení sítě (afinní přesně, 16 bodů nelineární plochy), tažení plochy, roh sítě, inverze, předvolby (nulový
  ohyb = identita, oblouk, svislá orientace, vztah k rámečku), transformace sítě s rámečkem (posun, měřítko, otočení,
  zkreslení), otočení kolem referenčního bodu, vykreslení identické sítě (pixely + vyhlazený přesah). E2e: tah plochy
  (krok, zpět), roh sítě, předvolba Oblouk (ohyb ±, převod na Vlastní tažením), referenční bod mřížkou i tažením
  + otočení, kontextové menu (převrácení v rozpracované transformaci, přepnutí na Deformaci, jeden krok), deformace
  výběru. Výkon (2000 × 2000 px): náhled ~65 ms, plná kvalita ~280 ms (jen po puštění).

## Verze 0.41 – Cesty a pero, panel Cesty (hotovo)

- core/paths/path.ts (čisté, bez DOM): `PathPoint` (kotva, vstupní / výstupní úchyt, `smooth`, `auto` = úchyty
  dopočítává Křivkové pero), `SubPath` (body, `closed`, `op` = začátek komponenty a její operace jako v PSD, chybí =
  patří k předchozí komponentě; `fillRule`), `VectorPath` (id, název, `kind` saved / work). Data jsou neměnná – každá
  úprava vrací novou cestu. Úseky jako kubické Bézierovy křivky (`segment`, `bezier`, `splitBezier` – de Casteljau),
  `insertPoint` (tvar se nezmění), `removePoint`, `flattenSubpath`, `nearestOnPath` (48 vzorků + půlení intervalu),
  `hitAnchor`, `pathBounds`, `mapPoint` / `mapSubpath` (transformace obrazu), `setHandle` (hladký bod otočí protější
  úchyt se zachováním délky, Alt bod zlomí), `symmetricHandles`, `retractHandles`, `curvatureHandles` (tečna od
  předchozího k dalšímu bodu, délky třetinou vzdáleností – Catmull-Rom → Bézier), `components`, `nextPathName`,
  `constrain45`, `sanitizePaths` (data z projektu).
- core/paths/fit.ts: `fitCurve` – Schneiderovo proložení bodů kubickými křivkami s max. chybou (Newton-Raphson
  reparametrizace, dělení v bodě největší chyby, uzavřená křivka s hladkým spojem). `traceMask` – obrysy masky po
  hranách pixelů (orientované hrany, na křížení se zatáčí doprava, kolineární body pryč); `maskToSubpaths` – obrys
  navzorkovaný po 1 px (včetně vrcholů), ostré rohy (úhel ≥ 55° v okně podle tolerance, lokální maximum) dělí obrys na
  úseky proložené zvlášť, takže obdélník má přesné rohy; všechny obrysy jedna komponenta s even-odd (díry).
- core/paths/raster.ts: `toPath2D` (s převodem bodů do obrazovky), `pathToCanvas` – komponenty se vyplní každá
  zvlášť (otevřené jako uzavřené, bez vyhlazení prahem 128) a složí operací (source-over / destination-out /
  destination-in / xor; první komponenta odečtení / průnik = nic), `pathToSelection`, `drawPathThumb` (náhled panelu).
- core/paths/pathOps.ts: `makeSelectionFromPath` (prolnutí, operace s výběrem), `workPathFromSelection`, `fillPath`
  (do vrstvy barvou; do masky / kanálu jasem: destination-out pokrytí + lighter jas × pokrytí), `strokePath` – `DabStroke`
  velikosti dokumentu s aktuálním štětcem (tvar, dynamika), stopa po lomené čáře, simulovaný tlak = sinus po délce.
- Dokument: `paths`, `activePathId`, `DocChange { kind: 'paths' }`, stav v `captureState` / snímcích / duplikátu;
  `PathsCommand` (cesty a aktivní cesta před / po). imageOps `mapPaths` – velikost obrazu a plátna, otočení,
  převrácení, oříznutí, otočení o libovolný úhel i perspektivní oříznutí (homografie bodů i úchytů).
- Editor: `pathSelection` (vybrané body `podcesta:bod`, stav pohledu), `setPaths` / `updatePath` (krok historie),
  `previewPath` + `commitPaths` (tažení bez historie, krok po puštění), `pathForDrawing` (aktivní cesta, jinak nová
  pracovní – nahradí starou), `setActivePath`. Renderer kreslí obrys aktivní cesty (s pomocnými prvky).
- tools/paths: `pathShared` – vykreslení bodů (prázdné / plné čtverečky) a úchytů vybraných bodů a sousedů, obdélník
  výběru, `DirectSelectController` (zásah úchyt → bod → úsek → obdélník; tažení zakřiveného úseku posune úchyty
  podle vlivu B₁(t), B₂(t) normovaného Σ B², takže bod pod kurzorem jde s ním; rovný úsek posune oba body; Delete,
  šipky). `PenTools` – společný základ (rozpracovaná podcesta, krok na každý klik, Ctrl = Přímý výběr, Enter / Esc /
  Backspace, ověření po zpět), Pero (rohový / hladký bod, Alt, Shift, uzavření, navázání na konec – podcesta se otočí,
  automatické přidání / odebrání, gumová čára), Volné pero (`fitCurve` s tolerancí v px obrazovky), Křivkové pero
  (body `auto`, dvojklik / Alt rohový, tažení bodu, náhled dalšího úseku). `PathSelectTools` – Přímý výběr, Výběr cesty
  (podcesta = všechny body vybrané; zásah obrysem nebo bodem v mnohoúhelníku, Alt kopie, operace komponent v liště),
  kotevní nástroje (Alt přepíná přidat ↔ odebrat). Sdílené volby pera `penSettings` (operace, auto přidat, gumová čára,
  tolerance); režim jen *Cesta* (Tvar / Pixely v 0.42).
- Panel Cesty (ui/PathsPanel.ts) a akce `app/pathActions.ts`: nová, uložit (přejmenováním), duplikovat, smazat,
  vytvořit výběr (dialog) / načíst jako výběr (`Ctrl+Enter`), pracovní cesta z výběru (tolerance), vyplnit (obsah,
  krytí, prolnutí, vyhlazení), obtáhnout (štětec / tužka / guma, tlak), skrýt cestu (`Ctrl+Shift+H`). Náhledy se při
  tažení jen překreslí, řádky se staví znovu při změně seznamu.
- Projekt: `paths` v manifestu (JSON, načtení přes `sanitizePaths`). PSD (io/psdPaths.ts): `savedPaths` a `workPath`
  ↔ podcesty (uzel `[vstup, kotva, výstup]` v px, `linked` = hladký, `operation` = začátek komponenty, fill rule);
  názvy jen ASCII (omezení ag-psd) – diakritika se odstraní.
- Testy: dělení křivky, vložení / odebrání bodu, zásah, ohraničení, úchyty (hladký, zlomený, křivkové pero), komponenty,
  posun / mazání bodů, `sanitizePaths`, proložení kružnice a přímky, obrysy s dírou, obdélník z výběru s přesnými rohy,
  PSD tam a zpět. E2e (35 kontrol): pero (uzavření, hladký bod, Shift, Backspace, zpět, navázání, auto přidat / odebrat),
  Ctrl+Enter, Přímý výběr (bod, úsek, obdélník + šipka), Výběr cesty (posun, Alt kopie, Delete), kotevní nástroje,
  přejmenování v panelu, volné a křivkové pero, vyplnit / obtáhnout, výběr → cesta, projekt a PSD tam a zpět, otočení
  obrazu.


Úplný soupis toho, co chybí, rozdělený do fází 0.36–0.60, je v [plan.md](./plan.md) – další fáze vycházejí z něj.
