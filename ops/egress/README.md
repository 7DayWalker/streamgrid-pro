# Distinct public IPv4 preflight

Use this check before an authorized playback test with **2–128 separately routed players**. The requirement is one observed public IPv4 per screen within the same run. The addresses can be shared with other VPN customers and can be in the same region. Free VPN providers don't guarantee enough distinct exits or that the exits stay the same.

Each screen must run on a device, a VM, or another network-isolated player with its own VPN route. This tool does not provision endpoints, configure tunnels, start playback, or assign routes to iframes. A 128-tile wall in one browser still shares one network route. If you need a single combined display, it will need to show output from the independently routed players, not load the original videos in its own iframes.

## Check four screens in a browser

On the coordinator PC, double-click `C:\Projects\streamgrid-pro\ops\egress\ip-check.html` in File Explorer. It opens offline and defaults to four screens. On each independently routed player, keep the VPN connected and open [api4.ipify.org](https://api4.ipify.org/) in the playback browser. Enter the four addresses on the coordinator and select **Check IPs**. If there is a duplicate, change one of the affected players' VPN locations and check its address again. When all four are different, open your existing hosted Regional Playback Check on each device and start the clip on a shared countdown. Confirm all four play at the same time and finish. Addresses entered in this checker are neither uploaded nor saved. Recheck if any device reconnects.

## Run a check with the CLI

Use Node.js 20+ and a copy of this repository on each player. No npm install or running StreamGrid server is required for this tool. Start with 8 players, then increase to 16, 32, 64, and 128 as routes and playback capacity are verified.

1. Decide how many players will participate. Generate a new manifest on the coordinator in PowerShell:

   ```powershell
   $tool = 'C:\Projects\streamgrid-pro\ops\egress\preflight.js'
   $run = Join-Path 'C:\Projects\streamgrid-pro\tmp\egress' (New-Guid).Guid
   $reports = Join-Path $run 'reports'
   $manifest = Join-Path $run 'manifest.json'
   New-Item -ItemType Directory -Path $reports -Force | Out-Null
   $count = Read-Host 'Number of screens (2-128)'
   $json = node $tool new $count
   if ($LASTEXITCODE -ne 0) { throw 'Could not create the egress manifest.' }
   $json | Set-Content -Encoding ascii -LiteralPath $manifest
   $manifest
   ```

   If you already know a screen's assigned egress IP, add `"expectedIpv4"` with that address to its entry in the manifest. For shared exits with no known IP, leave the field out. Distribute the **same manifest** to every player and assign each player its own screen number.
2. Activate the VPN on all players, then probe from each player's own network environment. Do not run every probe on the coordinator. The probe makes a direct IPv4 HTTPS request to [ipify](https://api4.ipify.org/), which sees the player's public IP. If you check the public IPv4 from the **playback browser** instead, use `record` in place of `probe` and pass the observed IP after the screen number; `record` makes no network requests.

   ```powershell
   $tool = 'C:\Projects\streamgrid-pro\ops\egress\preflight.js'
   $manifest = Read-Host 'Absolute path to your copy of manifest.json'
   $screen = Read-Host 'Assigned screen number'
   $json = node $tool probe $manifest $screen
   if ($LASTEXITCODE -ne 0) { throw 'Could not get a public IPv4 for this player.' }
   $report = Join-Path (Split-Path -Parent $manifest) "screen-$screen.json"
   $json | Set-Content -Encoding ascii -LiteralPath $report
   $report
   ```

3. Copy the screen reports into the coordinator's `reports` directory. Keep the VPNs connected and check the reports promptly from the same coordinator PowerShell session:

   ```powershell
   node $tool check $manifest $reports
   if ($LASTEXITCODE -ne 0) { throw 'Egress preflight failed; do not start the test.' }
   ```

   A pass requires one fresh report per screen, no repeated public IPv4s, and a match for every `expectedIpv4` you set. Reports must be from the last five minutes; keep player and coordinator clocks synchronized. If a VPN reconnects, repeat the check before relying on that route. Use the [Regional Playback Check](../../README.md#regional-playback-check) with the bundled clip or media you are authorized to test.

The check compares a snapshot, not a continuous measurement or proof that traffic used a VPN. With an unpinned exit, a direct internet connection can also return a distinct IP. To prevent fallback, use network isolation or a VPN kill switch and test that playback traffic is blocked when the tunnel fails. A system probe doesn't verify the browser's proxy settings, IPv6 path, or route to a particular media server. For browser playback, confirm browser routing as well. Reports contain public IPs; keep them private and outside version control.