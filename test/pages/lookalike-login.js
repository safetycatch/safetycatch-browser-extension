// 0.10: ?root=open or ?root=closed puts the whole sign-in box inside a shadow root, where the page's ordinary
// text and a search for password boxes do not reach. The brand name is then only in there (not in the title).
(() => {
  const mode = new URLSearchParams(location.search).get('root');
  window.testPassword = document.getElementById('password');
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
