// Builds a moderately large page so the extension's per-page cost can be measured.
(() => {
  const grid = document.getElementById('grid');
  for (let i = 0; i < 1500; i++) {
    const p = document.createElement('p');
    p.textContent = 'Row ' + i + ': the quick brown fox jumps over the lazy dog.';
    grid.appendChild(p);
  }
})();

// ?busy=1: a page that keeps changing (a live ticker, as on chat and news pages) and whose text mentions a code
// and a bank, so every page-text check of the extension runs. Used by `npm run smoke -- --perf`.
if (new URLSearchParams(location.search).get('busy') === '1') {
  const help = document.createElement('p');
  help.textContent = 'Bank help centre: never share the code your bank sends you. Card number changes and toll payments are explained below.';
  document.body.prepend(help);
  const ticker = document.createElement('p');
  document.body.prepend(ticker);
  let n = 0;
  setInterval(() => {
    n++;
    ticker.textContent = 'Live update ' + n;
  }, 500);
}
