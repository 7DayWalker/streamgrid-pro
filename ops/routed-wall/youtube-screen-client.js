const load = document.getElementById('load');
const stop = document.getElementById('stop');
const watch = document.getElementById('watch');
const display = document.getElementById('display');
const status = document.getElementById('screenStatus');
const placeholder = display.firstElementChild;
let pending;

function reset(message) {
  pending?.abort();
  pending = null;
  display.replaceChildren(placeholder);
  load.disabled = false;
  stop.disabled = true;
  watch.hidden = true;
  watch.removeAttribute('href');
  status.textContent = message;
}

load.addEventListener('click', async () => {
  const request = new AbortController();
  pending = request;
  load.disabled = true;
  stop.disabled = false;
  status.textContent = 'Rechecking the VPN exit via your test site…';
  try {
    const response = await fetch('/check', { method: 'POST', signal: request.signal });
    const result = await response.json();
    if (pending !== request) return;
    if (!response.ok) {
      reset(result.error || 'The VPN check failed. No player was loaded.');
      return;
    }
    const frame = document.createElement('iframe');
    frame.title = 'YouTube video — manual playback';
    frame.referrerPolicy = 'strict-origin-when-cross-origin';
    frame.allow = 'encrypted-media; fullscreen; picture-in-picture';
    frame.allowFullscreen = true;
    frame.src = result.playerUrl;
    display.replaceChildren(frame);
    watch.href = result.watchUrl;
    watch.hidden = false;
    status.textContent = `Exit ${result.observedIpv4} verified. Press Play, or open YouTube if asked to sign in.`;
    pending = null;
  } catch {
    if (pending === request) reset('Could not reach the local VPN check. No player was loaded.');
  }
});

stop.addEventListener('click', () => {
  reset('Player closed. Load it again to recheck the VPN exit.');
  load.focus();
});