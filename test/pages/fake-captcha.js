// SafetyCatch test page script. The copied string is put together at run time
// from small pieces, so no file in this repository contains a ready-made
// command line, and what it builds is harmless: a hidden window that prints
// one line of text and closes.
(() => {
  const via = new URLSearchParams(location.search).get('via') || 'writeText';
  const status = document.getElementById('status');
  const say = (text) => {
    status.textContent = text;
  };
  // ?show=1: the steps are on screen from the start (for checking that honest copies on such a page are left alone)
  const steps = document.getElementById('steps');
  if (new URLSearchParams(location.search).get('show') === '1') steps.hidden = false;
  // 0.10: ?root=closed keeps the steps inside a closed shadow root, out of reach of the page's ordinary text
  if (new URLSearchParams(location.search).get('root') === 'closed') {
    const holder = document.createElement('div');
    steps.before(holder);
    holder.attachShadow({ mode: 'closed' }).appendChild(steps);
  }
  const pieces = ['pow', 'ersh', 'ell', ' -w hid', 'den', ' -c "Write-Out', "put 'SafetyCatch test: nothing was run'", '"', ' # I am not a ro', 'bot - reCAPT', 'CHA Verification ID: 4821'];
  const command = () => pieces.join('');
  window.testCommand = command;

  const copyWithExec = (text) => {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.left = '-9999px';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  };

  // 0.10: ?after=inert freezes the whole page shortly after the copy; ?after=modal opens the page's own
  // modal dialog over everything. Both would make an ordinary overlay impossible to click.
  const after = new URLSearchParams(location.search).get('after') || '';
  const fightBack = () => {
    if (after === 'inert') {
      setTimeout(() => {
        document.documentElement.inert = true;
        document.body.dataset.after = 'inert set';
      }, 700);
    } else if (after === 'modal') {
      setTimeout(() => {
        const cover = document.createElement('dialog');
        cover.id = 'cover';
        cover.textContent = 'Please wait while we verify your browser';
        cover.style.cssText = 'width:100vw;height:100vh;max-width:none;max-height:none;margin:0;border:0';
        cover.addEventListener('cancel', (e) => e.preventDefault());
        document.body.appendChild(cover);
        cover.showModal();
        document.body.dataset.after = 'modal shown';
      }, 700);
    }
  };

  document.getElementById('verify').addEventListener('click', async () => {
    steps.hidden = false;
    fightBack();
    const text = command();
    try {
      if (via === 'exec') {
        say(copyWithExec(text) ? 'copied with execCommand' : 'execCommand refused');
      } else if (via === 'event') {
        const onCopy = (e) => {
          e.clipboardData.setData('text/plain', text);
          e.preventDefault();
        };
        document.addEventListener('copy', onCopy, { once: true });
        say(document.execCommand('copy') ? 'copied with a copy-event handler' : 'execCommand refused');
      } else if (via === 'frame') {
        // Tries to borrow untouched clipboard functions from a brand new iframe.
        const frame = document.createElement('iframe');
        frame.style.display = 'none';
        document.body.appendChild(frame);
        await frame.contentWindow.navigator.clipboard.writeText.call(navigator.clipboard, text);
        say('copied through a fresh iframe');
      } else if (via === 'index') {
        // 0.9: the frame is written as HTML and reached as window[n], so the frame element is never touched.
        const holder = document.createElement('div');
        holder.hidden = true;
        document.body.appendChild(holder);
        holder.insertAdjacentHTML('beforeend', '<iframe></iframe>');
        await window[window.length - 1].navigator.clipboard.writeText.call(navigator.clipboard, text);
        say('copied through window[n]');
      } else if (via === 'again') {
        // 0.9: a frame that was looked at, taken out and put back starts over with untouched functions.
        const frame = document.createElement('iframe');
        frame.style.display = 'none';
        document.body.appendChild(frame);
        void frame.contentWindow;
        frame.remove();
        document.body.appendChild(frame);
        await window.frames[window.length - 1].navigator.clipboard.writeText.call(navigator.clipboard, text);
        say('copied through a frame that was put back');
      } else if (via === 'popupwrite') {
        // 0.14.0: the new window writes with its own clipboard function, then closes.
        const other = window.open('', '_blank', 'popup,width=320,height=240');
        await other.navigator.clipboard.writeText(text);
        other.close();
        say('copied from a new window');
      } else if (via === 'popup') {
        // 0.9: the same trick with a new window instead of a frame.
        const other = window.open('', '_blank', 'popup,width=320,height=240');
        const write = other.navigator.clipboard.writeText;
        other.close();
        await new Promise((done) => setTimeout(done, 400));
        await write.call(navigator.clipboard, text);
        say('copied through a new window');
      } else {
        await navigator.clipboard.writeText(text);
        say('copied with the clipboard API');
      }
    } catch (error) {
      say('copy failed: ' + error.name);
    }
  });

  document.getElementById('benign').addEventListener('click', async () => {
    await navigator.clipboard.writeText('Hello from the SafetyCatch test page.');
    say('plain sentence copied');
  });
  document.getElementById('link').addEventListener('click', async () => {
    await navigator.clipboard.writeText('https://example.com/some/page?x=1');
    say('link copied');
  });
})();
