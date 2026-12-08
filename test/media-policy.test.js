import test from 'node:test';
import assert from 'node:assert/strict';
import { GENERATED_VIDEO_KEY, parseMediaSource } from '../lib/media-policy.js';

test('generated media has a fixed key', () => {
  assert.deepEqual(parseMediaSource({ type: 'generated' }), {
    type: 'generated',
    label: 'Generated local test clip',
    videoKey: GENERATED_VIDEO_KEY,
  });
});

test('file media takes only an opaque clip ID', () => {
  const clipId = '04da4131-57a8-444a-bfa5-ea45a7bedfa9';
  assert.deepEqual(parseMediaSource({ type: 'file', clipId }), {
    type: 'file',
    label: 'Local video file',
    videoKey: `local-file:${clipId}`,
  });
  assert.throws(() => parseMediaSource({ type: 'file', clipId, url: '/media/test.mp4' }), /URLs are not supported/);
});

test('external and same-origin media URLs are rejected, not resolved', () => {
  for (const url of ['https://www.youtube.com/watch?v=example', 'https://www.facebook.com/watch/?v=1', '/media/test.mp4']) {
    assert.throws(() => parseMediaSource({ type: 'custom', url }), /URLs are not supported/);
    assert.throws(() => parseMediaSource({ type: 'generated', url }), /URLs are not supported/);
    assert.throws(() => parseMediaSource({ type: 'file', clipId: url }), /URLs are not supported/);
  }
});

test('missing media descriptions are rejected', () => {
  assert.throws(() => parseMediaSource(null), /Choose/);
  assert.throws(() => parseMediaSource({ type: 'file' }), /URLs are not supported/);
});
