#!/usr/bin/env bash
# build-hunspell-wasm.sh — compile Hunspell 1.7.2 to WebAssembly for the local spellchecker.
#
# Output: resources/spell/hunspell.js — one CommonJS file with the wasm inside (SINGLE_FILE), run
# only in the spellcheck utility process (src/main/spell/spell-host.js). Nothing is fetched at
# run time; the dictionaries are separate files next to it.
#
# Runs on Linux (WSL on Windows) with a pinned emsdk:
#   git clone --depth 1 --branch 4.0.9 https://github.com/emscripten-core/emsdk.git ~/emsdk-4.0.9
#   ~/emsdk-4.0.9/emsdk install 4.0.9 && ~/emsdk-4.0.9/emsdk activate 4.0.9
#   bash scripts/build-hunspell-wasm.sh /path/to/hunspell-1.7.2.tar.gz
# The tarball is the upstream release asset; its SHA-256 must equal HUNSPELL_SHA256 below
# (the same value as sourceSha256 in SOURCES.json).
set -euo pipefail

EMSDK_VERSION="4.0.9"
HUNSPELL_VERSION="1.7.2"
HUNSPELL_SHA256="11ddfa39afe28c28539fe65fc4f1592d410c1e9b6dd7d8a91ca25d85e9ec65b8"

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TARBALL="${1:?usage: build-hunspell-wasm.sh hunspell-${HUNSPELL_VERSION}.tar.gz}"
EMSDK_DIR="${EMSDK_DIR:-$HOME/emsdk-${EMSDK_VERSION}}"
OUT="${OUT:-$ROOT/resources/spell/hunspell.js}"

echo "${HUNSPELL_SHA256}  ${TARBALL}" | sha256sum -c -

# shellcheck disable=SC1091
EMSDK_QUIET=1 source "$EMSDK_DIR/emsdk_env.sh"
em++ --version | head -1 | grep -q "${EMSDK_VERSION}" || { echo "emsdk ${EMSDK_VERSION} is required" >&2; exit 1; }

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
tar xzf "$TARBALL" -C "$WORK"
SRC="$WORK/hunspell-${HUNSPELL_VERSION}/src/hunspell"

# Same bytes from the same inputs: no build paths or dates in the output.
export SOURCE_DATE_EPOCH=0
em++ -std=c++20 -O2 \
  -DHUNSPELL_STATIC -DBUILDING_LIBHUNSPELL \
  -ffile-prefix-map="$WORK"=. \
  -I"$SRC" \
  "$SRC"/affentry.cxx "$SRC"/affixmgr.cxx "$SRC"/csutil.cxx "$SRC"/filemgr.cxx \
  "$SRC"/hashmgr.cxx "$SRC"/hunspell.cxx "$SRC"/hunzip.cxx "$SRC"/phonet.cxx \
  "$SRC"/replist.cxx "$SRC"/suggestmgr.cxx \
  -sMODULARIZE=1 -sEXPORT_NAME=createHunspellModule \
  -sENVIRONMENT=node -sSINGLE_FILE=1 \
  -sALLOW_MEMORY_GROWTH=1 -sINITIAL_MEMORY=33554432 -sMAXIMUM_MEMORY=536870912 \
  -sEXPORTED_FUNCTIONS=_Hunspell_create,_Hunspell_destroy,_Hunspell_spell,_Hunspell_suggest,_Hunspell_free_list,_Hunspell_add,_Hunspell_remove,_malloc,_free \
  -sEXPORTED_RUNTIME_METHODS=FS,stringToNewUTF8,UTF8ToString,getValue \
  -o "$WORK/hunspell.js"

mkdir -p "$(dirname "$OUT")"
{
  echo "// Hunspell ${HUNSPELL_VERSION} (MPL-1.1 / GPL-2.0+ / LGPL-2.1+; used under MPL-1.1), compiled with emsdk ${EMSDK_VERSION}"
  echo "// by scripts/build-hunspell-wasm.sh. Source: resources/spell/SOURCES.json. Do not edit."
  cat "$WORK/hunspell.js"
} > "$OUT"
sha256sum "$OUT"
