// Elasto Mania: engine adapter for the arcade launcher kit (kit/kit.js).
//
// Flow
//   boot      createModule() loads engine/elma.js (the game compiled from the official source); the kit mounts
//             IndexedDB at /elma and loads it.
//   first run isReady() is false -> the player picks their game file (.elma, or a zip of the game folder) ->
//             readRom() checks it is the full version 1.11 -> the kit keeps it as /elma/cartridge.elma ->
//             prepare() unpacks Elma.res, Lgr/, Lev/ and Rec/ into /elma.
//   later     PRESS START -> start() starts the sound inside the tap and runs the game (main).
// Persistence: /elma (game files, state.dat with players/progress/best times). The game page also keeps an
// optional family copy of state.dat on the server for signed-in devices (glue.js).
import { loadScript } from './kit/kit.js';
import * as glue from './glue.js';

const ENGINE = './engine/';
const exists = (FS, p) => { try { return FS.analyzePath(p).exists; } catch { return false; } };

export default {
  steps: [{ id: 'unpack', label: 'UNPACK GAME FILES' }],
  waitsForFirstFrame: true,

  async available() { return true; },

  async createModule(canvas, io) {
    await loadScript(ENGINE + 'elma.js');
    if (typeof window.createElma !== 'function') throw new Error('engine/elma.js does not define createElma()');
    const M = await window.createElma({
      canvas,
      locateFile: (p) => ENGINE + p,
      print: io.print,
      printErr: io.printErr,
      onAbort: io.onAbort,
      onExit: io.onExit,
      ...glue.hooks(),
    });
    glue.attach(M, canvas);
    return M;
  },

  readRom: (file) => glue.readCartridge(file),
  romTargetPath: '/elma/cartridge.elma',
  persistDirs: ['/elma'],

  // Ready only when the game files came through this launcher (files left by older versions do not count).
  isReady: (FS) => exists(FS, '/elma/.arcade.json') && exists(FS, '/elma/cartridge.elma') &&
    (exists(FS, '/elma/Elma.res') || exists(FS, '/elma/elma.res')) && exists(FS, '/elma/Lgr/Default.lgr'),

  async prepare(M, ctx) {
    ctx.step('unpack', 'active');
    ctx.log('UNPACKING YOUR GAME FILES...');
    await glue.unpack(M, ctx);
    ctx.step('unpack', 'done');
  },

  start(M, ctx) { glue.start(ctx); },
  audioContext: () => glue.audioContext(),
};
