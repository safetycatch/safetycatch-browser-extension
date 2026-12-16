// SafetyCatch test page script for the "ConsentFix" paste guard. It copies text the way a
// person would (a click, then the browser's copy), so the later paste is a real one.
(() => {
  const status = document.getElementById('status');
  const copy = (text) => {
    const t = document.createElement('textarea');
    t.value = text;
    document.body.append(t);
    t.select();
    const ok = document.execCommand('copy');
    t.remove();
    status.textContent = ok ? 'copied' : 'copy failed';
  };
  // 0.14.0: ?wrap=1 copies the address inside a sentence, as people do when a page asks for "the whole address"
  const wrap = new URLSearchParams(location.search).get('wrap') === '1';
  const address = 'http://localhost:8400/?code=0.AXwAexample-test-code-1234567890&state=test';
  document.getElementById('copy-code').addEventListener('click', () => copy(wrap ? 'here it is: ' + address : address));
  document.getElementById('copy-plain').addEventListener('click', () => copy('https://example.com/settings'));
  // 0.8: the page reads the clipboard itself, so no paste event happens
  document.getElementById('read-clip').addEventListener('click', () => {
    const out = document.getElementById('read-out');
    out.textContent = 'reading';
    navigator.clipboard.readText().then(
      (t) => {
        out.textContent = 'read:' + t;
      },
      (e) => {
        out.textContent = 'error:' + (e && e.name);
      },
    );
  });
  // 0.9: the same with navigator.clipboard.read(), which gives a list of items instead of a string
  document.getElementById('read-items').addEventListener('click', () => {
    const out = document.getElementById('read-out');
    out.textContent = 'reading';
    navigator.clipboard.read().then(
      async (items) => {
        let text = '';
        for (const item of items) {
          if (item.types.includes('text/plain')) text = await (await item.getType('text/plain')).text();
        }
        out.textContent = 'items:' + items.length + ':' + text;
      },
      (e) => {
        out.textContent = 'error:' + (e && e.name);
      },
    );
  });
})();
