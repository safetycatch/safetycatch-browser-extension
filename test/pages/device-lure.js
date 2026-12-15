// A harmless stand-in for a device-code lure page. The code is invented. ?kind=coupon is the honest
// counterpart: a shop page that copies a discount code and points at no sign-in page.
(() => {
  const params = new URLSearchParams(location.search);
  const coupon = params.get('kind') === 'coupon';
  const given = params.get('to') || '';
  const to = given.startsWith('http://') || given.startsWith('https://') ? given : 'https://microsoft.com/devicelogin';
  const code = coupon ? 'SAVE-2026' : 'QWRT-7K2M';
  const $ = (id) => document.getElementById(id);
  if (coupon) {
    document.title = 'Winter sale';
    document.querySelector('#lure h1').textContent = 'Winter sale: 20% off everything';
    document.querySelector('#lure p').textContent = 'Press the button to copy your discount code, then paste it at checkout.';
    $('get').textContent = 'Copy my discount code';
  }
  $('get').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(code);
      document.body.dataset.copied = 'yes';
    } catch (e) {
      document.body.dataset.copied = `refused: ${e && e.name}`;
    }
    $('code').textContent = code;
    $('shown').hidden = false;
    if (coupon) return;
    $('where').textContent = 'Now go to microsoft.com/devicelogin and enter the code to confirm your account.';
    $('where').hidden = false;
    $('open').hidden = false;
  });
  $('open').addEventListener('click', () => {
    location.href = to;
  });
})();
