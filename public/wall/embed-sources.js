const youtubeHosts = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com']);
const youtubeEmbedHosts = new Set(['youtube-nocookie.com', 'www.youtube-nocookie.com']);
const facebookHosts = new Set(['facebook.com', 'www.facebook.com', 'm.facebook.com', 'web.facebook.com', 'mbasic.facebook.com']);
const youtubeId = /^[A-Za-z0-9_-]{11}$/;

export function parseEmbedLink(value) {
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error('Paste a full YouTube or Facebook video URL, not the HTML embed code.');
  }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port) {
    throw new Error('Use a standard HTTPS video link without credentials or a custom port.');
  }
  const host = url.hostname;
  const pathname = url.pathname.replace(/\/$/, '');

  if (youtubeHosts.has(host) || youtubeEmbedHosts.has(host) || host === 'youtu.be') {
    let id;
    if (host === 'youtu.be') id = pathname.match(/^\/([^/]+)$/)?.[1];
    else if (youtubeHosts.has(host) && pathname === '/watch') id = url.searchParams.get('v');
    else if (youtubeEmbedHosts.has(host)) id = pathname.match(/^\/embed\/([^/]+)$/)?.[1];
    else id = pathname.match(/^\/(?:embed|live|shorts)\/([^/]+)$/)?.[1];
    if (!id || !youtubeId.test(id)) throw new Error('That YouTube link does not point to a single video.');

    return {
      platform: 'YouTube',
      watchUrl: `https://www.youtube.com/watch?v=${id}`,
      embedUrl: `https://www.youtube.com/embed/${id}?autoplay=1&mute=1&playsinline=1&loop=1&playlist=${id}`,
    };
  }

  if (host === 'fb.watch' || (facebookHosts.has(host) && pathname.startsWith('/share/'))) {
    throw new Error('Open the Facebook share link first, then copy the full video link from the address bar.');
  }
  if (facebookHosts.has(host)) {
    let watchUrl;
    if (pathname === '/watch' || pathname === '/video.php') {
      const id = url.searchParams.get('v');
      if (id && /^\d+$/.test(id)) watchUrl = `https://www.facebook.com/watch/?v=${id}`;
    } else if (/^\/[A-Za-z0-9._-]+\/videos\/(?:[A-Za-z0-9._-]+\/)?\d+$/.test(pathname) || /^\/reel\/\d+$/.test(pathname)) {
      watchUrl = `https://www.facebook.com${pathname}/`;
    }
    if (!watchUrl) throw new Error('Use a full Facebook watch, page video, or reel link for a public video.');

    const params = new URLSearchParams({ href: watchUrl, show_text: 'false', autoplay: 'true' });
    return {
      platform: 'Facebook',
      watchUrl,
      embedUrl: `https://www.facebook.com/plugins/video.php?${params}`,
    };
  }

  throw new Error('Only YouTube and Facebook video links are supported.');
}
