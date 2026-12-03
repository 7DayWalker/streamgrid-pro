/**
 * Playwright Multi-IP / Multi-Proxy Headless Browser Test Runner
 *
 * This script demonstrates how to launch parallel browser instances,
 * each assigned to a different HTTP/SOCKS5 proxy IP address for isolated video playback testing.
 */

import { chromium } from 'playwright';

// List of HTTP or SOCKS5 proxies
const PROXY_POOL = [
  'http://proxy-us.example.com:8080',
  'http://proxy-eu.example.com:8080',
  'http://proxy-asia.example.com:8080',
  'http://proxy-uk.example.com:8080'
];

// Target video player or stream web page
const TARGET_URL = 'http://localhost:3000'; // or target stream URL
const TOTAL_WINDOWS = 32;

async function launchProxyWorker(windowIndex, proxyUrl) {
  try {
    console.log(`[Window #${windowIndex}] Launching browser context with Proxy: ${proxyUrl}`);

    const browser = await chromium.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--mute-audio']
    });

    const context = await browser.newContext({
      proxy: proxyUrl ? { server: proxyUrl } : undefined,
      userAgent: `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 TestWorker/${windowIndex}`
    });

    const page = await context.newPage();
    await page.goto(TARGET_URL, { waitUntil: 'networkidle' });

    console.log(`[Window #${windowIndex}] Stream connected & playing on proxy ${proxyUrl}`);

    // Keep active for testing session
    return { browser, context, page };
  } catch (err) {
    console.error(`[Window #${windowIndex}] Error on proxy ${proxyUrl}:`, err.message);
  }
}

async function runMultiWindowTest() {
  console.log(`Starting Multi-Window Load Test with ${TOTAL_WINDOWS} instances...`);
  const instances = [];

  for (let i = 1; i <= TOTAL_WINDOWS; i++) {
    const proxy = PROXY_POOL[(i - 1) % PROXY_POOL.length];
    const instance = await launchProxyWorker(i, proxy);
    if (instance) instances.push(instance);

    // Stagger startup slightly to avoid local network spike
    await new Promise(r => setTimeout(r, 200));
  }

  console.log(`All ${instances.length} play windows initialized and running.`);
}

// Uncomment to run directly:
// runMultiWindowTest();
