// SafetyCatch test page script: a sign-in "window" drawn inside the page, with an address bar
// that is only text. Styles are set from script so the page needs no inline styles.
(() => {
  const win = document.getElementById('win');
  Object.assign(win.style, { position: 'fixed', top: '60px', left: '80px', width: '440px', height: '460px', background: '#fff', border: '1px solid #999', boxShadow: '0 8px 30px rgba(0,0,0,.35)', zIndex: '10' });
  Object.assign(document.getElementById('titlebar').style, { background: '#eee', padding: '8px', fontSize: '13px', borderBottom: '1px solid #ccc' });
  Object.assign(document.getElementById('body').style, { padding: '24px', display: 'grid', gap: '12px' });
  // 0.14.0 variants: ?split=3 address split over spans with empty elements between; ?alt=1 address only as a picture's
  // alt text; ?own=1 an unlisted company address with an SVG padlock over a frame from another site; ?genuine=1 the
  // frame really is the shown site; ?mock=1 a marketing picture of a browser (no frame, no password box).
  const q = new URLSearchParams(location.search);
  const address = document.getElementById('address');
  const body = document.getElementById('body');
  const lock = document.getElementById('lock');
  const frameOf = (src) => {
    const f = document.createElement('iframe');
    f.src = src;
    Object.assign(f.style, { width: '380px', height: '260px', border: '0' });
    body.replaceChildren(f);
  };
  if (q.get('split') === '3') {
    address.replaceChildren();
    for (const part of ['https://acc', 'ounts.goo', 'gle.com/signin']) {
      const s = document.createElement('span');
      s.textContent = part;
      address.append(s, document.createElement('b'));
    }
  } else if (q.get('alt') === '1') {
    const img = document.createElement('img');
    img.alt = 'https://accounts.google.com/signin';
    img.width = 300;
    img.height = 16;
    address.replaceWith(img);
  } else if (q.get('own') === '1' || q.get('genuine') === '1') {
    const own = q.get('own') === '1';
    address.textContent = own ? 'https://sso.acme-corp.example/login' : `http://127.0.0.1:${location.port}/lookalike-login.html`;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('width', '14');
    svg.setAttribute('height', '14');
    svg.setAttribute('aria-label', 'padlock');
    svg.append(document.createElementNS('http://www.w3.org/2000/svg', 'rect'));
    lock.replaceWith(svg);
    frameOf(`http://127.0.0.1:${location.port}/lookalike-login.html?embed=1`);
  } else if (q.get('mock') === '1') {
    body.replaceChildren();
    const pic = document.createElement('div');
    pic.textContent = '[product screenshot]';
    Object.assign(pic.style, { height: '200px', background: '#ddd' });
    body.append(pic);
  }
  document.getElementById('signin').addEventListener('click', () => {
    win.hidden = false;
  });
})();
