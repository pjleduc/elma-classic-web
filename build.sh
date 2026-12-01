#!/bin/bash
# Build the Elasto Mania web port. Usage: ./build.sh [compile-only-file.CPP ...]
set -u
ROOT="$(cd "$(dirname "$0")" && pwd)"
SRC="$ROOT"
OBJ="$ROOT/build/obj"
OUT="$ROOT/web"
mkdir -p "$OBJ" "$OUT"

CXXFLAGS=(-include "$SRC/port/compat.h" -I"$SRC/port/include" -I"$SRC" -I"$SRC/port"
  -DW_95 -O2 -std=gnu++98 -fno-exceptions
  -Wno-everything)

# Sources shared by the original Win95 build (DOS-only, test tools and the
# superseded "*TOR"/"*O" variants are left out).
EXCLUDE="LEPTET_D CRCCHECK EGAVGA ABC_MAKE BENCH D_DD D_K D_STOPER D_V H_ H_DUMMY H_HIGH MOUSE386 PICMCGA PICL8VES PALOPTIM TOROL GRAPH PLAYOLD BEALLITO LGRFILEO LEJATTOR MENUTOR REC_TOR KIRAJ320_X"
FILES=()
for f in "$SRC"/*.CPP; do
  b=$(basename "$f" .CPP)
  [[ " $EXCLUDE " == *" $b "* ]] && continue
  FILES+=("$f")
done
FILES+=("$SRC/F_WIN/W_HHIGH.CPP" "$SRC/port/W_DI_KEYS.CPP" "$SRC/port/platform.cpp" "$SRC/port/websave.cpp")

if [ $# -gt 0 ]; then FILES=("$@"); fi

fail=0
compile() {
  local f="$1" b
  b=$(basename "$f"); b="${b%.*}"
  if [ ! -f "$OBJ/$b.o" ] || [ "$f" -nt "$OBJ/$b.o" ] || [ "$SRC/port/compat.h" -nt "$OBJ/$b.o" ]; then
    if ! em++ "${CXXFLAGS[@]}" -x c++ -c "$f" -o "$OBJ/$b.o" 2> "$OBJ/$b.err"; then
      echo "FAIL $b ($(grep -c 'error:' "$OBJ/$b.err") errors)"; return 1
    fi
  fi
  return 0
}
export -f compile; export OBJ SRC
pids=()
for f in "${FILES[@]}"; do compile "$f" & pids+=($!); if (( ${#pids[@]} >= 8 )); then wait "${pids[0]}" || fail=1; pids=("${pids[@]:1}"); fi; done
for p in "${pids[@]}"; do wait "$p" || fail=1; done
[ $fail -ne 0 ] && { echo "compile failed"; exit 1; }
[ $# -gt 0 ] && exit 0

OBJS=()
for f in "${FILES[@]}"; do b=$(basename "$f"); OBJS+=("$OBJ/${b%.*}.o"); done

# A factory (createElma) the arcade launcher kit starts; main() runs when the player taps PRESS START.
mkdir -p "$OUT/engine"
em++ "${OBJS[@]}" -o "$OUT/engine/elma.js" -O2 \
  -sMODULARIZE -sEXPORT_NAME=createElma -sINVOKE_RUN=0 \
  -sASYNCIFY -sASYNCIFY_STACK_SIZE=65536 -sSTACK_SIZE=1048576 \
  -sALLOW_MEMORY_GROWTH -sINITIAL_MEMORY=67108864 \
  -sFORCE_FILESYSTEM -lidbfs.js \
  -sEXPORTED_RUNTIME_METHODS=FS,IDBFS,HEAP16,HEAPU8,HEAP32,callMain -sEXPORTED_FUNCTIONS=_main,_elma_key,_elma_char,_elma_setwidth,_elma_tap,_elma_setsafe,_elma_inmenu \
  -sENVIRONMENT=web -sEXIT_RUNTIME=0 \
  2> "$OBJ/link.err" || { echo "link failed"; grep -E "undefined symbol|duplicate symbol|error" "$OBJ/link.err" | sort | uniq | head -80; exit 1; }
echo "built $OUT/engine/elma.js"
