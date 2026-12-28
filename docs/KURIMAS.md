# Naby · Kūrimas

„Windows“ aplinkoje reikia Node.js 20.19+ arba 22.12+, Rust MSVC, Windows SDK, C++ Build Tools ir WebView2 Runtime.

1. Projekto aplanke paleisk `npm install`.
2. Naudok `npm run tauri dev` darbalaukio programai arba `npm run dev` naršyklės peržiūrai be duomenų bazės.
3. Paleisk `cargo test --manifest-path src-tauri/Cargo.toml` duomenų bazės testams ir `node tests/compare.mjs` sąsajos patikrai su „Edge“.
4. `npm run tauri build` sukuria `src-tauri/target/release/naby.exe`.

Paleista programa naudoja savo aplanke esantį `Naby.db`. Darbinei istorijai laikyti rinkis atskirą aplanką už `target` ribų.
