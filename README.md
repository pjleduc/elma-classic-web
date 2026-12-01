# Elasto Mania Classic for the web, adapted for iPhone

The 2000 PC game [Elasto Mania](https://elastomania.com) (registered version 1.11), rebuilt from the
[official source code release](https://github.com/elastomania/elma-classic) so it runs in a browser, and
adapted for iPhone: it fills the screen (notch included), has touch controls and installs to the Home
Screen like an app. It is a web app, not a native iOS app.

**This repository contains no game data.** Like an emulator, it is only the engine: each player brings
their own copy of the game (the `Elma.res` file and the `Lgr/Default.lgr` graphics, usually as a zip of
the game folder). The files are checked and unpacked in the browser and stay on that device.

## What changed from the original

The game logic, physics and file formats are the original code. The changes are about running it
somewhere else:

- **Platform layer** (`port/platform.cpp`) replaces the Win32 code in `F_WIN/` (DirectDraw, DirectInput,
  DirectSound, WinMain): 8-bit frames go to a canvas, keys come from the page, sound is mixed by the
  game's own mixer and played with Web Audio. The game's blocking loops are kept; Emscripten's ASYNCIFY
  lets them yield to the browser every frame.
- **Standard C++**: the 2000-era code relied on old compiler rules (loop variables visible after
  `for`, default arguments on friend declarations, `export` as a name, inline assembly). The fixes
  are mechanical; `tools/forscope.py` did the loop ones. `port/compat.h` covers the Windows/Watcom
  library calls and case-insensitive file names.
- **Registered build**: `SARVARI` (the shareware build) is switched off in `MAIN.H`.
- **Wide screens**: the riding view uses the screen's shape instead of 4:3, the camera keeps the bike
  centred and stops at the level's edges, and the menus are drawn at full width. On a 4:3 screen it
  behaves like the original.
- **Touch**: on-screen controls, tap a menu line to pick it, swipe in menus to move the selection,
  phone keyboard for player names.
- **Saves**: `state.dat` lives in the browser (IndexedDB) and is saved whenever the main menu
  appears. The optional server keeps one shared copy for several devices and merges them
  (`port/websave.cpp`: players by name, furthest progress wins, best-time lists combined).
- **Launcher** (`web/`): a small "insert your game" front end in the style of an arcade cabinet
  (`web/kit/`), with an offline cache so it works as an installed app.

## Build

Needs [Emscripten](https://emscripten.org) (`emcc`/`em++` on the path).

```bash
./build.sh            # compiles the game to web/engine/elma.{js,wasm}
deploy/build.sh       # copies web/ to deploy/public/ and stamps the offline-cache version
```

To try it locally, serve `web/` with any static file server over `http://localhost` and open it. The
"insert your game" screen accepts a zip of the game folder (or a `.elma` file, which is the same zip
with another name).

`deploy/server.js` is an optional plain Node server (no dependencies) that serves `deploy/public/`
and the shared save file:

```bash
PORT=3000 SITE_PASSWORD=choose-one COOKIE_SECRET=$(openssl rand -hex 32) DATA_DIR=./data node deploy/server.js
```

The site itself is public; the password only unlocks save sync (`/login`).

`tools/e2e.mjs` drives two headless Chrome "devices" against a local server to test save syncing.

## License

The game source is © the Elasto Mania Team and released under the dual license in
[LICENSE.md](LICENSE.md): Creative Commons Attribution-NonCommercial-ShareAlike 4.0, plus the
source's own terms (no commercial use, nothing that degrades gameplay for anyone or gives a
competitive advantage, no cheats). This repository is an adaptation of that material and is shared
under the same terms. It is not affiliated with or endorsed by the Elasto Mania Team, and "Elasto
Mania" is their trademark. If you enjoy the game, get it at [elastomania.com](https://elastomania.com).

The launcher artwork (`art/`, `web/icons/`) is original and contains nothing from the game.

## Original README (Elasto Mania Team)

### Game release
This is NOT a playable release of Elasto Mania. If you're looking to play any of the Elasto Mania games, visit https://elastomania.com.

### Elasto Mania (2000) Source Code
This repository was uploaded in good faith for the purpose of exploring the original source code of this classic game. Non-source-code game assets (sounds, graphics, tools, etc.) are not part of this open source release.

See LICENSE.md for license information.

If you'd like to use this source code in ways other than permitted by the license and this document, contact us at info@elastomania.com.

If you'd like to support continued development of the Elasto Mania franchise, you can do so by buying our games on any store front linked on our website.

*The Elasto Mania Team*

https://elastomania.com
