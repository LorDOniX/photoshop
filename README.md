# PhotoshopTS

Jednoduchý webový editor obrázků (TypeScript + Vite). Návrh a hotové fáze: [docs/navrh.md](docs/navrh.md), plán zbývajících fází: [docs/plan.md](docs/plan.md).

## Spuštění

```powershell
npm install
npm run dev      # vývojový server (http://localhost:5173)
npm test         # testy jádra (Vitest)
npm run build    # typová kontrola + produkční build do dist/
```

> V PowerShellu s vypnutými skripty použijte `npm.cmd` místo `npm`.

## Rozhraní

Rozložení vychází z [Photopea](https://www.photopea.com/): horní menu, lišta voleb aktivního nástroje, vlevo nástroje
ve skupinách (pravé tlačítko nebo podržení rozbalí skupinu), pravítka, záložky dokumentů a vpravo dok
se sloupcem ikon a panely Historie | Vzorník | Info | Navigátor a Vrstvy | Kanály | Cesty | Štětec.

Funkce, které ještě nejsou hotové, jsou v UI **připravené**: položky menu jsou zašedlé, připravené nástroje
mají v liště voleb štítek „Připravujeme“ a jejich volby zatím nic nedělají.

## Ovládání

| Akce | Zkratka |
|---|---|
| Přesun / Štětec, Tužka / Guma, Guma pozadí, Kouzelná guma / Ruka / Lupa | V / B / E / H / Z (skupinu rozbalí pravé tlačítko na ikoně) |
| Kapátko (Alt = barva pozadí), Vzorkovač barev, Pravítko / Přechod, Plechovka | I / G (skupinu rozbalí pravé tlačítko na ikoně) |
| Kapátko ve štětci, plechovce a přechodu | Alt + klik (tažením průběžně) |
| Razítko, Vzorkové razítko / zdroj razítka | S / Alt + klik |
| Bodový retušovací štětec, Retušovací štětec, Záplata, Červené oči / zdroj retuše | J / Alt + klik |
| Nahrazení barvy (ve skupině se štětcem) / nabrat barvu | B / Alt + klik |
| Zesvětlení, Ztmavení, Houba (Rozostření, Zostření, Rozmazání jsou ve skupině bez zkratky) | O |
| Přechod: úhel po 45° / zrušit tažení | Shift / Esc |
| Text: bodový / odstavcový / upravit / potvrdit / zrušit | T + klik do plátna / T + tažení rámečku / klik na text, Enter na aktivní textové vrstvě / `Ctrl+Enter` nebo klik mimo / Esc |
| Obdélníkový/eliptický výběr / Laso / Kouzelná hůlka, Rychlý výběr | M / L / W (skupinu rozbalí pravé tlačítko na ikoně) |
| Oříznutí, Perspektivní oříznutí (Enter = oříznout, Esc = zrušit) | C |
| Řez, Výběr řezu (ve skupině s Oříznutím) / smazat vybraný řez / posun po pixelech | C / Delete / šipky (Shift = 10 px) |
| Pero, Volné pero, Křivkové pero, Přidat / Odstranit / Převést bod | P (skupinu rozbalí pravé tlačítko na ikoně) |
| Pero: ukončit / uzavřít / smazat poslední bod / dočasně Přímý výběr | Enter nebo Esc / klik na první bod / Backspace / Ctrl |
| Výběr cesty, Přímý výběr / smazat / posun po pixelech | A / Delete / šipky (Shift = 10 px) |
| Načíst cestu jako výběr / skrýt cestu | `Ctrl+Enter` / `Ctrl+Shift+H` |
| Režim výběru | Shift = přidat, Alt = odečíst, Shift+Alt = průnik |
| Posun vybraných pixelů / duplikát / po pixelech | Přesun + tažení ve výběru / Alt + tažení / šipky (Shift = 10 px) |
| Přesun: vybrat vrstvu pod kurzorem | Ctrl + klik (nebo volba *Automatický výběr*) |
| Posun obrysu výběru | tažení uvnitř výběru nástrojem výběru, šipky |
| Upřesnit okraj | `Ctrl+Alt+R` |
| Volná transformace (Shift = poměr / po 15°, Alt = od referenčního bodu; pravé tlačítko = menu) | `Ctrl+Alt+T`, Enter / Esc |
| Při volné transformaci: zkreslit / zkosit (strana) / perspektiva (roh) | Ctrl / Ctrl+Shift / Ctrl+Shift+Alt + tažení úchytu |
| Transformovat znovu | `Ctrl+Shift+T` (v Chromu ji může zabrat prohlížeč – pak Úpravy → Transformovat → Znovu) |
| Velikost obrazu / Velikost plátna / Ořezat | `Ctrl+Alt+I` / `Ctrl+Alt+C` / `Ctrl+.` |
| Úrovně / Křivky / Odstín/sytost / Vyvážení barev / Černobílý | `Ctrl+L` / `Ctrl+M` / `Ctrl+U` / `Ctrl+B` / `Ctrl+Alt+Shift+B` |
| Invertovat / Odbarvit | `Ctrl+I` / `Ctrl+Shift+U` |
| Automatický tón / kontrast / barvy | `Ctrl+Shift+L` / `Ctrl+Alt+Shift+L` / `Ctrl+Shift+B` |
| Poslední filtr / Zeslabit poslední filtr nebo úpravu | `Ctrl+Alt+F` / `Ctrl+Shift+F` |
| Laso: uzavřít / smazat bod / zrušit | Enter, dvojklik nebo klik na počátek / Backspace / Esc |
| Vybrat vše / Odznačit / Znovu vybrat / Inverze | `Ctrl+A` / `Ctrl+D` / `Ctrl+Shift+D` / `Ctrl+Shift+I` |
| Prolnout výběr | `Shift+F6` (další úpravy v menu Výběr → Upravit) |
| Vymazat / Vyplnit popředím / pozadím | `Delete` / `Alt+Backspace` / `Ctrl+Backspace` |
| Kopírovat / Kopírovat sloučené / Vyjmout / Vložit | `Ctrl+C` / `Ctrl+Shift+C` / `Ctrl+X` / `Ctrl+V` |
| Vrstva kopírováním / vyjmutím | `Ctrl+J` / `Ctrl+Shift+J` |
| Upravovat masku / pixely vrstvy | `Ctrl+\` nebo klik na náhled masky / vrstvy |
| Velikost štětce / tvrdost (po 25 %) | `[` `]` / `Shift+[` `Shift+]` |
| Panel Štětec (tvar a dynamika) | `F5` |
| Prohodit / výchozí barvy | `X` / `D` |
| Posun pohledu | dva prsty na touchpadu (všemi směry), kolečko myši (Shift = vodorovně), mezerník + tažení, prostřední tlačítko |
| Zoom (k místu kurzoru) | sevření prstů, `Ctrl` / `Cmd` / `Alt` + kolečko nebo dva prsty, `Ctrl++` / `Ctrl+-`, `Ctrl+0` přizpůsobit, `Ctrl+1` pixel na pixel |
| Pravítka | `Ctrl+R` |
| Pomocné prvky / vodítka / přichytávání / zamknout vodítka | `Ctrl+H` / `Ctrl+;` / `Ctrl+Shift+;` / `Ctrl+Alt+;` |
| Mřížka / přichytávat k mřížce | `Ctrl+'` / `Ctrl+Shift+'` |
| Nové vodítko / posun / smazání | tažení z pravítka / tažení nástrojem Přesun (nebo s Ctrl) / vytažení mimo plátno |
| Krok zpět / vpřed | `Ctrl+Z` / `Ctrl+Shift+Z`, `Ctrl+Y` |
| Předvolby (paměť historie, mřížka) | `Ctrl+K` |
| Nová vrstva | `Alt+Shift+N` |
| Sloučit dolů (na skupině = sloučit skupinu) / Sloučit viditelné | `Ctrl+E` / `Ctrl+Shift+E` (Zploštit obraz v menu Vrstva) |
| Seskupit / zrušit seskupení | `Ctrl+G` / `Ctrl+Shift+G` |
| Ořezová maska (vytvořit / uvolnit) | `Ctrl+Alt+G` |
| Skrýt / zobrazit vybrané vrstvy | `Ctrl+,` |
| Výběr více vrstev | Shift+klik (rozsah), Ctrl/Cmd+klik (přidat / odebrat) v panelu Vrstvy, `Ctrl+Alt+A` všechny |
| Uspořádat vrstvy | `Ctrl+]` / `Ctrl+[`, se `Shift` zcela nahoru / dolů |
| Nový / Otevřít (i více souborů) / Otevřít a vložit | `Ctrl+Alt+N` / `Ctrl+O` / `Ctrl+Shift+O` |
| Uložit projekt / Uložit jako PSD / Export PNG | `Ctrl+S` / `Ctrl+Shift+S` / `Ctrl+Alt+S` (JPG a WEBP v Soubor → Exportovat jako) |

**Úpravy obrazu** (Obraz → Úpravy): jas/kontrast, úrovně (s histogramem, po kanálech, *Automaticky* / *Kontrast*), křivky
(graf: klik přidá bod, tažení posouvá, odtažení mimo graf smaže; pole Vstup / Výstup; po kanálech), expozice, živost,
odstín/sytost (i kolorovat), vyvážení barev (stíny / střední tóny / světla, zachovat světlost), černobílý (váhy šesti barev,
tónování), fotofiltr, invertovat, posterizace, práh, mapa přechodu (přes editor přechodů) a odbarvit; v menu Obraz také
automatický tón, kontrast a barvy. Úprava se ukazuje přímo ve vrstvě (vypínač *Náhled*), *OK* je jeden krok historie,
Zrušit / Esc vrátí originál; dvojklik na posuvník vrátí výchozí hodnotu. Upravuje se aktivní vrstva – jen ve výběru
(měkký okraj výběru upraví napůl), v režimu úprav masky maska. Textovou vrstvu úprava zrastruje (jen po OK).

**Filtry** (menu Filtr): rozostření (průměr, Gaussovské, rámečkové, pohybem, radiální otočením / přiblížením), zkreslení
(sevření, polární souřadnice, zvlnění, kulovitost, zkroucení), šum (přidat šum, odstranit skvrny, medián), pixelizace (mozaika),
vykreslit (mraky z barvy popředí a pozadí), zostření (zostřit, zostřit více, maska rozostření), stylizace (reliéf, najít
hrany, solarizace) a další (horní propust, posun, barva na alfu). Zkreslení a radiální rozostření mají střed uprostřed
výběru (bez výběru uprostřed vrstvy).
Stejně jako úpravy se ukazují přímo ve vrstvě, *OK* je jeden krok historie, filtrují jen výběr (rozostření bere v potaz
i okolí výběru) a v režimu úprav masky nebo na vrstvě úprav masku. Dialog si pamatuje poslední nastavení, *Poslední filtr*
(`Ctrl+Alt+F`) ho zopakuje bez dialogu. *Úpravy → Zeslabit…* (`Ctrl+Shift+F`) prolne poslední filtr nebo úpravu obrazu
s původním stavem (krytí a režim) – jen dokud je posledním krokem historie. Rozostření průhledné okolí neztmaví. U velkých
obrázků (nad 0,6 Mpx ve výběru) ukazuje náhled během změn nejdřív zmenšenou verzi a po čtvrt sekundy bez změn plné rozlišení;
*OK* vždy počítá v plném rozlišení. Totéž platí pro úpravy obrazu. Filtry i úpravy se počítají na pozadí (Web Worker), takže
rozhraní během výpočtu nezamrzá; když potvrzení trvá déle, ukáže se „Počítám…“ a do konce výpočtu se nedá nic dělat.
Velké filtry, které závisí jen na okolí pixelu (rozostření, medián, doostření, horní propust, hrany, reliéf, solarizace,
barva do alfy), se od 1 Mpx dělí na vodorovné pruhy a počítají ve více workerech najednou (podle počtu jader, nejvýš 6).

**Vrstvy úprav** (Vrstva → Nová vrstva úprav, nebo tlačítko s půlkruhem dole v panelu Vrstvy): stejné úpravy jako v Obraz →
Úpravy, ale nedestruktivně – vrstva upraví všechno pod sebou a jde kdykoli změnit (dvojklik na její ikonu v panelu nebo
Vrstva → Upravit obsah vrstvy…), skrýt, ztlumit krytím nebo smazat. Vrstva má masku (z výběru, bez něj odkrývá vše); štětec,
guma, přechod i úpravy na vrstvě úprav pracují s maskou. Ořezaná vrstva úprav (`Ctrl+Alt+G`) upraví jen vrstvu pod sebou,
ve skupině s krytím pod 100 % nebo jiným režimem jen obsah skupiny. *Sloučit dolů* úpravu zapeče do vrstvy pod ní.

**Výplňové vrstvy** (Vrstva → Nová výplňová vrstva → Barva / Přechod / Vzorek): vrstva přes celé plátno s maskou, výplň jde
kdykoli změnit dvojklikem na náhled. Kreslení do výplňové vrstvy ji zrastruje (jako text).

**PSD (Photoshop):** soubory `.psd` jde otevřít (Soubor → Otevřít nebo přetažením) a uložit (Soubor → Uložit jako PSD,
`Ctrl+Shift+S`). Převádí se vrstvy, skupiny, názvy, viditelnost, krytí i krytí výplně, režimy prolnutí, poloha, masky vrstev,
ořezové masky, zámky, možnosti prolnutí (Prolnout, pokud, kanály, vykrojení – hluboké se otevře jako mělké), alfa kanály, vrstvy úprav (všech 13 druhů, které editor umí) a výplňové vrstvy (barva, přechod, vzorek), styly vrstvy (úkos a reliéf, satén, stíny, záře, tah barvou, překrytí barvou, vícebarevným přechodem
a vzorkem, i s režimy prolnutí); použité vzorky se uloží do souboru; soubor obsahuje i sloučený náhled.
**Textové vrstvy** z Photoshopu jde upravovat jako text (písmo, velikost, řez, barva, zarovnání): dokud se text nezmění,
ukazuje přesně pixely z Photoshopu, při první úpravě ho editor vykreslí sám na stejném účaří. Otočený, deformovaný nebo svislý
text zůstane obrázkem. Text z editoru se do PSD ukládá jako textová vrstva (Photoshop ho zobrazí a při úpravě vykreslí po svém).
Co editor neumí – šumové přechody, středy mezi zastávkami přechodu, reliéf tahu, textura a obrys úkosu, obrys saténu, otočení vzorku,
ostatní vrstvy úprav (míchání kanálů, výběrová barva, vyhledání barev), úpravy jednotlivých barev v odstínu/sytosti, tvary
a vektorové masky, 3D režimy prolnutí – se při otevření vypíše; inteligentní objekty se otevřou jako obrázek. Pro úplné uchování práce je
dál nejlepší vlastní formát `.ptsp`.

**Více dokumentů:** každý nový nebo otevřený soubor má vlastní záložku s vlastní historií, zoomem a výběrem.
Klik na záložku přepne, × nebo prostřední tlačítko zavře (s neuloženými změnami – tečka u názvu – se zeptá),
Soubor → Zavřít zavře aktivní. Soubory přetažené na lištu záložek se otevřou jako nové dokumenty.
Kopírovat / vložit funguje i mezi záložkami.

Obrázky přetažené na plátno nebo vložené ze schránky (`Ctrl+V`) se přidají do aktuálního dokumentu jako nová vrstva.
Vrstvy se přejmenují dvojklikem, pořadí se mění přetažením, pravé tlačítko otevře kontextové menu vrstvy,
Ctrl+klik na náhled vybere pixely vrstvy. Štětec, guma, plechovka a přechod kreslí jen uvnitř výběru.

**Masky:** ikona masky v patičce panelu Vrstvy přidá masku (s výběrem jen vybranou oblast, Alt = opačně), další volby jsou
v menu Vrstva → Rastrová maska. Při úpravě masky štětec černou skrývá a bílou odkrývá, guma kreslí barvou pozadí.
Na náhledu masky: Shift+klik = vypnout/zapnout, Ctrl+klik = výběr z masky, pravé tlačítko = menu masky.
Ve vzorníku klik nastaví barvu popředí, Alt+klik barvu pozadí, pravé tlačítko barvu smaže; **+** na konci vzorníku
(i nabídka ≡) přidá barvu popředí. *Načíst vzorník…* přidá nebo nahradí barvy ze souboru Photoshopu (.aco), Adobe
Swatch Exchange (.ase) nebo GIMP (.gpl) – CMYK a Lab se převedou na RGB. Vzorník si pamatuje prohlížeč,
*Obnovit výchozí* ho vrátí.
Plechovka a přechod v režimu úprav masky kreslí do masky jasem barvy (stejně jako štětec). Plechovka umí vyplnit
i vzorkem (*Výplň: Vzorek*, dlaždice od počátku dokumentu; do masky ne).

**Razítko (S):** Alt+klik nastaví zdroj (může být i v jiném otevřeném dokumentu), tah pak kreslí obraz ze zdroje
posunutý stejně jako kurzor – křížek ukazuje, odkud se právě bere. *Zarovnané* drží posun i pro další tahy, bez něj
začne každý tah znovu ze zdrojového bodu. *Vzorek:* aktuální vrstva, aktuální a nižší, nebo všechny vrstvy (vždy stav na
začátku tahu). Velikost, krytí, tvar a dynamiku špičky (panel Štětec) sdílí se štětcem, je tu i režim prolnutí, *Tok*
a tlak pera (krytí, velikost); kreslí jen ve výběru, v režimu úprav masky klonuje masku. *Náhled zdroje* ukazuje uvnitř kruhu štětce, co tah v tom místě nakreslí (i u retušovacího štětce).
**Vzorkové razítko** (ve stejné skupině) kreslí vybraným vzorkem z knihovny – zarovnané navazuje na
dlaždice v celém dokumentu, jinak začíná v místě tahu.

**Retušovací štětce (J):** *Retušovací štětec* se ovládá jako razítko (Alt+klik = zdroj, zarovnané, vzorek vrstev), ale po
puštění tahu převezme ze zdroje jen texturu – barva a jas se plynule napojí na okolí, takže záplata nesedí jako cizí
kus. *Bodový retušovací štětec* nepotřebuje zdroj: stačí přetřít vadu (místo se během tahu ztmaví) a po puštění se
v okolí najde podobné místo a vada se zaretušuje. *Vzorek všech vrstev* dovolí retušovat na samostatnou prázdnou
vrstvu. Oba používají tvar a dynamiku špičky z panelu Štětec (měkká špička napojí retuš plynule) a tlak pera.
Retušuje se jen ve výběru a jen pixely (ne maska).

**Záplata (J):** nakreslete kolem vady výběr (mimo výběr nástroj kreslí jako laso, Shift / Alt přidá / odebere) a
přetáhněte ho na zdravé místo – v režimu *Zdroj* se vada nahradí texturou z místa, kam výběr pustíte, a barvy se napojí
na okolí. V režimu *Cíl* se naopak vybrané místo přenese tam, kam ho přetáhnete. Během tažení je vidět náhled.

**Rozostření, Zostření, Rozmazání, Zesvětlení, Ztmavení, Houba:** štětec s nastavitelnou *Tvrdostí* (0 % = měkký okraj
od středu). Rozostření a zostření mají *Sílu* a volbu *Ze všech vrstev* (jde tak pracovat na prázdné vrstvě nad obrazem).
*Rozmazání* táhne barvu ve směru tahu (*Síla* = jak daleko), *Malování prstem* začne barvou popředí. *Zesvětlení* a
*Ztmavení* působí podle *Rozsahu* na stíny, střední tóny nebo světla, *Expozice* = síla, *Chránit tóny* zachová odstín
a sytost. *Houba* barvy odbarví nebo nasytí (*Tok*), *Živost* chrání už syté barvy před přesycením. Přejíždění v jednom tahu
efekt nesčítá, další tah ano. Tlak pera může ovládat *sílu* (expozici, tok) a *velikost*. Pracuje se jen ve výběru, zamčená průhlednost se dodrží, v režimu úprav masky se upravuje
maska (kromě houby). Celý tah je jeden krok historie.

**Nahrazení barvy (B):** štětec přebarví barvou popředí jen pixely podobné vzorkované barvě, jas zůstane (stíny a kresba
nezmizí). *Režim* odstín / sytost / barva / světlost, *Vzorkování* průběžně (pod křížkem uprostřed štětce) / jednou / barva
pozadí, *Omezení* souvislé / nesouvislé, *Tolerance* a *Vyhlazování* (měkký přechod na okraji tolerance). Alt+klik nabere
barvu popředí.

**Červené oči (J):** klik do zornice ji odbarví a ztmaví (opraví se červená oblast spojená s místem kliku, odlesk zůstane),
tažení obdélníku opraví všechny červené pixely v něm. *Velikost zornice* = citlivost, *Ztmavení* = jak tmavá zornice bude.

**Vzorkovač barev (I):** klik přidá až 4 body, jejichž barva (RGB) se průběžně ukazuje v liště voleb; tažením se body
posouvají, Alt+klik bod smaže. Velikost vzorku a zdroj (vrstva / aktuální a nižší / všechny vrstvy) jako u kapátka.
**Pravítko (I):** tažením změří úsečku – v liště počátek X, Y, rozměry Š, V, úhel Ú a délka D; konce jde přetáhnout,
Shift = po 45°. *Narovnat vrstvu* otočí aktivní vrstvu (s výběrem vybrané pixely), aby úsečka byla vodorovná (nebo svislá).
*Narovnat obraz* otočí celý dokument (všechny vrstvy); se zaškrtnutým *Oříznout* (výchozí) se zároveň ořízne na největší
obdélník se stejným poměrem stran bez průhledných rohů – jeden krok historie. Libovolný úhel jde zadat i přes
Obraz → Transformovat → Libovolně… (po / proti směru hodinových ručiček, volitelně s ořezem; bez ořezu se plátno zvětší).
Body vzorkovače i pravítko patří dokumentu a do historie se nezapisují.

**Text:** klik nástrojem Text (T) založí bodový text a píše se přímo na plátně (víc řádků přes Enter). Tažení
nástrojem vytvoří **odstavcový text** v rámečku – text se zalamuje do jeho šířky, řádky, které se nevejdou na výšku,
se skryjí (v rohu rámečku se ukáže ⊞); rámeček jde během psaní měnit úchyty na pravé a spodní hraně a v rohu.
Kurzor jde umístit klikem, výběr tažením myší nebo se Shiftem, dvojklik vybere slovo.
Písmo, řez, velikost, barva, řádkování a zarovnání jsou v liště voleb – během psaní se mění naživo, bez psaní mění
aktivní textovou vrstvu. **Panel Text** (Okno → Znak / Odstavec, ikony Tt a ¶ v doku, tlačítko v liště voleb) přidává
*prostrkání* (tisíciny velikosti písma), *verzálky*, *podtržení* a *přeškrtnutí*, zarovnání *do bloku* (u odstavcového
textu – poslední řádek odstavce vlevo), *odsazení* zleva, zprava a prvního řádku, *mezeru před* a *za* odstavcem
(odstavce = řádky oddělené Enter), rozměry rámečku a převod bodového textu na odstavcový a zpět. Nastavení platí pro
celou textovou vrstvu a převádí se i do PSD (odstavcový text jako rámečkový text Photoshopu). Textová vrstva zůstává upravitelná i po přesunu, změně velikosti obrazu a uložení projektu;
štětec, výplň, transformace apod. ji nejdřív zrastrují (samostatný krok historie, jde vrátit). Vrstva → Rastrovat ji převede ručně.

**Skupiny:** Ctrl+G vloží aktivní vrstvu do nové skupiny, ikona složky v patičce panelu založí prázdnou skupinu.
Vrstvy se do skupiny přetahují na řádek skupiny (horní okraj řádku = nad skupinu), šipka u skupiny ji sbalí.
Skrytí, krytí a režim prolnutí skupiny platí pro celý obsah; nástroj Přesun posouvá celou skupinu;
nová skupina má režim *Průchod* (vrstvy uvnitř se prolínají i s tím, co je pod skupinou; krytí a maska skupiny pak výsledek
jen ztlumí), v režimu *Normální* a ostatních se obsah skupiny nejdřív složí zvlášť (izolovaně);
Ctrl+[ / Ctrl+] na okraji skupiny vrstvu ze skupiny vyřadí. Smazání skupiny smaže i obsah.
**Maska skupiny** (aktivní skupina + ikona masky v patičce nebo Vrstva → Rastrová maska): skryje část celého obsahu skupiny.
Pokrývá plátno dokumentu (mimo ni je obsah skrytý), posouvá se spolu s obsahem skupiny a upravuje se jako maska vrstvy
(klik na náhled vedle ikony složky, štětec, plechovka, přechod, filtry i úpravy obrazu). *Sloučit skupinu* (`Ctrl+E`) ji
použije; *Použít masku* je jen u vrstev. Ukládá se do projektu i PSD.

**Režimy prolnutí:** všech 27 režimů Photoshopu (i Rozpustit, Lineární ztmavení / zesvětlení, Tmavší / Světlejší barva,
Jasné, Lineární a Kolíkové světlo, Tvrdé míchání, Odečíst, Dělit) – u vrstev, skupin, stylů vrstvy, štětce, razítek,
plechovky, přechodu i *Zeslabit*. **Možnosti prolnutí…** (kontextové menu vrstvy, nabídka ≡ panelu Vrstvy, Vrstva → Styl
vrstvy): režim, krytí a krytí výplně, *Kanály* R / G / B (vypnutý kanál vrstva nemění), *Vykrojení* (mělké = vrstva
s nízkým krytím výplně vykrojí díru až na začátek skupiny, hluboké až na průhlednost) a *Prolnout, pokud* – šedá nebo kanál,
jezdce *Tato vrstva* (které pixely vrstvy jsou vidět) a *Podkladová vrstva* (přes které pixely podkladu); Alt + tažení
rozdělí jezdec na dvě poloviny a mezi nimi se vrstva prolíná postupně, dvojklik vrátí celý rozsah. Změny jsou vidět
hned, OK je jeden krok historie.

**Cesty a pero:** *Pero* (P) – klik přidá rohový bod, tažení hladký bod s úchyty (Alt během tažení bod zlomí, Shift
= po 45°), klik na první bod podcestu uzavře, Enter / Esc kreslení ukončí, Backspace smaže poslední bod; klik na koncový
bod otevřené podcesty na ni naváže. S volbou *Automaticky přidat / odebrat* klik na úsek přidá bod a klik na bod ho
odebere; *Gumová čára* ukazuje další úsek za kurzorem. *Volné pero* proloží tah myší křivkami (*Tolerance* v px
obrazovky, konec u začátku cestu uzavře). *Křivkové pero* klade body s automatickými úchyty – křivka vede hladce přes
body; Alt nebo dvojklik = rohový bod, tažení bodu ho posune, klik na úsek přidá bod. *Přidat / Odstranit kotevní bod*
a *Převést bod* (klik na hladký bod = rohový, tažení z bodu = nové úchyty, tažení úchytu ho odpojí). *Přímý výběr* (A)
vybírá body (Shift = přidat, obdélníkem), táhne body, úchyty (Alt = zlomit bod) i úseky (křivku ohne, rovný úsek
posune), Delete maže body, šipky posouvají. *Výběr cesty* (A) vybírá celé podcesty (klik dovnitř nebo na obrys,
obdélník), táhne je (Alt = kopie), maže a v liště mění jejich operaci (Sjednotit / Odečíst / Průnik / Vyloučit – platí
pro výběr i vyplnění). Ctrl s perem nebo kotevními nástroji dočasně přepne na Přímý výběr. **Panel Cesty**: pero kreslí
do aktivní cesty, bez ní do *Pracovní cesty* (kurzívou, nová nahradí starou); dvojklik na název přejmenuje (pracovní
cestu tím uloží), klik do prázdna cestu skryje. Patička: *Vyplnit* barvou popředí a *Obtáhnout* štětcem (Alt = dialog
s obsahem, krytím, prolnutím / nástrojem a simulací tlaku), *Načíst jako výběr* (i Ctrl+klik na cestu, se Shift /
Alt přidat / odečíst), *Pracovní cesta z výběru* (Alt = tolerance), *Nová*, *Smazat*; nabídka ≡ má i *Vytvořit
výběr…* s prolnutím a operací. Cesty se transformují s obrazem (velikost, plátno, otočení, oříznutí) a ukládají do
projektu i PSD (uložené i pracovní cesta; názvy v PSD bez diakritiky).

 RGB a jednotlivé barevné kanály s náhledy (`Ctrl+2` = RGB, `Ctrl+3` / `4` / `5` =
červený / zelený / modrý). Klik na barevný kanál ho zobrazí šedě, Shift+klik nebo oko přidá / ubere další (zobrazí se
barevně). Zobrazení jednoho kanálu je jen pohled – kreslí se dál do celé vrstvy. **Alfa kanály** (ikona listu v patičce,
nabídka ≡ panelu): *Nový*, *Duplikovat* (i barevný kanál – vznikne alfa kanál z jeho hodnot), *Smazat* (i přetažením
řádku na ikonu listu / koše), dvojklik na název přejmenuje, dvojklik na náhled otevře *Možnosti kanálu* (název, barva
a krytí překryvu). Klik na alfa kanál ho vybere k úpravám – štětec, guma, plechovka, přechod, razítka, filtry i úpravy
obrazu pak kreslí do kanálu (bílá = vybráno, černá = nevybráno); s okem u RGB se kanál ukáže jako barevný překryv nad
obrazem. Ctrl+klik na kanál načte výběr (Ctrl+Shift = přidat, Ctrl+Alt = odečíst, Ctrl+Shift+Alt = průnik), i z barevného
kanálu nebo RGB (podle jasu). Výběr → **Uložit výběr…** uloží výběr do nového kanálu nebo do existujícího (nahradit,
přidat, odečíst, průnik), **Načíst výběr…** načte výběr z alfa kanálu, průhlednosti nebo masky aktivní vrstvy (s inverzí
a operací s aktuálním výběrem). Alfa kanály se ukládají do projektu i PSD (s názvy a barvou překryvu; jen 8bitové RGB).

**Rychlá maska** (`Q` nebo ikona pod barvami v nástrojích): výběr se ukáže jako průsvitný červený překryv přes nevybrané
oblasti a dá se upravovat čímkoli, co kreslí – černá výběr ubírá, bílá přidává, šedá = částečný výběr; funguje i rozostření
a další filtry. Další `Q` převede masku zpět na výběr. Dvojklik na ikonu (nebo Výběr → Možnosti rychlé masky) nastaví
barvu, krytí a zda barva označuje *maskované* nebo *vybrané* oblasti (volby se pamatují). Rychlá maska je v panelu Kanály
jako dočasný kanál kurzívou; vstup i výstup jsou kroky historie.

**Více vrstev najednou:** vybrané vrstvy jde naráz seskupit (`Ctrl+G`, skupina vznikne na místě nejvyšší z nich),
sloučit (`Ctrl+E` = Sloučit vrstvy), smazat a posouvat nástrojem Přesun nebo šipkami. Vlastnosti (krytí, režim) se mění
u všech vybraných vrstev.

**Zarovnání:** tlačítka v liště nástroje Přesun (a menu Vrstva → Zarovnat / Rozmístit) zarovnávají obsah vybraných vrstev
– k výběru, je-li nějaký, jinak k sobě navzájem, jedna vrstva k plátnu. *Další možnosti zarovnání* (… v liště) přepnou
zarovnání *k plátnu* nebo *ke klíčovému objektu* (aktivní vrstva zůstane na místě). *Stejné mezery* potřebují aspoň
tři vrstvy, *Uspořádat do mřížky* (ikona mřížky) rozloží vybrané vrstvy do sloupců se stejnou buňkou.

**Nástroj Přesun – další volby:** *Automatický výběr* (nebo Ctrl+klik) vybere a posune vrstvu pod kurzorem, s volbou
*Skupina* její nejvyšší skupinu. *Transformační úchyty* ukážou rámeček vrstvy (výběru) – tažení úchytu spustí volnou
transformaci (Enter potvrdí a vrátí Přesun). *Vzdálenosti* ukazují během tažení odstup od okolních vrstev a okrajů
dokumentu. *Uložit vybrané vrstvy* (ikona stažení) uloží každou vybranou vrstvu oříznutou na obsah jako PNG (více vrstev
v ZIP). **Propojit vrstvy** (ikona řetězu v patičce panelu, menu Vrstva nebo kontextové menu): propojené vrstvy se
posouvají spolu (myší, šipkami); klik na řetěz u propojené vrstvy propojení zruší. **Barevné štítky** (kontextové menu
vrstvy → Barva) podbarví buňku s okem. Propojení i štítky se ukládají do projektu i PSD.

**Panel Vrstvy – nabídka ≡:** *Filtr vrstev* (druh – pixelové, úpravy, text, výplně, skupiny, propojené, se štítkem –
a část názvu), *Zámek vrstev…* (dialog pro vybrané vrstvy), *Zmenšit / Zvětšit náhledy* (tři velikosti) a náhledy
*podle vrstvy* (oříznuté na obsah) nebo *podle dokumentu*; nastavení náhledů si pamatuje prohlížeč.

**Snímky historie** (nabídka ≡ panelu Historie → *Nový snímek…*): úplná kopie dokumentu nad seznamem kroků. Klik na snímek
ho obnoví jako nový krok historie (jde vrátit), dvojklik přejmenuje, křížek smaže. **Obraz → Duplikovat…** otevře kopii
dokumentu v nové záložce (volitelně jen sloučený obraz).

**Ořezová maska** (`Ctrl+Alt+G` nebo Alt+klik na vrstvu v panelu): vrstva je vidět jen tam, kde má pixely vrstva pod ní (základ – v panelu podtržený,
ořezaná vrstva má šipku). Základem může být i skupina – ořezané vrstvy jsou pak vidět jen na viditelném obsahu skupiny
(včetně její masky). Krytí, režim a viditelnost základu platí pro celou ořezovou masku.

**Štětec:** *Tok* = kolik barvy přidá každý otisk – přejíždění v jednom tahu barvu sčítá až do *Krytí* (tok 100 % kreslí
hned plným krytím). *Airbrush* přidává barvu, i když se kurzor nehýbe (s tokem pod 100 %). *Vyhlazení* zklidní roztřesený
tah (čára se táhne za kurzorem, po puštění dojede do konce). Tlak pera (jen u pera, myš a dotyk mají plný tlak) může
ovládat *krytí* (místo se při přejetí nesčítá – platí nejsilnější tlak) a *velikost*.

**Panel Štětec** (`F5`, Okno → Štětec, ikona štětce v doku nebo klik na náhled špičky v liště voleb): tvar a dynamika
sdílené Štětcem, Gumou, Tužkou, razítky a retušovacími štětci, prohlížeč si je pamatuje. *Předvolby* = uložené kombinace
velikosti, tvaru a dynamiky s náhledem tahu: vestavěné (kulatý tvrdý a měkký, kaligrafický, sprej, hvězdičky, křída,
lístky) a vlastní – tlačítko **+** nebo *Nová předvolba štětce…* v nabídce ≡ uloží aktuální nastavení (smazat křížkem);
předvolba odpovídající aktuálnímu nastavení je zvýrazněná. Nad nimi výběr špičky – kulatá tvrdá a měkká, vestavěné tvary
(čtverec, hvězda, křída) a vlastní tvary (smazat křížkem). *Tvar špičky*: velikost, tvrdost (jen kulatá špička, i v liště
voleb), úhel, kulatost a rozestup (v násobcích šířky otisku). *Dynamika tvaru*: kolísání velikosti s nejmenším průměrem
(platí i pro tlak pera), kolísání úhlu, úhel podle směru tahu, kolísání kulatosti. *Rozptyl*: posun otisků kolmo na tah
(s *Obě osy* i podél), počet otisků v bodě a jeho kolísání. *Přenos*: kolísání krytí (strop krytí otisku jako u tlaku)
a toku. *Barevná dynamika* (jen štětec a tužka na pixelech): kolísání mezi barvou popředí a pozadí, odstínu, sytosti
a jasu, *Čistota* (záporná ubírá sytost, kladná přidává); *Na každý otisk* – jinak se barva změní jen jednou za tah.
*Textura*: vybraný vzorek prosvítá tahem (tmavá místa ubírají barvu), dlaždice navazují na počátek dokumentu; měřítko,
hloubka, invertovat a režim *Násobit* (plynule) / *Odečíst* (zrnitě – slabá místa tahu zmizí). Platí i pro razítka. Dole je náhled tahu, dvojklik na posuvník vrátí výchozí hodnotu, nabídka ≡ panelu má *Výchozí štětec*.
Tužka kreslí otisky na středy pixelů – s tvrdostí 100 % ostře, s nižší měkce. **Úpravy → Definovat štětec…** udělá tvar špičky ze sloučeného obrazu
ve výběru (bez výběru z celého plátna): tmavé pixely kreslí, bílé a průhledné ne; tvar se ořízne na kresbu, delší strana
má nejvýš 500 px, uloží se do knihovny v prohlížeči a štětec ho hned použije ve velikosti tvaru.

**Tužka** kreslí bez vyhlazení (ostré pixely, s tvrdostí pod 100 % měkký okraj po pixelech; *Automatické mazání* = tah začatý na barvě popředí kreslí barvou pozadí).
**Guma** má *Režim* Štětec (měkce, se špičkou z panelu Štětec), Tužka (ostré pixely) a Blok (čtverec 16 px obrazovky,
plné krytí). **Lupa** má v liště výchozí směr (přiblížit / oddálit, Alt ho obrátí); Ruka i Lupa s volbou *Všechny
dokumenty* přenesou zoom a polohu i do ostatních záložek. **Kouzelná guma** jedním klikem vymaže oblast podobné barvy. **Guma pozadí** maže v kruhu štětce jen barvu podobnou té pod
středem štětce (křížek) – stačí vést střed po pozadí podél okraje objektu. Vzorkování průběžně / jednou (barva na začátku
tahu) / barva pozadí, omezení souvislé / nesouvislé, tolerance (na okraji tolerance maže jen zčásti) a *Chránit barvu
popředí*. **Úpravy → Obrys…** obtáhne okraj výběru (bez výběru okraj
obsahu vrstvy) barvou popředí – uvnitř, na střed nebo vně, s kulatými rohy.

**Zámky** (tlačítka „Zámek:“ v panelu Vrstvy, platí i pro celou skupinu): *průhledné pixely* – kreslí se jen tam, kde už něco je
(Delete pak maže barvou pozadí); *obrazové pixely* – nejde kreslit, mazat ani transformovat (maska jde dál upravovat);
*pozice* – vrstvu nejde posunout; *vše* – všechny tři zámky. Zámky se ukládají do projektu.

**Velké obrázky a paměť:** při úpravách se překresluje jen změněná oblast a vrstvy pod / nad upravovanou vrstvou se drží
předskládané (i uvnitř skupin se 100 % a režimem Normální), takže kreslení zůstává plynulé i u velkých dokumentů s mnoha
vrstvami; změna krytí, režimu nebo posun vrstvy přeskládá jen plochu té vrstvy. Historie drží kopie pixelů – nad limitem
(výchozí 1 GB na dokument, Úpravy → Předvolby, `Ctrl+K`) se zahazují nejstarší kroky; panel Historie ukazuje obsazenou paměť,
v jeho nabídce ≡ je *Vymazat historii*. Kouzelná hůlka a magnetické laso (mapa hran, přichycení, hledání cesty) se počítají
ve vlastním workeru, který si drží obraz dokumentu – laso tak zůstává plynulé i u velkých fotek.

**Automatické ukládání:** dokumenty s neuloženými změnami se průběžně (pár sekund po poslední úpravě a při odchodu ze stránky)
zálohují do úložiště prohlížeče. Po pádu nebo zavření bez uložení editor při dalším spuštění nabídne jejich obnovu.
Záloha zmizí po uložení projektu (`Ctrl+S`) nebo zavření záložky.

**Styly vrstvy** (Vrstva → Styl vrstvy…, tlačítko *fx* v panelu Vrstvy nebo klik na odznak *fx* u vrstvy): úkos a reliéf
(vnitřní / vnější úkos, reliéf, polštářový reliéf; hladký nebo dláto; hloubka, směr, velikost, změkčení, úhel a výška světla,
světla a stíny s vlastní barvou, krytím a režimem), tah (vně / na střed / uvnitř), vnitřní stín, vnitřní záře (od okraje nebo
ze středu), satén (lesk z posunutých kopií tvaru), překrytí barvou, překrytí vzorkem (vzorek se posouvá s vrstvou, měřítko),
překrytí přechodem (libovolný přechod z editoru; lineární, kruhový, úhlový, zrcadlený,
kosočtverečný; úhel, měřítko), vnější záře a vržený stín. V dialogu se efekty zapínají vlevo a nastavují vpravo; stíny, záře a překrytí mají vlastní režim
prolnutí (stín výchozí *Násobit*, záře *Závoj*). Změny se ukazují hned, *OK* je jeden krok historie, Esc vrátí původní stav.
Jednotlivé efekty jde otevřít i z menu Vrstva → Styl vrstvy. Styl se počítá z obsahu vrstvy, takže se přizpůsobí kreslení
i textu. *Vymazat styl vrstvy* styly odebere, sloučení vrstvy styly „zapeče“ do pixelů.

**Výplň** (panel Vrstvy, vedle zámků): krytí výplně – na rozdíl od krytí vrstvy ztlumí jen obsah a vnitřní styly (překrytí,
vnitřní stín a záře, úkos), vržený stín, vnější záře a tah zůstanou. S výplní 0 % tak zbude jen styl (např. obrys nebo stín
textu). Vržený stín je pod obsahem vrstvy vykrojený jako ve Photoshopu.

**Editor přechodů** (klik na náhled přechodu v liště nástroje Přechod, nebo pole *Přechod* v překrytí přechodem): knihovna
přechodů nahoře, pod ní pruh se zastávkami – barevné pod pruhem, krytí nad ním. Klik do prázdného místa přidá zastávku, tažením
se posouvá, odtažením od pruhu se smaže; vybraná zastávka má pole pro barvu / krytí a polohu. Potvrzený přechod se v nástroji
Přechod objeví jako předvolba *Vlastní*. *Přidat do knihovny* (s názvem) přechod uloží v prohlížeči natrvalo; vlastní přechody
v knihovně jde smazat křížkem (po najetí myší).

**Vzorky:** *Úpravy → Definovat vzorek…* uloží sloučený obraz ve výběru (bez výběru celé plátno, nejvýš 1000 × 1000 px) do
knihovny vzorků v prohlížeči. *Úpravy → Vyplnit vzorkem…* vyplní výběr (bez výběru celou vrstvu) dlaždicemi vybraného vzorku
zarovnanými na počátek dokumentu. Výběr vzorků ukazuje vestavěné vzorky (šachovnice, pruhy, puntíky, mřížka, cihly, šum,
plátno), vlastní vzorky (smazat křížkem) a vzorky z otevřených souborů. Projekt `.ptsp` i PSD nesou použité vzorky s sebou,
takže se otevřou správně i jinde.

**Slučování:** *Sloučit dolů* vykreslí aktivní vrstvu (s krytím, režimem prolnutí a maskou) do vrstvy pod ní; výsledek si ponechá
název, krytí a režim spodní vrstvy (jako ve Photoshopu). *Sloučit viditelné* spojí viditelné vrstvy do jedné, skryté zůstanou.
*Zploštit obraz* složí vše na bílé pozadí velikosti plátna a skryté vrstvy zahodí (po potvrzení).

**Vodítka a přichytávání:** vodítko vznikne tažením z horního (vodorovné) nebo levého (svislé) pravítka, nebo přes
Zobrazení → Nové vodítko… (orientace a poloha v px). Nástrojem Přesun (s jiným nástrojem se stisknutým Ctrl) jde vodítko
posunout, vytažením zpět na pravítko nebo mimo plátno se smaže. Přidání, posun i smazání jsou kroky historie. Vodítka
se přepočítají při změně velikosti obrazu a plátna, oříznutí, otočení a převrácení a ukládají se do projektu i PSD.
*Přichytávání* (Zobrazení → Přichytit k: vodítka, mřížka, vrstvy, hranice dokumentu) přitahuje na 8 px obrazovky okraje
obdélníkového / eliptického výběru, rámeček oříznutí, konce pravítka, nová vodítka a při posunu nástrojem Přesun okraje
nebo střed obsahu vrstvy (i vybraných pixelů) – k vodítkům, čarám mřížky (i dílkům), okrajům a středu dokumentu a okrajům
a středům obsahu ostatních vrstev. *Pomocné prvky* (`Ctrl+H`) skryjí vodítka, mřížku i okraje výběru, *Zamknout vodítka*
zabrání jejich posunu. Nastavení menu Zobrazení si prohlížeč pamatuje.

**Mřížka** (Zobrazení → Zobrazit → Mřížka, `Ctrl+'`): čáry od počátku dokumentu, slabší dílky mezi nimi. Vzdálenost čar,
počet dílků, styl (čáry, čárkovaně, tečky) a barva jsou v Úpravy → Předvolby (`Ctrl+K`). Při oddálení se příliš husté
dílky (případně i hlavní čáry) vynechají.

**Panel Navigátor** (záložka vedle Info, ikona kompasu v doku nebo Okno → Navigátor): zmenšený náhled dokumentu
s červeným rámečkem viditelné části. Klik mimo rámeček tam přesune pohled, tažením (i rámečku) se pohled posouvá,
kolečko nad náhledem přibližuje. Dole je zvětšení v procentech (Enter = použít), tlačítka − / + a posuvník.

**Narovnání v Oříznutí:** tlačítko *Narovnat* v liště nástroje Oříznutí, pak natáhnout čáru podél horizontu (nebo svislé
hrany). Obraz se otočí (krok historie) a rámeček oříznutí se nastaví na největší obdélník bez průhledných rohů – jde ho
ještě upravit, Enter ořízne. Další čára otočení nahradí (neotáčí se dvakrát), Esc otočení vrátí.

**Zkosit, zkreslit, perspektiva** (Úpravy → Transformovat, nebo volba *Režim* v liště během volné transformace):
*Zkosit* – strana klouže podél sebe, roh podél sousední strany; *Zkreslit* – rohy se posouvají volně, strana posune oba
své rohy; *Perspektiva* – tažení rohu posune zrcadlově i sousední roh (lichoběžník). Alt = souměrně (protější strana /
roh opačně). Ve volné transformaci stačí držet Ctrl (zkreslit), Ctrl+Shift na straně (zkosit), Ctrl+Alt (souměrně)
nebo Ctrl+Shift+Alt na rohu (perspektiva). Zkreslený rámeček jde dál posouvat, otáčet a zvětšovat; výsledek se
převzorkuje projektivně (během tažení rychlý náhled, po puštění plná kvalita). Platí pro vrstvu, vybrané pixely i pro
Výběr → Transformovat výběr. **Transformovat znovu** (`Ctrl+Shift+T`) zopakuje poslední potvrzenou transformaci
(i otočení o 90° a převrácení) na aktivní vrstvě nebo výběru; deformaci neopakuje.

**Referenční bod a menu transformace:** kroužek s křížkem uprostřed rámečku je referenční bod – kolem něj se otáčí
a od něj mění velikost s Alt. Jde ho přetáhnout (přichytává se) nebo umístit mřížkou 3 × 3 v liště na roh / stranu
/ střed rámečku. Pravé tlačítko na plátně během transformace otevře menu: přepnutí na Volnou transformaci, Zkosit,
Zkreslit, Perspektivu nebo Deformaci a otočení o 90° / 180° a převrácení – ty se v rozpracované transformaci jen
přidají (vše dohromady je pak jeden krok historie).

**Deformace** (Úpravy → Transformovat → Deformace, nebo *Režim* / menu během transformace): obraz se natáhne na
plochu s mřížkou 3 × 3. Tažení plochy ji ohne v místě kurzoru, rohy (čtverečky) posunou roh i s okolím, kulaté úchyty
u rohů mění zakřivení okrajů. V liště *Deformace:* jde zvolit předvolbu – Oblouk, Oblouk dolů / nahoru, Klenba,
Vypouklý, Lastura dolů / nahoru, Vlajka, Vlna, Ryba, Stoupání, Rybí oko, Nafouknout, Zmáčknout, Zkroutit – s orientací
(vodorovně / svisle), *Ohybem* a zkreslením *H* / *V* v % (−100 až 100); ohyb mění i kosočtverečný úchyt na plátně.
Tažení plochy nebo rohu předvolbu převede na vlastní deformaci (*Vlastní*), kterou jde dál upravovat. Deformuje se
vrstva, vybrané pixely i obrys výběru (Výběr → Transformovat výběr → Deformace); s ostatními režimy se kombinuje
(zkreslený rámeček nese síť s sebou). Během tažení je náhled velkých vrstev v nižším rozlišení, po puštění v plném.

**Perspektivní oříznutí** (ve skupině s Oříznutím, C): tažením se natáhne obdélník, nebo se čtyřmi kliknutími zadají
rohy; rohy pak jdou posouvat nezávisle (strany posouvají dva rohy, tažení uvnitř celý čtyřúhelník). Čtyřúhelník se
přiloží na plochu, která má být obdélníková (fasáda, papír, obraz na zdi) – Enter ji narovná a ořízne celý dokument
(všechny vrstvy, masky, alfa kanály). Š / V v liště = velikost výsledku v px, prázdné = podle delších stran
čtyřúhelníku; mřížka v perspektivě jde vypnout. Výběr, vodítka a řezy se při oříznutí zruší.

**Řezy** (nástroje Řez a Výběr řezu ve skupině s Oříznutím, C): *Řez* tažením vytvoří uživatelský řez (Shift = čtverec;
styl *Pevný poměr* / *Pevná velikost* s Š a V – pevná velikost se umístí klikem), *Řezy z vodítek* nahradí řezy mřížkou
z vodítek. Zbytek dokumentu vyplní automatické řezy (čárkovaně); řezy se číslují shora dolů a zleva doprava.
*Výběr řezu*: klik vybere řez, tažením se posouvá, úchyty mění velikost (Shift = poměr, Alt = od středu), šipky posouvají,
Delete maže. V liště: *Povýšit* (automatický řez na uživatelský), *Rozdělit…* (na sloupce a řádky), *Možnosti…* (název
pro export, přesná poloha a velikost), *Smazat*, *Smazat vše*. Řezy se přichytávají (Zobrazení → Přichytit k → Řezy),
skrývají (Zobrazení → Zobrazit → Řezy; nástroje řezů je ukazují vždy) a mažou (Zobrazení → Smazat řezy). Změny řezů jsou
kroky historie; řezy se přepočítají při změně velikosti, oříznutí, otočení a převrácení a ukládají se do projektu i PSD.
**Soubor → Exportovat jako → Řezy (ZIP)…** uloží každý řez jako PNG / JPG / WEBP (`<dokument>_<číslo>` nebo název řezu)
do jednoho ZIP souboru – volitelně jen uživatelské řezy.

**Panel Info** (záložka vedle Historie a Vzorníku, ikona ⓘ v doku nebo Okno → Info): barva pod kurzorem (RGB a hex,
ze všech viditelných vrstev), poloha kurzoru, rozměry dokumentu, velikost a poloha výběru, hodnoty vzorkovačů barev
a měření pravítka.

Levý panel nástrojů se v nízkém okně rozloží do dvou až tří sloupců.

Ve vývojovém režimu je editor dostupný v konzoli prohlížeče jako `window.editor`.

## Nasazení

- `npm run upload` – build a nahrání `dist/` na FTP do `/www/subdom/app/photoshop/` = https://app.makuderovi.cz/photoshop/
- balíček [`wedos-upload`](https://github.com/LorDOniX/wedos-upload), cíl v `package.json` pod klíčem `wedosUpload`, přístup na FTP v proměnných prostředí `WEDOS_FTP_HOST`, `WEDOS_FTP_USER`, `WEDOS_FTP_PASSWORD`
- nahrávají se jen změněné soubory (stav serveru v `build-data/upload.json`, patří do gitu); `npx wedos-upload --dry-run` vypíše změny, `--full` nahraje vše
