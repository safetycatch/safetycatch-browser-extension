// SafetyCatch test page: the text of a code-relay page, built with textContent. Nothing is sent anywhere.
const kind = new URLSearchParams(location.search).get('kind') || 'link';
const box = document.getElementById('content');
const add = (tag, text, attrs = {}) => {
  const el = document.createElement(tag);
  if (text) el.textContent = text;
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  box.append(el);
  return el;
};
const codeField = () => add('input', '', { id: 'code', autocomplete: 'one-time-code', inputmode: 'numeric', 'aria-label': 'Code' });

if (kind === 'link') {
  // A fake "verify to view the photo" page that shows a code to type into WhatsApp.
  add('h1', 'Someone shared a photo of you');
  add('p', 'To view this photo, verify you are a real person.');
  add('p', 'Open WhatsApp, go to Linked devices and tap Link a device. Enter the code shown below in your WhatsApp:');
  add('p', 'TEST-0000', { id: 'shown' });
} else if (kind === 'bank') {
  // A fake toll page: the card form first, then the step that asks for the bank's code.
  add('h1', 'Unpaid toll notice');
  add('p', 'Pay your outstanding toll of 4.15 to avoid a fine.');
  add('input', '', { id: 'card', 'aria-label': 'Card number' });
  const pay = add('button', 'Pay', { id: 'pay', type: 'button' });
  pay.addEventListener('click', () => {
    add('p', 'Enter the code sent to your phone by your bank.');
    codeField();
  });
} else if (kind === 'card') {
  // A fake toll page whose card boxes are labelled only by placeholders; the code step never names the bank.
  add('h1', 'Unpaid toll balance');
  add('p', 'Pay your outstanding toll of 6.99 today.');
  add('input', '', { id: 'card', placeholder: 'Card number' });
  add('input', '', { id: 'exp', placeholder: 'Expiry date (MM/YY)' });
  const pay = add('button', 'Pay', { id: 'pay', type: 'button' });
  pay.addEventListener('click', () => {
    add('p', 'We have sent a verification code to your phone number ending in 0000. Enter the 6-digit code to confirm the payment.');
    add('input', '', { id: 'code', autocomplete: 'one-time-code', inputmode: 'numeric', placeholder: 'Enter code' });
  });
} else if (kind === 'telegram') {
  // A fake vote page that wants the Telegram login code.
  add('h1', 'Vote Verification System');
  add('p', 'Vote for Adeline in the contest. Enter the login code you received in Telegram.');
  codeField();
} else {
  // An ordinary sign-in step: a code for this site, nothing to warn about.
  add('h1', 'Sign in');
  add('p', 'Enter the 6-digit code we sent to your phone to sign in. Your bank may ask you to confirm payments in its app.');
  codeField();
}
