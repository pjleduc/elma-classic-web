// Elasto Mania: launcher config (hand-edit).
export default {
  id: 'elma',
  title: 'ELASTO MANIA',
  requireIsolation: false, // single-threaded engine: no SharedArrayBuffer needed
  requireWebGL: false,     // draws with a 2D canvas
  orientation: 'landscape',
  setupVersion: 1,
  rom: { label: 'Elasto Mania 1.11', note: 'FULL VERSION 1.11', accepted: [{ label: 'VERSION 1.11' }] },
  copy: {
    bootStatus: 'WARMING UP THE ENGINE...',
    cartridgeHeadline: 'INSERT YOUR GAME',
    cartridgeSub: 'CHOOSE YOUR ELASTO MANIA GAME FILE (.ELMA)\nOR A ZIP OF THE GAME FOLDER.\nIT IS UNPACKED ON THIS DEVICE. NOTHING IS UPLOADED.',
    cartridgePick: 'CHOOSE GAME FILE',
    cartridgeFine: '.ELMA / .ZIP · FULL VERSION 1.11',
    convertingNote: '',
    accepted: 'GAME ACCEPTED',
    readyInfo: '{TITLE} · {ROMLABEL}',
    start: 'PRESS START',
    starting: 'GET READY...',
    resetSub: 'THIS DELETES THE GAME FILES, YOUR PLAYERS AND YOUR PROGRESS FROM THIS DEVICE. SYNCED SAVES STAY ON THE SERVER. IT CANNOT BE UNDONE.',
    footNote: 'YOUR GAME FILES NEVER LEAVE THIS DEVICE',
  },
};
