// 0.14.0: the framed form comes from another origin (127.0.0.1 instead of localhost), like a sign-in kit embedded
// in an innocent-looking page. ?same=1 frames it from this page's own origin instead.
(() => {
  const same = new URLSearchParams(location.search).get('same') === '1';
  const host = same ? location.hostname : '127.0.0.1';
  document.getElementById('login').src = `http://${host}:${location.port}/lookalike-login.html?embed=1`;
})();
