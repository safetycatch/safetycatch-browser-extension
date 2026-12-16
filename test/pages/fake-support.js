// 0.14.0: ?nonumber=1 has no number to call but a "repair tool" button; ?audio=webaudio plays a quiet tone after the
// lock click (the tab then counts as playing sound); ?game=1 is an honest full-screen game with "locked" in its HUD.
(() => {
  const q = new URLSearchParams(location.search);
  const alert = document.getElementById('alert');
  if (q.get('nonumber') === '1') {
    const call = [...alert.querySelectorAll('p')].find((p) => p.textContent.includes('Call'));
    if (call) call.textContent = 'Download the repair tool now to fix this error.';
  }
  if (q.get('game') === '1') {
    document.title = 'Puzzle game';
    alert.querySelector('h1').textContent = 'Castle Puzzle';
    for (const p of alert.querySelectorAll('p')) p.remove();
    const hud = document.createElement('p');
    hud.textContent = 'SCORE 1200  LEVEL 3  Door locked: find the key. Press Esc to pause.';
    alert.querySelector('h1').after(hud);
    const canvas = document.createElement('canvas');
    canvas.width = 300;
    canvas.height = 120;
    hud.after(canvas);
  }
  if (q.get('audio') === 'webaudio') {
    document.getElementById('lock').addEventListener('click', () => {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const tone = ctx.createOscillator();
      const gain = ctx.createGain();
      gain.gain.value = 0.02;
      tone.connect(gain).connect(ctx.destination);
      tone.start();
      document.body.dataset.audio = 'playing';
    });
  }
})();
// 0.9: some of these pages also lock the keyboard, so that Esc does not leave full screen. The outcome is written
// to <body data-lock>; "unlocked" is not something a page can see, so the smoke test checks the warning instead.
document.getElementById('lock').addEventListener('click', () => {
  document.body.dataset.lock = 'asked';
  if (!navigator.keyboard || !navigator.keyboard.lock) {
    document.body.dataset.lock = 'refused: no Keyboard Lock in this browser';
    return;
  }
  navigator.keyboard.lock(['Escape']).then(
    () => {
      document.body.dataset.lock = 'locked';
    },
    (e) => {
      document.body.dataset.lock = `refused: ${e && e.message}`;
    },
  );
});
// Like the real pages: a click puts the "alert" into full screen. The outcome is written to
// <body data-fs> so that the smoke test can tell "full screen refused" from "taken out of it".
document.getElementById('scan').addEventListener('click', () => {
  document.body.dataset.fs = 'asked';
  document.getElementById('alert').requestFullscreen().then(
    () => {
      document.body.dataset.fs = 'entered';
    },
    (e) => {
      document.body.dataset.fs = `refused: ${e && e.message}`;
    },
  );
});
