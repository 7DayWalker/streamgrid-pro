const SDK_URL = 'https://connect.facebook.net/en_US/sdk.js';
const PLAYER_TIMEOUT_MS = 10000;
const pendingPlayers = new Map();
let sdkPromise;
let nextPlayerId = 0;

function loadSdk() {
  sdkPromise ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const timeout = setTimeout(fail, PLAYER_TIMEOUT_MS);

    function fail() {
      clearTimeout(timeout);
      delete window.fbAsyncInit;
      script.remove();
      reject(new Error('The Facebook player SDK did not load.'));
    }

    window.fbAsyncInit = () => {
      try {
        const sdk = window.FB;
        sdk.init({ version: 'v26.0', xfbml: false, status: false, cookie: false, localStorage: false });
        sdk.Event.subscribe('xfbml.ready', ({ type, id, instance }) => {
          if (type === 'video') pendingPlayers.get(id)?.(instance);
        });
        clearTimeout(timeout);
        delete window.fbAsyncInit;
        resolve(sdk);
      } catch {
        fail();
      }
    };
    script.src = SDK_URL;
    script.async = true;
    script.crossOrigin = 'anonymous';
    script.addEventListener('error', fail, { once: true });
    document.head.append(script);
  });
  return sdkPromise;
}

export function loopOnFinish(player) {
  let active = true;
  const subscription = player.subscribe('finishedPlaying', () => {
    if (!active) return;
    player.seek(0);
    player.play();
  });
  return () => {
    if (!active) return;
    active = false;
    subscription.release('finishedPlaying');
  };
}

export function mountFacebookPlayer(panel, source, configureFrame, onLoopUnavailable) {
  const player = document.createElement('div');
  player.id = `facebook-player-${++nextPlayerId}`;
  player.className = 'fb-video facebook-player';
  player.dataset.href = source.watchUrl;
  player.dataset.autoplay = 'true';
  player.dataset.allowfullscreen = 'true';
  player.dataset.showText = 'false';
  player.dataset.width = 'auto';
  panel.append(player);

  let active = true;
  let timeout;
  let stopLoop;
  let configuredFrame;
  const observer = new MutationObserver(configurePlayerFrame);
  observer.observe(player, { childList: true, subtree: true });

  function configurePlayerFrame() {
    const frame = player.querySelector('iframe');
    if (frame && frame !== configuredFrame) {
      configureFrame(frame);
      configuredFrame = frame;
    }
    return frame;
  }

  function clearPendingPlayer() {
    clearTimeout(timeout);
    pendingPlayers.delete(player.id);
  }

  function useFallback() {
    if (!active) return;
    clearPendingPlayer();
    observer.disconnect();
    // Keep a rendered player in place, even when its API never became ready.
    if (!configurePlayerFrame()) {
      const frame = document.createElement('iframe');
      configureFrame(frame);
      frame.src = source.embedUrl;
      player.replaceWith(frame);
    }
    onLoopUnavailable();
  }

  loadSdk().then((sdk) => {
    if (!active) return;
    timeout = setTimeout(useFallback, PLAYER_TIMEOUT_MS);
    pendingPlayers.set(player.id, (instance) => {
      clearPendingPlayer();
      try {
        stopLoop = loopOnFinish(instance);
      } catch {
        useFallback();
      }
    });
    sdk.XFBML.parse(panel);
  }).catch(useFallback);

  return () => {
    active = false;
    clearPendingPlayer();
    observer.disconnect();
    stopLoop?.();
  };
}