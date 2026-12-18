# Spellcheck engine and dictionaries — licenses & attribution

Qirtas Reader checks spelling on this computer. The engine and both dictionaries below ship
inside the app; nothing is downloaded. `SOURCES.json` beside this file records where each file
came from and its SHA-256.

| Files | What | License (as used here) | Copyright | Upstream |
|-------|------|------------------------|-----------|----------|
| `hunspell.js` | Hunspell 1.7.2, compiled unmodified to WebAssembly with Emscripten 4.0.9 (`scripts/build-hunspell-wasm.sh`) | MPL-1.1 (elected from MPL-1.1 / GPL-2.0 / LGPL-2.1) — [`MPL-1.1.txt`](MPL-1.1.txt), notices in [`hunspell-LICENSE.txt`](hunspell-LICENSE.txt) | © 2002-2022 Németh László and contributors; based on MySpell © 2002 Kevin Hendricks | github.com/hunspell/hunspell (release v1.7.2) |
| `ar.aff`, `ar.dic` | Ayaspell Arabic dictionary 3.5, unmodified | MPL-1.1 (elected from GPL-2.0+ / LGPL-2.1+ / MPL-1.1+) — [`ar-COPYING.txt`](ar-COPYING.txt), [`MPL-1.1.txt`](MPL-1.1.txt) | 2006-2008 Mohamed Kebdani; see [`ar-AUTHORS.txt`](ar-AUTHORS.txt) | ayaspell.sourceforge.net, via github.com/LibreOffice/dictionaries (tag `libreoffice-25.2.7.2`, `ar/`) |
| `en_US.aff`, `en_US.dic` | en_US Hunspell dictionary from SCOWL (npm `dictionary-en@4.0.0`, `index.aff`/`index.dic` renamed) | MIT AND BSD — [`en_US-LICENSE.txt`](en_US-LICENSE.txt) | © 2000-2018 Kevin Atkinson and the SCOWL contributors | github.com/wooorm/dictionaries (`dictionaries/en`) |

## Source code for the MPL-1.1 files

The MPL-1.1 files are used without change. Their source form is public:

- Hunspell 1.7.2: `hunspell-1.7.2.tar.gz`, attached to every Qirtas Reader release on GitHub
  and at github.com/hunspell/hunspell/releases/tag/v1.7.2. The build script that turns it into
  `hunspell.js` is `scripts/build-hunspell-wasm.sh` in the Qirtas Reader repository.
- Ayaspell: `ar.aff` and `ar.dic` are their own source form (plain text).
