// 0.14.0: ?nonumber=1 has no number to call but a "repair tool" button; ?audio=webaudio plays a quiet tone after the
// lock click (the tab then counts as playing sound); ?game=1 is an honest full-screen game with "locked" in its HUD.
// 0.15.0: with ?audio=webaudio the context's state is written to <body data-audiostate> (suspended while the warning
// shows); ?play=1 adds a "Play sound" button that starts the tone without any trap (the tab's sound is the extra input).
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
    let ctx = null;
    const start = () => {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx || ctx) return;
      ctx = new AudioCtx();
      const tone = ctx.createOscillator();
      const gain = ctx.createGain();
      gain.gain.value = 0.02;
      tone.connect(gain).connect(ctx.destination);
      tone.start();
      document.body.dataset.audio = 'playing';
      setInterval(() => {
        document.body.dataset.audiostate = ctx.state;
        // like the real pages, try to start the alarm again when it stops
        if (ctx.state === 'suspended') void ctx.resume();
      }, 200);
    };
    document.getElementById('lock').addEventListener('click', start);
    if (q.get('play') === '1') {
      const play = document.createElement('button');
      play.id = 'play';
      play.type = 'button';
      play.textContent = 'Play sound (test)';
      play.addEventListener('click', start);
      document.getElementById('lock').after(play);
    }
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
