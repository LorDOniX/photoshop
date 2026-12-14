# Plán zbývajících fází

Úplný soupis toho, co v editoru ještě chybí, rozdělený do fází. **Každá další fáze vychází z tohoto souboru**:
vezme se první nehotová fáze (pořadí jde na požádání změnit), po dokončení se tady označí ✅ s číslem verze,
podrobný popis implementace se jako dosud zapíše do [navrh.md](./navrh.md) a nové zjištění (chybějící věc,
omezení) se doplní do příslušné kategorie i fáze.

Hotové fáze 0.1–0.41 popisuje [navrh.md](./navrh.md). Původní zadání ([prace.md](./prace.md)) je splněné;
zbytek je rozšíření směrem k Photoshopu / Photopea.

Zdroj soupisu (stav po verzi 0.35):
- připravené, ale nefunkční prvky UI – položky menu `todo(...)` v `app/menus.ts` (46 položek + 7 podnabídek),
  nástroje `PlaceholderTool` (18), ikony doku bez panelu, prázdné panely, volby v liště bez funkce;
- co se nepřevádí z PSD (hlášení při otevření, `note(...)` v `io/psd.ts`);
- body „Plán dalších verzí“ z navrh.md a známá omezení hotových částí;
- běžné funkce Photoshopu, které v UI zatím nemají ani místo (označené *mimo UI*).

Velikost: **S** do ~500 řádků, **M** ~500–1500, **L** nad 1500 (podle zkušenosti z fází 0.20–0.35).

---

## Přehled fází

| Fáze | Obsah | Velikost | Závisí na |
|---|---|---|---|
| ✅ 0.36 | Drobnosti a připravené ovládání (guma, přesun, vzorník, snímky historie, štítky vrstev…) | M | – |
| ✅ 0.37 | Chybějící režimy prolnutí, Možnosti prolnutí | M–L | – |
| ✅ 0.38 | Kanály, alfa kanály, uložení / načtení výběru, rychlá maska | L | – |
| ✅ 0.39 | Transformace: zkosit, zkreslit, perspektiva; perspektivní oříznutí | M | – |
| ✅ 0.40 | Deformace (warp) | M | 0.39 |
| ✅ 0.41 | Cesty a pero, panel Cesty | L | – |
| 0.42 | Tvary a tvarové vrstvy, vlastní tvary | L | 0.41 |
| 0.43 | Vektorové masky, vektory v PSD | M | 0.41, 0.42 |
| 0.44 | Panel Vlastnosti | M | 0.42 |
| 0.45 | Inteligentní objekty | L | 0.39 |
| 0.46 | Další úpravy obrazu a vrstvy úprav | M–L | – |
| 0.47 | Další filtry, Zkapalnit | L | – |
| 0.48 | Inteligentní filtry | M | 0.45, 0.47 |
| 0.49 | Styly vrstvy a přechody – dokončení (kontury, styly skupin…) | M–L | – |
| 0.50 | Text II – styl části textu, indexy, kapitálky, navigace kurzoru | L | – |
| 0.51 | Svislý text, deformace textu, text na cestě | M–L | 0.40, 0.41 |
| 0.52 | Štětce III a předvolby nástrojů | M | – |
| 0.53 | Rozsah barev, Předmět, Výběr objektu | M–L | 0.38 |
| 0.54 | Řezy podle vrstev, kreslicí plátna | L | – |
| 0.55 | Soubory a export (PDF, SVG, GIF, export vrstev, tisk, metadata) | M–L | 0.42 (SVG) |
| 0.56 | Rozhraní (motivy, zkratky, režimy zobrazení, hledání, Histogram, CSS, otočení zobrazení) | M–L | – |
| 0.57 | Jazyk – angličtina | M–L | – |
| 0.58 | Výkon I – další výpočty ve workerech | M | – |
| 0.59 | Výkon II – izolované skupiny, WebGL | L | – |
| 0.60 | Režim obrazu 16 / 32 bitů na kanál *(zvážit)* | L | 0.59 |

Celkem **25 fází** (8 × M, 8 × M–L, 9 × L).

---

## Kategorie – co chybí a kde to je

### A. Připravené ovládání bez funkce (drobnosti) → ✅ 0.36

*Hotovo ve verzi 0.36* (navíc přepínač přiblížit / oddálit u Lupy a *Uspořádat do mřížky* v liště Přesunu, které
byly také jen atrapy). *Možnosti prolnutí* z nabídky panelu Vrstvy → hotovo v 0.37.

- Výběr (obdélník, elipsa, laso…): tlačítko *Upřesnit okraj* v liště voleb (akce `select.refineEdge` existuje, tlačítko není napojené).
- Guma: *Režim* Štětec / Tužka (v liště je jen atrapa), doplnit i Blok.
- Přesun: *Automatický výběr* (vrstva / skupina pod kurzorem, volba Složka / Vrstva), *Transformační úchyty*,
  *Vzdálenosti* (měření k okolním vrstvám při posunu), *Uložit vybrané vrstvy*, *Další možnosti zarovnání*
  (zarovnat k výběru / plátnu / klíčovému objektu).
- Ruka a Lupa: *Všechny dokumenty* (posun / zoom ve všech záložkách).
- Panel Vrstvy: *Propojit vrstvy* (tlačítko v patičce); nabídka ≡ – *Filtr* (podle druhu, názvu, režimu),
  *Zámek* (dialog zámků pro vybrané vrstvy), *Zmenšit / Zvětšit náhledy*, *Náhledy podle vrstvy / dokumentu*.
- Kontextové menu vrstvy: *Barva* (barevný štítek vrstvy, i do projektu a PSD).
- Panel Historie: *Nový snímek* (snímky stavu nad seznamem kroků, návrat ke snímku).
- Vzorník: *Přidat barvu popředí*, *Načíst vzorník…* (ACO / GPL / ASE), *Obnovit výchozí*; vlastní vzorník uložený v prohlížeči, mazání barev.
- Obraz → *Duplikovat* (kopie dokumentu do nové záložky).
- Další → *O aplikaci*.

### B. Režimy prolnutí a možnosti prolnutí → ✅ 0.37

*Hotovo ve verzi 0.37.* Zbývá (zjištěno při 0.37): *Prolnout vnitřní efekty jako skupinu*, *Prolnout ořezané vrstvy
jako skupinu* (dnes vždy zapnuto), *Vrstva průhlednosti tvaruje vrstvu*, *Maska vrstvy skryje efekty* → 0.49;
hluboké vykrojení jde až na průhlednost (editor nemá zvláštní vrstvu Pozadí), vykrojení skupiny a ořezaných vrstev
se nepoužije; ag-psd ukládá vykrojení jen jako zapnuto (hluboké se z PSD otevře jako mělké); Tvrdé míchání nemá zvláštní
chování s krytím výplně jako Photoshop; režimy štětce *Za* a *Vymazat* chybí → 0.52.

- Chybějící režimy (Canvas 2D je nemá): Rozpustit, Lineární ztmavení, Tmavší barva, Lineární zesvětlení (Přidat),
  Světlejší barva, Jasné světlo, Lineární světlo, Kolíkové světlo, Tvrdé míchání, Odečíst, Dělit.
  Dnes se z PSD nahrazují podobnými („režim … nahrazen podobným“).
- Režim skupiny *Průchod* jako volba v UI (teď jen implicitně u 100 % / Normální).
- *Možnosti prolnutí…* (kontextové menu vrstvy, nabídka panelu Vrstvy): *Prolnout, pokud* (tato vrstva /
  podkladová vrstva, rozdělené jezdce), kanály R / G / B, vykrojení. PSD: blend-if a kanály.

### C. Kanály, výběr a maska → ✅ 0.38, 0.53
*Panel Kanály, alfa kanály, Uložit / Načíst výběr a rychlá maska hotovo ve verzi 0.38.* Zbývá (zjištěno při 0.38):
- Kreslení a filtry jen do vybraných barevných kanálů (teď je zobrazení jednoho kanálu jen pohled).
- *Rozdělit kanály* / *Sloučit kanály*, *Míchání kanálů* přes panel, kanály přímých barev (spot) – z PSD se otevřou
  jako alfa kanály.
- Volba *Barva označuje: vybrané oblasti* u běžných alfa kanálů (teď jen u rychlé masky; z PSD se převezme, v UI
  nejde změnit); Ctrl+klik na náhled masky vrstvy v panelu Kanály (maska aktivní vrstvy jako dočasný řádek).
- Alfa kanály v 16bitových PSD a PSB.
- Výběr → *Rozsah barev…* (vzorkované barvy, neostrost, přidat / odečíst vzorek, stíny / střední tóny / světla, náhled).
- Výběr → *Předmět* a nástroj *Výběr objektu* (W): automatické vybrání hlavního objektu. Bez modelu jen heuristika
  (GrabCut / hrany); kvalitní varianta potřebuje segmentační model ve workeru (ONNX / WebGPU) – rozhodnout v 0.53.

### D. Transformace → ✅ 0.39, ✅ 0.40, 0.45
*Zkosit, Zkreslit, Perspektiva, Transformovat znovu a Perspektivní oříznutí hotovo ve verzi 0.39; Deformace
(vlastní síť i 15 předvoleb, i pro výběr), referenční bod a kontextové menu během transformace ve verzi 0.40.* Zbývá:
- Pole zkosení V / H ve stupních v liště; transformace propojených a více vybraných vrstev najednou (teď jen aktivní
  vrstva) → 0.45 (spolu s nedestruktivní transformací).
- Deformace: rozdělení sítě (Photoshop CC – vlastní mřížka 5 × 5 a víc, dělení přidáním čáry), deformace
  s perspektivou (Perspective Warp); *Transformovat znovu* deformaci neopakuje.
- Ořez průhledných okrajů plátna vrstvy po transformaci; převzorkování (perspektiva, deformace) ve workeru → 0.58;
  perspektivní oříznutí zachovává výběr / vodítka jen zrušením.
- PSD: deformace se v PSD ukládá jen u inteligentních objektů a deformovaného textu – pixely běžné vrstvy ji už
  obsahují. Parametry deformace z PSD se použijí s IO (0.45) a deformací textu (0.51).

### E. Vektory → ✅ 0.41, 0.42–0.44
*Model cest, pero (všechny tři), kotevní nástroje, Výběr cesty a Přímý výběr, panel Cesty (pracovní a uložené cesty,
vytvořit výběr, výběr → cesta, vyplnit / obtáhnout), historie, projekt a PSD hotovo ve verzi 0.41.* Zjištěno v 0.41:
- Názvy cest v PSD jen ASCII (ag-psd zapisuje Pascal řetězec) – diakritika se odstraní; Photoshop ukládá i Unicode
  název, ag-psd ho nečte → 0.43 (s vektory v PSD).
- Výřezová cesta (Clipping path) do PSD a Možnosti panelu (velikost náhledu) chybí; přetažení cesty na ikonu Nová /
  Smazat v panelu; víc cest najednou (Shift+klik v panelu) → 0.43.
- Výběr cesty: zarovnání a rozmístění podcest, *Sloučit komponenty tvaru* (výpočet booleovské operace nad křivkami),
  transformace cesty (Volná transformace cesty Ctrl+T s nástrojem cesty) → 0.42 (s tvary).
- Obtáhnutí cesty jen štětcem / tužkou / gumou (Photoshop i razítkem, rozmazáním…); Volné pero bez režimu *Magnetické*.
- Datový model cest (podcesty, kotevní body s úchyty, uzavření), pracovní a uložené cesty.
- Panel Cesty (teď atrapa): *Nová cesta*, *Smazat cestu*, *Vytvořit výběr*; výběr → cesta, vyplnit / obtáhnout cestu
  štětcem; náhledy.
- Nástroje: *Pero*, *Volné pero*, *Křivkové pero*, *Přidat kotevní bod*, *Odstranit kotevní bod*, *Převést bod*,
  *Výběr cesty*, *Přímý výběr*.
- Tvary: *Obdélník* (zaoblené rohy), *Elipsa*, *Čára* (šipky), *Parametrický tvar* (mnohoúhelník, hvězda),
  *Vlastní tvar* + Úpravy → Definovat → *Vlastní tvar*; režim Tvar / Cesta / Pixely; operace Sjednotit / Odečíst /
  Průnik / Vyloučit / Sloučit; *Zjednodušit*.
- Tvarová vrstva: výplň (barva, přechod, vzorek) a obrys (šířka, uvnitř / na střed / vně, čárkování, konce a rohy).
- Vrstva → *Vektorová maska* (přidat odkrýt / skrýt vše, z aktuální cesty, smazat, zapnout / vypnout).
- PSD: tvarové vrstvy a vektorové masky („tvary a vektorové masky“ dnes v seznamu neumí), vektorový tah.
- Panel *Vlastnosti* (ikona v doku, Okno → Vlastnosti): podle aktivní vrstvy – rozměry a poloha, živé tvary
  (poloměry rohů), maska (hustota, prolnutí, upřesnit), vrstva úprav přímo v panelu, text.

### F. Inteligentní objekty → 0.45, 0.48
- Vrstva → Inteligentní objekt: *Převést na inteligentní objekt* (i z kontextového menu), *Upravit obsah…* (otevře
  vnořený dokument v záložce, uložením se aktualizuje), *Nahradit obsah…*, *Převést na vrstvy*.
- Nedestruktivní transformace (vždy z původních pixelů).
- Inteligentní filtry (filtry jako upravitelný seznam pod vrstvou, s maskou filtrů a prolnutím).
- PSD: vložené (embedded) inteligentní objekty místo převodu na obrázek; propojené jen jako obrázek.

### G. Úpravy obrazu → 0.46
- Chybějící úpravy (i jako vrstvy úprav a v PSD): *Míchání kanálů*, *Výběrová barva*, *Vyhledání barev*
  (LUT `.cube` / `.3dl`) – dnes „vrstva úprav … vynechána“.
- Odstín / sytost: úpravy jednotlivých barevných rozsahů (dnes se z PSD nepoužijí).
- *mimo UI:* Stíny / světla, Nahradit barvu, Vyrovnat (equalize), Shoda barev, HDR tónování.

### H. Filtry → 0.47, 0.48
- *mimo UI* (běžné v Photoshopu / Photopea): Zkapalnit; rozostření čočkou, tvarové, povrchové, inteligentní;
  Prach a škrábance; Rozdílové mraky, Odlesk objektivu, Vlákna; Vítr, Difuze, Dlaždice, Vytlačení; Krystalizace,
  Barevné polotóny, Fazetování, Pointilizace; Vlnění (wave), Střih, Cikcak, Posunutí podle mapy;
  Maximum / Minimum, Vlastní (konvoluční matice); Korekce objektivu.

### I. Styly vrstvy a přechody → 0.49
- Kontura (obrys) úkosu, záře, saténu a stínů (editor křivky kontury); textura úkosu; měkké dláto
  (dnes nahrazeno tvrdým); reliéf tahu (dnes vnitřní úkos); tah přechodem a vzorkem (dnes barvou);
  „stažení“ (spread / choke) stínu; otočení vzorku v překrytí vzorkem.
- Styly skupin („efekty skupiny se nezobrazí“); ořezaná skupina („zobrazí se neořezaná“).
- Přechody: středy mezi zastávkami v editoru přechodů; šumové přechody (dnes nahrazeny černobílým).
- Starší (legacy) jas / kontrast z PSD počítat původním vzorcem.

### J. Text → 0.50, 0.51
- Více stylů v jedné vrstvě (písmo, velikost, barva, řez… jen pro vybranou část textu) – PSD `styleRuns`
  a různé odstavce (`paragraphStyleRuns`), dnes se bere první.
- Kapitálky (dnes jako verzálky), horní / dolní index, posun účaří, vodorovné / svislé měřítko, falešné tučné /
  kurzíva, vyhlazování (*Aa* – Žádné / Ostré / Výrazné / Silné / Hladké), kerning.
- Šipky nahoru / dolů a Home / End podle rozložení editoru (dnes podle skrytého textového pole – u odsazení
  a do bloku může kurzor skočit jinam).
- Nástroj *Svislý text* (T), svislý text z PSD (dnes zůstane obrázkem).
- *Deformace* textu (tlačítko v liště voleb textu; oblouk, vlajka…), deformovaný a otočený text z PSD.
- Text na cestě (potřebuje 0.41).

### K. Štětce a nástroje → 0.52
- Tvar a dynamika špičky i u Rozostření, Zostření, Rozmazání, Zesvětlení, Ztmavení, Houby (dnes vlastní kulatá
  s tvrdostí).
- Tlak pera u Gumy pozadí a Nahrazení barvy.
- Duální štětec; textura pro každý otisk (dnes pro celý tah).
- *Předvolby nástrojů* (ikona nástroje vlevo v liště voleb): uložený nástroj se všemi volbami (režim, krytí, tok,
  špička), seznam, uložení do prohlížeče.

### L. Řezy, oříznutí, plátna → 0.39, 0.54
- Řezy podle vrstev (řez z obsahu vrstvy, posouvá se s ní), zamknutí řezů.
- Nástroj *Kreslicí plátno* (V) – artboardy: více pláten v dokumentu, skupiny jako plátna, export po plátnech, PSD.
- Perspektivní oříznutí viz D.

### M. Soubory a export → 0.55
- Soubor → Otevřít další → *Otevřít z URL…*, *Nedávné soubory*.
- Exportovat jako → *PDF*, *SVG* (rastr + vektory z 0.42), *GIF*.
- *Tisk…* (Ctrl+P), *Exportovat vrstvy…* (každá vrstva do souboru, ZIP), *Informace o souboru…* (rozměry, EXIF / XMP).
- *Skript…* – spuštění skriptu nad API editoru (zvážit kvůli bezpečnosti; jinak vypustit) → 0.56.

### N. Rozhraní → 0.56, 0.57
- Další → *Motiv* (Tmavě šedý, Světle šedý, Modrý, Černý), *Klávesové zkratky* (přehled a vlastní zkratky),
  *Jazyk* (Čeština / English – překlad celého UI, 0.57).
- Zobrazení → Režim: *Standardní*, *Lišta menu a plátno* (F, ikona Režim zobrazení v nástrojích).
- *Hledat* (lupa v liště menu) – vyhledání akce / příkazu.
- Okno → *Histogram* (panel), ikona *CSS* v doku (CSS vrstvy – rozměry, barvy, písmo, stíny), ikona *Galerie*
  (rozhodnout obsah, jinak odstranit).
- Nástroj *Otočení zobrazení* (R).

### O. Výkon → 0.58, 0.59
- Rychlý výběr ve workeru; úpravy obrazu po pruzích ve více workerech; retušování ve workeru; projektivní
  převzorkování (0.39) a deformace (0.40) ve workeru.
- Předskládání izolovaných skupin (krytí, režim, maska) v mezipaměti složení.
- Renderer ve WebGL (Další → *Použít WebGL*).

### P. Režim obrazu → 0.60
- Obraz → Režim: *RGB* (jediný), *8 / 16 / 32 bitů na kanál*. Canvas 2D má jen 8 bitů – vyšší hloubka znamená
  vlastní úložiště pixelů a výpočty (navazuje na WebGL). Zvážit, jestli má smysl; případně jen import 16bitových
  PSD s převodem.

---

## Fáze podrobně

### ✅ 0.36 – Drobnosti a připravené ovládání (M)
- [x] Výběrové nástroje: tlačítko *Upřesnit okraj* napojit na `select.refineEdge`.
- [x] Guma: režim Štětec / Tužka / Blok.
- [x] Přesun: automatický výběr (vrstva / skupina), transformační úchyty (přechod do volné transformace),
      vzdálenosti k okolním vrstvám, uložit vybrané vrstvy (PNG / ZIP), zarovnat k (výběr / plátno / klíčový objekt).
- [x] Ruka, Lupa: *Všechny dokumenty*.
- [x] Panel Vrstvy: propojení vrstev (společný posun a transformace, ikona řetězu, projekt a PSD), filtr vrstev,
      dialog zámků, velikost náhledů, náhledy podle vrstvy / dokumentu.
- [x] Barevné štítky vrstev (kontextové menu *Barva*, projekt, PSD).
- [x] Historie: snímky (*Nový snímek*, návrat, smazání).
- [x] Vzorník: přidat barvu popředí, smazat barvu, načíst vzorník (ACO, GPL, ASE), obnovit výchozí, uložení v prohlížeči.
- [x] Obraz → Duplikovat; Další → O aplikaci (verze, odkazy).

### ✅ 0.37 – Režimy prolnutí a Možnosti prolnutí (M–L)
- [x] 11 chybějících režimů: výpočet po pixelech v mezipaměti složení (vrstvy, skupiny, styly, štětec, PSD bez náhrady).
- [x] Průchod jako volba režimu skupiny.
- [x] Dialog Možnosti prolnutí: Prolnout, pokud (šedá / R / G / B, tato / podkladová vrstva, rozdělené jezdce s Alt),
      kanály, vykrojení; kontextové menu a nabídka panelu; projekt a PSD.

### ✅ 0.38 – Kanály, uložení výběru, rychlá maska (L)
- [x] Panel Kanály: RGB / R / G / B, zobrazení jednoho kanálu (šedě), viditelnost kanálů.
- [x] Alfa kanály: nový / duplikovat / smazat, kreslení do kanálu, Ctrl+klik = výběr, projekt a PSD.
- [x] Uložit / Načíst výběr (dialog s cílovým kanálem a operací).
- [x] Rychlá maska (Q, ikona v nástrojích): překryv, úpravy nástroji a filtry, převod zpět na výběr, volby barvy a krytí.

### ✅ 0.39 – Zkosit, zkreslit, perspektiva; perspektivní oříznutí (M)
- [x] Projektivní transformace pixelů (homografie, převzorkování), náhled během tažení.
- [x] Úpravy → Transformovat → Zkosit / Zkreslit / Perspektiva; Ctrl / Ctrl+Shift+Alt při volné transformaci.
- [x] Transformovat znovu (Ctrl+Shift+T).
- [x] Nástroj Perspektivní oříznutí (čtyři rohy → obdélník).

### ✅ 0.40 – Deformace (M)
- [x] Mřížka 4 × 4 bodů (bézierová plocha), tažení bodů a úchytů, předvolby tvarů s ohybem.
- [x] Deformace vrstvy i výběru. PSD: běžné vrstvy mají deformaci už v pixelech; parametry (warp) se převezmou
      s inteligentními objekty (0.45) a deformací textu (0.51).
- [x] Transformace – dokončení (zjištěno v 0.39): referenční bod (tažení, mřížka 3 × 3), kontextové menu během
      transformace (režimy, otočit / převrátit v rozpracované transformaci). Zkosení ve stupních a propojené vrstvy
      → 0.45.

### ✅ 0.41 – Cesty a pero (L)
- [x] Model cest (kotevní body, úchyty, podcesty, uzavření, komponenty s operacemi), vykreslení a zásah.
- [x] Pero, Volné pero, Křivkové pero, Přidat / Odstranit / Převést bod, Výběr cesty, Přímý výběr.
- [x] Panel Cesty: pracovní a uložené cesty, nová, smazat, vytvořit výběr, výběr → cesta, vyplnit / obtáhnout cestu.
- [x] Historie, projekt, PSD (cesty dokumentu – uložené i pracovní; názvy jen ASCII).
- Zjištěno: transformace cesty, zarovnání a sloučení komponent → 0.42; výřezová cesta, Unicode názvy v PSD, víc
  vybraných cest v panelu → 0.43.

### 0.42 – Tvary a tvarové vrstvy (L)
- [ ] Obdélník (zaoblení), Elipsa, Čára (šipky), Parametrický tvar (mnohoúhelník, hvězda), Vlastní tvar
      + Definovat vlastní tvar + knihovna tvarů.
- [ ] Tvarová vrstva: výplň barvou / přechodem / vzorkem, obrys (šířka, zarovnání, čárkování, konce, rohy).
- [ ] Režim Tvar / Cesta / Pixely, operace s tvary, zjednodušení; rastrování tvarové vrstvy.
- [ ] Zjištěno v 0.41: transformace cesty (Volná transformace s nástrojem cesty), zarovnání / rozmístění podcest,
      Sloučit komponenty tvaru (booleovské operace nad křivkami) – v liště Výběru cesty.

### 0.43 – Vektorové masky a vektory v PSD (M)
- [ ] Vrstva → Vektorová maska (přidat, z cesty, smazat, zapnout / vypnout), skládání s rastrovou maskou.
- [ ] PSD: tvarové vrstvy, vektorové masky, vektorový tah – čtení i zápis.
- [ ] Zjištěno v 0.41: Unicode názvy cest v PSD (ag-psd zapisuje jen ASCII), výřezová cesta (Clipping path), víc
      vybraných cest v panelu Cesty a přetažení cesty na ikonu Nová / Smazat.

### 0.44 – Panel Vlastnosti (M)
- [ ] Vrstva (rozměry, poloha), živý tvar (rozměry, rohy), maska (hustota, prolnutí, upřesnit, invertovat),
      vrstva úprav (ovládání přímo v panelu), text, inteligentní objekt (po 0.45).

### 0.45 – Inteligentní objekty (L)
- [ ] Převést na IO (i více vrstev), vnořený dokument, nedestruktivní transformace (i deformace z PSD – `warp`
      vloženého objektu).
- [ ] Transformace propojených a více vybraných vrstev najednou; pole zkosení H / V ve stupních (zjištěno v 0.39).
- [ ] Upravit obsah (záložka, uložení aktualizuje vrstvu), Nahradit obsah, Převést na vrstvy.
- [ ] Projekt a PSD (vložené IO čtení i zápis).

### 0.46 – Další úpravy obrazu (M–L)
- [ ] Míchání kanálů, Výběrová barva, Vyhledání barev (LUT) – dialog, vrstva úprav, PSD.
- [ ] Odstín / sytost po barevných rozsazích (i z PSD).
- [ ] Stíny / světla, Nahradit barvu, Vyrovnat; zvážit Shodu barev a HDR tónování.

### 0.47 – Další filtry (L)
- [ ] Zkapalnit (vlastní dialog: deformace, zatočení, smrštění, nafouknutí, zmrazení masky).
- [ ] Rozostření: čočkou, tvarové, povrchové, inteligentní; Šum: prach a škrábance.
- [ ] Vykreslit: rozdílové mraky, odlesk objektivu, vlákna; Stylizace: vítr, difuze, dlaždice, vytlačení.
- [ ] Pixelizace: krystalizace, barevné polotóny, fazetování, pointilizace; Zkreslení: vlnění, střih, cikcak,
      posunutí podle mapy; Jiné: maximum / minimum, vlastní konvoluce.
- [ ] Dělení do pruhů ve workerech, kde to jde (jako 0.28).

### 0.48 – Inteligentní filtry (M)
- [ ] Filtr na IO = položka v seznamu pod vrstvou (upravit, skrýt, smazat, pořadí), maska filtrů, prolnutí filtru.
- [ ] Projekt; PSD (aspoň zachování výsledku).

### 0.49 – Styly vrstvy a přechody – dokončení (M–L)
- [ ] Editor kontury (křivka) a kontury úkosu, záře, saténu, stínů; textura úkosu; měkké dláto.
- [ ] Tah přechodem a vzorkem, reliéf tahu, stažení stínu, otočení vzorku.
- [ ] Styly skupin, ořezaná skupina.
- [ ] Středy mezi zastávkami přechodu, šumové přechody; legacy jas / kontrast z PSD.
- [ ] Rozšířené možnosti prolnutí (zjištěno v 0.37): prolnout vnitřní efekty / ořezané vrstvy jako skupinu, vrstva
      průhlednosti tvaruje vrstvu, maska vrstvy skryje efekty; vykrojení skupiny.

### 0.50 – Text II (L)
- [ ] Styl části textu (běhy stylů): výběr v textu + panel Znak mění jen vybranou část; PSD `styleRuns`
      a odstavce s různým formátováním.
- [ ] Kapitálky, horní / dolní index, posun účaří, měřítko, falešné tučné / kurzíva, vyhlazování, kerning.
- [ ] Navigace kurzoru (šipky, Home / End, Ctrl+šipky) podle rozložení editoru.

### 0.51 – Svislý text, deformace textu, text na cestě (M–L)
- [ ] Nástroj Svislý text, svislý text z PSD.
- [ ] Deformace textu (styly oblouk, vlajka… s ohybem a zkreslením), PSD warp textu.
- [ ] Text na cestě a uvnitř uzavřené cesty.

### 0.52 – Štětce III a předvolby nástrojů (M)
- [ ] Špička z panelu Štětec i u Rozostření / Zostření / Rozmazání / Zesvětlení / Ztmavení / Houby.
- [ ] Tlak pera u Gumy pozadí a Nahrazení barvy.
- [ ] Duální štětec, textura pro každý otisk.
- [ ] Předvolby nástrojů (ikona v liště voleb): uložit, vybrat, smazat; jen pro aktuální nástroj / všechny.
- [ ] Režimy štětce *Za* (kreslí jen do průhledných míst) a *Vymazat* (zjištěno v 0.37).

### 0.53 – Rozsah barev, Předmět, Výběr objektu (M–L)
- [ ] Výběr → Rozsah barev (vzorkování, neostrost, rozsahy tónů, náhled výběru).
- [ ] Výběr → Předmět a nástroj Výběr objektu (obdélník / laso kolem objektu → přesný výběr) – nejdřív rozhodnout
      heuristika vs. model.
- [ ] Kanály – dokončení (zjištěno v 0.38): kreslení / filtry jen do vybraných barevných kanálů, Rozdělit / Sloučit
      kanály, *Barva označuje: vybrané oblasti* i u alfa kanálů, kanály přímých barev; alfa kanály v 16bitových PSD a PSB.

### 0.54 – Řezy podle vrstev, kreslicí plátna (L)
- [ ] Řez podle vrstvy (posouvá se s obsahem), zamknutí řezů.
- [ ] Kreslicí plátna: nástroj, vytvoření z vrstev, přesun s obsahem, export po plátnech, PSD artboardy.

### 0.55 – Soubory a export (M–L)
- [ ] Otevřít z URL, Nedávné soubory (IndexedDB, náhledy).
- [ ] Export PDF, SVG, GIF; Exportovat vrstvy (ZIP); Tisk; Informace o souboru (metadata).

### 0.56 – Rozhraní (M–L)
- [ ] Motivy, Klávesové zkratky (přehled, úprava, uložení), režimy zobrazení (F), Hledat (příkazy),
      panel Histogram, panel CSS, nástroj Otočení zobrazení; rozhodnout ikonu Galerie a Skript.

### 0.57 – Jazyk (M–L)
- [ ] Oddělit texty UI do slovníku, angličtina, přepínač v menu Další (uložení v předvolbách).

### 0.58 – Výkon I (M)
- [ ] Rychlý výběr ve workeru, úpravy obrazu po pruzích ve více workerech, retušování ve workeru.
- [ ] Projektivní převzorkování a deformace (perspektiva, zkreslení, perspektivní oříznutí z 0.39, warp z 0.40)
      ve workeru.

### 0.59 – Výkon II (L)
- [ ] Předskládání izolovaných skupin v mezipaměti složení.
- [ ] WebGL renderer (skládání vrstev, režimy prolnutí), přepínač Použít WebGL, záložní Canvas 2D.

### 0.60 – Režim obrazu 16 / 32 bitů (L, zvážit)
- [ ] Rozhodnout rozsah (plná podpora vs. jen import s převodem na 8 bitů); případně vlastní úložiště pixelů.
