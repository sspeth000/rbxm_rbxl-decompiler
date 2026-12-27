# RBXM / RBXL Decompiler

A browser-based Roblox model/place exporter. It parses .rbxm and .rbxl files locally, extracts available script source, preserves the parsed hierarchy and properties as XML, and packages the result into a ZIP. View the website at https://sspeth000.github.io/rbxm_rbxl-decompiler/

## Architecture
- Rust + rbx_binary parse Roblox binary files.
- Rust + rbx_xml serialize complete and per-instance XML snapshots.
- WebAssembly runs the parser in the browser.
- JavaScript + JSZip builds the downloadable archive.
- GitHub Pages hosts the static application. Uploaded files are not sent to a server.

## ZIP layout
```text
export/
├── Scripts/
│   └── Workspace/
│       └── ServerScriptService/
│           └── Example [Script].server.lua
├── Instances/
│   └── Workspace/
│       └── ServerScriptService/
│           └── Example [Script].rbxmx
├── Full_Project.rbxlx
├── Full_Project.rbxmx
└── manifest.json
```

- `Scripts/` contains readable Lua source, separated into Script, LocalScript, and ModuleScript extensions.
- `Instances/` contains one .rbxmx companion per instance.
- Both folders mirror the original parent-child hierarchy. Folder names include the Roblox class to make same-named objects easier to distinguish.
- The two complete XML snapshots and `manifest.json` stay at the ZIP root for quick access.

## Current limitations
Script source is exported only when a readable Source string exists in the parsed instance. It cannot reconstruct source that is absent or recover original source from compiled bytecode. The rbx-dom property coverage documentation lists Bytecode as unsupported by its current binary/XML property coverage. Some Roblox-specific data may therefore be preserved only to the extent supported by the parser and serializer.

The browser build currently has a 512 MB input limit. Very large places may also exceed available browser memory.

## Local build
Requirements: Rust, the wasm32-unknown-unknown target, wasm-pack, and Node.js.

```sh
rustup target add wasm32-unknown-unknown
cd crates/decompiler
wasm-pack build --target web --release --out-dir ../../web/pkg
cd ../../web
npm install
npm run dev
```

## Deployment
The GitHub Actions workflow builds the WASM package and Vite site, then deploys web/dist to GitHub Pages on pushes to main. In repository Settings > Pages, select GitHub Actions as the build and deployment source.

## License
GNU General Public License v3.0. See [https://github.com/sspeth000/rbxm_rbxl-decompiler/tree/main?tab=License-1-ov-file](https://github.com/sspeth000/rbxm_rbxl-decompiler/tree/main?tab=License-1-ov-file).
