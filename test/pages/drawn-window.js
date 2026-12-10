// SafetyCatch test page script: a sign-in "window" drawn inside the page, with an address bar
// that is only text. Styles are set from script so the page needs no inline styles.
(() => {
  const win = document.getElementById('win');
  Object.assign(win.style, { position: 'fixed', top: '60px', left: '80px', width: '440px', height: '460px', background: '#fff', border: '1px solid #999', boxShadow: '0 8px 30px rgba(0,0,0,.35)', zIndex: '10' });
  Object.assign(document.getElementById('titlebar').style, { background: '#eee', padding: '8px', fontSize: '13px', borderBottom: '1px solid #ccc' });
  Object.assign(document.getElementById('body').style, { padding: '24px', display: 'grid', gap: '12px' });
  document.getElementById('signin').addEventListener('click', () => {
    win.hidden = false;
  });
})();
