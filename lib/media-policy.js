export const GENERATED_VIDEO_KEY = 'generated-test-clip';

// Media is resolved exclusively by the browser. The API only accepts an opaque
// identifier for a file selection; it never accepts or resolves a media URL.
export function parseMediaSource(source) {
  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    throw new TypeError('Choose the generated clip or a local video file.');
  }

  const keys = Object.keys(source);
  if (source.type === 'generated' && keys.length === 1) {
    return { type: 'generated', label: 'Generated local test clip', videoKey: GENERATED_VIDEO_KEY };
  }

  if (source.type === 'file' && keys.length === 2 && typeof source.clipId === 'string' && /^[a-z0-9-]{16,64}$/i.test(source.clipId)) {
    return { type: 'file', label: 'Local video file', videoKey: `local-file:${source.clipId}` };
  }

  throw new TypeError('Only generated clips and local video file IDs are accepted. Media URLs are not supported.');
}
