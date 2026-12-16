// 0.14.0: the framed form comes from another origin (127.0.0.1 instead of localhost), like a sign-in kit embedded
// in an innocent-looking page. ?same=1 frames it from this page's own origin instead.
// 0.15.0: ?fill=1 fills the framed password box the way a password manager does (no focus, script-made input and
// change events); the frame reports what is left in the box to <body data-framevalue> a few seconds later.
(() => {
  const q = new URLSearchParams(location.search);
  const host = q.get('same') === '1' ? location.hostname : '127.0.0.1';
  document.getElementById('login').src = `http://${host}:${location.port}/lookalike-login.html?embed=1${q.get('fill') === '1' ? '&fill=1' : ''}`;
  window.addEventListener('message', (e) => {
    if (e.data && typeof e.data.left === 'string') document.body.dataset.framevalue = e.data.left === '' ? 'empty' : 'kept';
  });
})();
