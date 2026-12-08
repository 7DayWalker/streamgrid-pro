import test from 'node:test';
import assert from 'node:assert/strict';
import { parseEmbedLink } from '../public/wall/embed-sources.js';

const id = 'M7lc1UVf-VE';

test('YouTube video links autoplay muted and loop only the assigned video', () => {
  for (const input of [
    ` https://www.youtube.com/watch?v=${id}&autoplay=0&mute=0&playsinline=0&loop=0&list=PLfoo&playlist=anotherVideo `,
    `https://youtu.be/${id}?si=abc`,
    `https://m.youtube.com/shorts/${id}/`,
    `https://youtube.com/live/${id}`,
    `https://www.youtube-nocookie.com/embed/${id}?enablejsapi=1`,
  ]) {
    assert.deepEqual(parseEmbedLink(input), {
      platform: 'YouTube',
      watchUrl: `https://www.youtube.com/watch?v=${id}`,
      embedUrl: `https://www.youtube.com/embed/${id}?autoplay=1&mute=1&playsinline=1&loop=1&playlist=${id}`,
    });
  }
  for (const input of [`https://youtube.com/watch?v=${id}x`, `https://youtu.be/${id}/extra`, 'https://www.youtube.com/playlist?list=PLfoo']) {
    assert.throws(() => parseEmbedLink(input), /single video/);
  }
});

test('Facebook URLs are normalized and encoded into the video plugin with autoplay enabled', () => {
  for (const [input, expected] of [
    ['https://m.facebook.com/watch/?v=12345678&autoplay=false', 'https://www.facebook.com/watch/?v=12345678'],
    ['https://www.facebook.com/video.php?v=12345678', 'https://www.facebook.com/watch/?v=12345678'],
    ['https://www.facebook.com/example.page/videos/a-video/12345678/?ref=share', 'https://www.facebook.com/example.page/videos/a-video/12345678/'],
    ['https://www.facebook.com/reel/12345678/', 'https://www.facebook.com/reel/12345678/'],
  ]) {
    const source = parseEmbedLink(input);
    const embed = new URL(source.embedUrl);
    assert.equal(source.platform, 'Facebook');
    assert.equal(source.watchUrl, expected);
    assert.equal(embed.origin + embed.pathname, 'https://www.facebook.com/plugins/video.php');
    assert.deepEqual(Object.fromEntries(embed.searchParams), { href: expected, show_text: 'false', autoplay: 'true' });
  }
  assert.throws(() => parseEmbedLink('https://fb.watch/example/'), /Open the Facebook share link/);
  assert.throws(() => parseEmbedLink('https://www.facebook.com/share/v/example/'), /Open the Facebook share link/);
  assert.throws(() => parseEmbedLink('https://www.facebook.com/watch/?v=abc'), /full Facebook/);
});

test('non-platform markup, unrecognized hosts, credentials and ports are rejected', () => {
  for (const input of [
    '', `<iframe src="https://www.youtube.com/embed/${id}"></iframe>`,
    'javascript:alert(1)', `ftp://youtube.com/watch?v=${id}`, `https://youtube.com.evil.test/watch?v=${id}`,
    `https://evil.test@youtube.com/watch?v=${id}`, `https://youtube.com:1234/watch?v=${id}`,
    'https://www.facebook.com/plugins/video.php?href=https://example.test/video',
  ]) assert.throws(() => parseEmbedLink(input));
});
