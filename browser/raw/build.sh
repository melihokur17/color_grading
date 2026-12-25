#!/bin/sh
# Rebuild the checked-in browser decoder with Emscripten 7.0.5 on PATH.
# Pass a fresh checkout of https://github.com/LibRaw/LibRaw at tag 0.22.3.
set -eu
src=$(cd "$1" && pwd)
cd "$(dirname "$0")"
test "$(git -C "$src" rev-parse HEAD)" = cf02d66eb5c19d4e46df7aee0582e47a4918509a
make -C "$src" -j4 -f Makefile.dist CXX=em++ CC=emcc CFLAGS="-O3 -I. -w -fwasm-exceptions" lib/libraw.a
emar s "$src/lib/libraw.a"
em++ -O3 -fwasm-exceptions -DLIBRAW_NOTHREADS -I"$src" decode.cpp "$src/lib/libraw.a" \
    -sALLOW_MEMORY_GROWTH -sMAXIMUM_MEMORY=1024MB -sSTACK_SIZE=2MB -sFILESYSTEM=0 \
    -sEXPORTED_FUNCTIONS=_malloc -sEXPORTED_RUNTIME_METHODS=HEAPU8 \
    -sENVIRONMENT=worker -sMODULARIZE -o decoder.mjs
# Keep the redistribution notices with the binary, including its C/C++ runtime.
sdk=$(em-config EMSCRIPTEN_ROOT)
notices=$(mktemp)
trap 'rm -f "$notices"' EXIT
{
    cat "$src/COPYRIGHT" "$src/LICENSE.CDDL"
    printf '\nLibRaw DCB and FBDD\n'
    sed -n '1,33p' "$src/src/demosaic/dcb_demosaic.cpp"
    sed -n '3,33p' "$src/src/x3f/x3f_utils_patched.cpp"
    printf '\nEmscripten runtime\n'
    cat "$sdk/LICENSE" "$sdk/system/lib/libc/musl/COPYRIGHT"
    for lib in libcxx libcxxabi compiler-rt; do
        printf '\nLLVM %s\n' "$lib"
        cat "$sdk/system/lib/$lib/LICENSE.TXT"
    done
} > "$notices"
sed 's/[[:space:]]*$//; ${/^$/d;}' "$notices" > LibRaw.txt
chmod 644 decoder.wasm
