# Naby v0.1.2

[English](#english) · [Lietuviškai](#lt) · [License / Licencija](LICENSE)

## English

Naby is a free Windows app for analysing firings in Nabertherm kilns. It runs directly from your PC or a USB drive without installation.

**Note** · I built Naby for my own use. It may contain bugs.

**Privacy** · Naby does not connect to the internet or send your data to anyone. All data is processed locally.

**Compatibility** · Supports NTLog CSV files from Nabertherm Series 400 and 500 controllers. Compatibility has been verified only with the **AC590**.

### Run Naby

**Download for Windows** · Open [**Releases**](https://github.com/gediba/Naby/releases) on the GitHub project page. Under **Assets**, download `Naby.exe` to a writable folder on your PC or USB drive. Double-click it to start.

**Run from source** · Install Git, Node.js 22.12+, Rust 1.92+ (MSVC), Visual Studio C++ Build Tools, Windows SDK and WebView2 Runtime. Run these commands in PowerShell.

```powershell
git clone https://github.com/gediba/Naby.git Naby
cd Naby
npm ci
npm run tauri dev
```

To build a portable executable, run `npm run tauri build`. The output is `src-tauri/target/release/naby.exe`.

### Features

- Import one or more CSV files, detect new files automatically and skip duplicates.
- Manage multiple kilns with separate tags and settings for each.
- View actual and target temperatures, heating power and program segments.
- Estimate energy use and cost for each segment and the entire firing.
- Compare two firing curves and see where the programs differ.
- Add notes and tags, search firings and explore the calendar and statistics.
- Export the firing summary and chart as a PNG image.
- Create, restore and merge database backups.

**Your data** · Naby stores your firing history and settings in `Naby.db` next to `Naby.exe`. To move your history, close Naby and copy both files. To share the app without your data, send only the executable. The full [license](LICENSE) is included under **Settings → About Naby → License**.

**License** · You may use and modify Naby for any purpose, including commercial work. You may share original or modified copies free of charge under the [Naby Free Distribution License v1.0](LICENSE). Commercial distribution is prohibited.

**Questions and suggestions** · [keramika@laukys.lt](mailto:keramika@laukys.lt)

---

<a name="lt"></a>

## Lietuviškai

„Naby“ – nemokama „Windows“ programa „Nabertherm“ krosnių degimams analizuoti. Jos diegti nereikia – paleisk tiesiai iš kompiuterio arba USB laikmenos.

**Pastaba** · „Naby“ sukūriau asmeniniam naudojimui. Programoje gali būti klaidų.

**Privatumas** · „Naby“ nesijungia prie interneto ir niekam nesiunčia tavo duomenų. Visi duomenys apdorojami tavo kompiuteryje.

**Suderinamumas** · Palaikomi „Nabertherm“ 400 ir 500 serijų valdiklių NTLog CSV failai. Suderinamumas patvirtintas tik su **AC590**.

### Kaip paleisti „Naby“?

**Atsisiųsk „Windows“ versiją** · Projekto puslapyje „GitHub“ atverk [**Releases**](https://github.com/gediba/Naby/releases). Skiltyje **Assets** atsisiųsk `Naby.exe` į kompiuterio arba USB laikmenos aplanką, kuriame gali kurti failus. Paleisk dukart spustelėjęs.

**Paleisk iš kodo** · Įsidiek Git, Node.js 22.12+, Rust 1.92+ (MSVC), Visual Studio C++ Build Tools, Windows SDK ir WebView2 Runtime. „PowerShell“ lange vykdyk šias komandas.

```powershell
git clone https://github.com/gediba/Naby.git Naby
cd Naby
npm ci
npm run tauri dev
```

Jei nori sukurti atskirą vykdomąjį failą, paleisk `npm run tauri build`. Jį rasi čia – `src-tauri/target/release/naby.exe`.

### Ką gali „Naby“?

- Importuoti vieną ar kelis CSV failus, automatiškai aptikti naujus ir praleisti dublikatus.
- Tvarkyti kelių krosnių profilius su atskiromis žymomis ir nustatymais.
- Rodyti faktinę ir nustatytą temperatūrą, kaitinimo galią bei programos segmentus.
- Apskaičiuoti apytiksles elektros sąnaudas ir kainą kiekvienam segmentui bei visam degimui.
- Palyginti dviejų degimų kreives ir parodyti programų skirtumus.
- Pridėti komentarus bei žymas, ieškoti degimų ir peržiūrėti kalendorių bei statistiką.
- Išsaugoti degimo suvestinę ir grafiką PNG formatu.
- Kurti, atkurti ir sujungti atsargines duomenų bazės kopijas.

**Tavo duomenys** · Degimų istorija ir nustatymai saugomi faile `Naby.db` šalia `Naby.exe`. Perkeldamas istoriją uždaryk programą ir nukopijuok abu failus. Jei daliniesi programa be savo duomenų, perduok tik `Naby.exe`. Visą [licenciją](LICENSE) rasi skiltyje **Nustatymai → Apie Naby → Licencija**.

**Licencija** · „Naby“ galima naudoti ir keisti bet kokiais tikslais, įskaitant komercinę veiklą. Originalią ir pakeistas versijas galima nemokamai platinti pagal [„Naby Free Distribution License v1.0“](LICENSE) sąlygas. Komercinis platinimas draudžiamas.

**Klausimai ir pasiūlymai** · [keramika@laukys.lt](mailto:keramika@laukys.lt)
