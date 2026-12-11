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
