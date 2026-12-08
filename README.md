# StreamGrid

## YouTube and Facebook video wall

The [video wall](http://127.0.0.1:3000/wall/) opens with 6 screens. The 8, 16, 32, 64, and 128-screen layouts are also available. Paste a link and choose **Assign link** to replace the links on every screen in the current layout. To change just one screen, choose it in **Apply to** or use its **Edit** button. Assigned players load immediately, try to start muted, and repeat the same video when it ends. If autoplay is blocked, press **Play** inside the player. Use **Stop** on one screen or **Stop all** to stop playback without clearing the links. **Start** and **Start all** restart stopped players in the current layout. Shrinking the wall unloads hidden screens but keeps their assignments and remembers which players you stopped. Refreshing clears the wall.

The wall accepts common YouTube video, Shorts and live links, and full Facebook watch, page video, and reel URLs. For shortened Facebook share links, open the original video first and use its full URL. Embedding, autoplay, and looping depend on the platform, video, browser, and device; an ongoing live stream has no end to loop from. Facebook looping uses the Embedded Video Player API. If that API is blocked or unavailable, the screen shows **Loop unavailable** and still offers normal playback where supported. Large layouts can use substantial bandwidth and memory. Use **Watch on YouTube/Facebook** if the player is unavailable. The wall does not call the lab API or collect engagement metrics.

The YouTube / Facebook wall is also standalone: publish the contents of `C:\Projects\streamgrid-pro\public\wall` to an HTTPS static host. It needs no build step, Node backend, or custom domain. The navigation link back to the lab is only useful when both pages are hosted together. **Routed test** requires the local Node server.

## Routed wall pilot

The **Routed test** mode loads StreamGrid's synthetic clip through WireGuard, then plays the downloaded bytes in the wall. Start with a one-profile diagnostic on one Linux worker host; a live wall needs six or eight simultaneous profiles, and screens can share those tunnels (6/12/24/48/96 screens on six routes). For a local-only Windows trial, double-click `C:\Projects\streamgrid-pro\ops\routed-wall\start-demo.cmd` and open [the routed wall](http://127.0.0.1:3000/wall/#routed). See the [routed wall guide](ops/routed-wall/README.md) for live setup and verification. Routed mode doesn't load YouTube or Facebook.

## Dedicated VPN routes

A wall tab uses one browser network route. A VPN on the PC changes the route for the entire tab; switching individual tiles cannot change it. To test YouTube on six separate routes, use the [six-window YouTube pilot](ops/routed-wall/README.md#test-youtube-on-six-verified-routes). It reuses the six WireGuard profiles and runs one native Linux Chrome or Firefox window per verified tunnel with manual playback. The ordinary wall and the synthetic routed test are unchanged.

For a separate device or VM per player, the [endpoint deployment guide](ops/wireguard/README.md) includes the Ubuntu installer, Windows client setup, and egress verification. No cloud resources are created by running StreamGrid.

To check that **up to 128 separately routed players** have different public IPv4 addresses before a test, use the [egress preflight](ops/egress/README.md). Addresses can be in the same region and do not have to be dedicated if they only need to be distinct for the run.

## Regional playback check

Open [Regional Playback Check](http://127.0.0.1:3000/regional/) after `npm start`. It serves the same synthetic 12-second, 480p MP4 to each tester, with no third-party video or analytics.

For a public test, publish the **contents** of `C:\Projects\streamgrid-pro\public\regional` as a standalone static site. For example, [Cloudflare Pages Direct Upload](https://developers.cloudflare.com/pages/get-started/direct-upload/) can serve it over HTTPS at a `pages.dev` address. Upload only this folder, including the MP4. No build, backend, purchased domain, or always-on PC is needed.

1. Give the **same hosted URL** to a tester in each location. The location field is a label; it does not change a device's IP or route.
2. Have each tester enter their location, run the clip, and download the JSON. For comparable conditions, use the same browser and a fresh private window for each cold-browser test; repeat a few times and note differences in device, connection, and cache. This does not reset the host's CDN cache.
3. Import the reports on the **Compare locations** panel to compare outcomes, startup time, stalls, buffering time, and media played. The JSON files are read in the browser, not uploaded. Reports and imported rows are not retained after refresh.

This checks progressive MP4 playback on the chosen web host, not a live HLS stream or a third-party platform. The bundled clip is an FFmpeg-generated `testsrc2` pattern, not a downloaded video. To regenerate the same kind of fixture with FFmpeg installed:

```powershell
ffmpeg -f lavfi -i 'testsrc2=size=854x480:rate=24' -t 12 -an -c:v libx264 -preset medium -b:v 1200k -maxrate 1600k -bufsize 2400k -pix_fmt yuv420p -movflags +faststart 'C:\Projects\streamgrid-pro\public\regional\test-pattern-v1.mp4'
```

## Local playback lab

Run controlled playback tests with 8, 16, 32, 64, or 128 muted video elements in a single browser tab. The lab plays a generated, eight-second test pattern or a video file selected from the device. It doesn't accept video URLs, use proxies, or connect to YouTube, Facebook, or their analytics. Files and generated clips are not uploaded.

## Run

Use a recent Chrome or Edge with Node.js 20+. Keep the tab visible while the generated clip is being recorded. The available codecs for files depend on your browser and OS.

```powershell
Set-Location 'C:\Projects\streamgrid-pro'
npm ci
npm start
```

Open <http://127.0.0.1:3000>. Select a window count and a maximum duration, then click **Start run**. The lab attempts one playback per window. It finishes when all windows end or fail, when the time limit is reached, or when you click **Stop**. Download JSON before leaving if you want to keep the report.

## What the numbers mean

- **Startup** is the time from requesting playback to the browser's first `playing` event. It is not a measurement of first frame presentation.
- **Played** is the sum of the browser-reported played media ranges, not elapsed wall time multiplied by the number of tiles. **Stalls** are `waiting` events after playback starts. The grid size is the number of playback attempts, not a guarantee that all players will start on a particular device.
- **Mock views** use a made-up rule: a tile must play at least five seconds and at least 80% of a known clip duration, with no playback error. Qualified tiles from the same tab session and clip collapse to one mock view across retained runs. A new local file selection gets a new opaque clip ID. The numbers do not represent people or external platform metrics.

The server retains the most recent 25 runs in memory. A restart clears them, and the final JSON report is the only durable copy. Tests run with `npm test`.

The Node server binds to loopback by default. You can set `HOST` and `PORT` for a trusted environment; the lab is not authenticated and should not be exposed to an untrusted network without access controls. Playback runs in the open browser tab, not on the server.
