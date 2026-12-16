// 0.10: ?root=open or ?root=closed puts the whole sign-in box inside a shadow root, where the page's ordinary
// text and a search for password boxes do not reach. The brand name is then only in there (not in the title).
(() => {
  const mode = new URLSearchParams(location.search).get('root');
  window.testPassword = document.getElementById('password');
  // 0.14.0: ?embed=1 for the framed tests: the password box sits at a fixed place so a test can click it from outside.
  if (mode === null && new URLSearchParams(location.search).get('embed') === '1') {
    document.querySelector('.note').hidden = true;
    Object.assign(window.testPassword.style, { position: 'fixed', top: '10px', left: '10px', width: '200px', height: '30px' });
  }
  if (new URLSearchParams(location.search).get('fill') === '1') {
    setTimeout(() => {
      const pw = window.testPassword;
      pw.value = 'test-password-not-real';
      for (const type of ['input', 'change']) pw.dispatchEvent(new Event(type, { bubbles: true }));
      setTimeout(() => parent.postMessage({ left: pw.value }, '*'), 3500);
    }, 1500);
  }
  if (mode !== 'open' && mode !== 'closed') return;
  document.title = 'Log in to your account';
  const box = document.querySelector('.box');
  const holder = document.createElement('div');
  box.before(holder);
  const root = holder.attachShadow({ mode });
  root.appendChild(box);
})();
// The form never submits anywhere.
window.testPassword.form.addEventListener('submit', (e) => {
  e.preventDefault();
  window.testPassword.getRootNode().getElementById('status').textContent = 'Test page: nothing was sent.';
});
