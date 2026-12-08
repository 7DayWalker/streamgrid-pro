# Six- and eight-screen routed wall

The **Routed test** tab keeps the players in one StreamGrid wall. In WireGuard mode, six or eight workers on one Linux host download the built-in test clip through separate VPN routes; the Windows browser displays the verified downloads. Larger layouts can share these routes. This tab plays only the synthetic MP4. For actual embedded YouTube playback over the six routes, use the separate six-window pilot below.

## Try it on Windows now (no VPN)

1. If you already have StreamGrid running on port 3000, stop it with **Ctrl+C** in its terminal.
2. In File Explorer, paste `C:\Projects\streamgrid-pro\ops\routed-wall\start-demo.cmd` into the address bar and press **Enter**. Keep the window that opens running.
3. In Chrome or Edge, open [the routed wall](http://127.0.0.1:3000/wall/#routed) and click **Start all 8**. The eight tiles start together after loading. Each is labeled **Local demo · no VPN**. No IPs are fabricated, and it doesn't contact a video host or VPN.

## Check one real WireGuard profile first

Use this step when you have a single downloaded profile or don't yet know its public exit IP. Downloading multiple profiles does not establish that the provider permits simultaneous tunnels or gives each tunnel a different exit IP. Observe your provider's connection limit. For example, [Proton VPN Free](https://protonvpn.com/support/proton-vpn-plans) permits one connection at a time.

1. Start Ubuntu 24.04 on a Linux server or VM. On Windows, [WSL 2](https://learn.microsoft.com/en-us/windows/wsl/install) is another option **if** its kernel supports WireGuard and network namespaces. From **PowerShell as administrator**, run `wsl --install -d Ubuntu-24.04`, restart if prompted, then open **Ubuntu 24.04** from Start. Create the Linux username and password when prompted. Windows uses this account only for the Ubuntu terminal, not for VPN login.
2. In Ubuntu, install the OS prerequisites. Install a native Linux Node.js 20+ and npm that `sudo` can find. Ubuntu 24.04's stock Node.js package may be below 20; use a supported release from [Node.js](https://nodejs.org/en/download) instead. Copy the full project to Linux and run `npm ci` there; don't reuse Windows `node_modules`.

   ```bash
   sudo apt-get update
   sudo apt-get install -y wireguard-tools iproute2 util-linux
   sudo node --version
   sudo ip netns list
   ```

   For WSL, the Windows project can be copied from `/mnt/c/Projects/streamgrid-pro` to `$HOME/streamgrid-pro` without copying private files or `node_modules`:

   ```bash
   mkdir -p "$HOME/streamgrid-pro"
   tar -C /mnt/c/Projects/streamgrid-pro --exclude='./.git' --exclude='./node_modules' --exclude='./tmp' --exclude='*.conf' --exclude='./ops/routed-wall/routes.json' -cf - . |
     tar -C "$HOME/streamgrid-pro" -xf -
   cd "$HOME/streamgrid-pro"
   npm ci
   ```

3. Use your existing Cloudflare project URL (`*.pages.dev` or `*.*.workers.dev`) and the original **Linux** WireGuard `.conf`. Keep the profile outside the project. In WSL, a Windows Downloads path like `C:\Users\Paul Ella\Downloads\streamgrid-test.conf` is `/mnt/c/Users/Paul Ella/Downloads/streamgrid-test.conf`. Copy it to an owner-only Linux directory so it is not exposed in the repository. Run the launcher from your Linux project directory:

   ```bash
   read -r -p 'Paste your Cloudflare Pages or Workers HTTPS URL: ' site
   read -r -p 'Enter the absolute Linux path of the downloaded WireGuard profile: ' profile
   install -d -m 0700 "$HOME/.config/streamgrid"
   install -m 0600 -- "$profile" "$HOME/.config/streamgrid/diagnostic.conf" &&
     sudo bash "$(pwd)/ops/routed-wall/run-linux.sh" --diagnostic "$site" "$HOME/.config/streamgrid/diagnostic.conf"
   ```

   The launcher reads the original profile, rejects hooks and unsupported options, and uses a temporary root-only copy. It needs a single peer, a numeric public IPv4 endpoint, a private `/32` tunnel address, and a full IPv4 route. It uses the profile's IPv4 DNS when supported. Don't share the `.conf`; it contains the private key. Don't activate the same profile separately in a desktop app during this check.
4. Stop the Windows demo with **Ctrl+C** if it is still on port 3000. With local WSL, open [the routed wall](http://127.0.0.1:3000/wall/#routed) using default localhost forwarding. If using a remote Linux host or a VM reachable by SSH, use the port-forward instructions below instead. Look for **One-route diagnostic**, then click **Start screen 1**. Screen 001 should finish with **Observed** and the IPv4 your Cloudflare host saw. The other screens stay disabled. This is a one-route result, not verification of eight distinct IPs. If Linux reports that creating the namespace or WireGuard interface is unsupported, use an Ubuntu VM or host with that kernel support.

## Connect six real routes

For six profiles in a dedicated folder, run the launcher with `--profiles-6` instead of `--profiles`. Use the same Linux prerequisites and Cloudflare site as the one-route diagnostic. The launcher requires exactly six profiles in this mode; the ordinary `--profiles` command still requires eight.

**One tunnel can carry more than one screen.** Add a fourth argument to choose a larger wall; six tunnels support **6, 12, 24, 48 or 96** screens, and eight tunnels support 8, 16, 32, 64 or 128. Screens are assigned to tunnels in rotation (screen 7 reuses tunnel 1), and requests on the same tunnel are queued so they never overlap. Omit the argument to use one screen per tunnel.

```bash
read -r -p 'Paste your Cloudflare Pages or Workers HTTPS URL: ' site
read -r -p 'Enter the absolute Linux path of the folder containing six profiles: ' profiles
read -r -p 'How many screens (6, 12, 24, 48 or 96): ' screens
sudo bash "$(pwd)/ops/routed-wall/run-linux.sh" --profiles-6 "$site" "$profiles" "$screens"
```

After the preflight confirms six distinct public IPv4 addresses, open [the local routed wall](http://127.0.0.1:3000/wall/#routed) and click **Start all 6**. All six clips must download through their verified routes before batch playback starts. No playback starts if a route fails or its exit IP changes. Press **Ctrl+C** in the launcher window to close the wall and stop the tunnels. Keep the profiles outside the project.

## Test YouTube on six verified routes

Use the same six profiles and Cloudflare test site as above. The site reports each VPN exit; it does not serve or proxy YouTube. Use only routes you are authorized to use and an embeddable video you have permission to test. Stop any other launcher or VPN client using the same profiles before starting this one.

1. Use native **Chrome or Firefox for Linux** in the Ubuntu environment. On Windows, that means [WSL 2 with WSLg](https://learn.microsoft.com/windows/wsl/tutorials/gui-apps), or use an Ubuntu desktop VM with X11/XWayland. Install [Chrome for Linux](https://www.google.com/chrome/) from its Debian/Ubuntu package or [Firefox for Linux](https://www.firefox.com/en-US/browsers/desktop/linux/) from Mozilla's APT repository or native tarball. For the tarball, extract its `firefox` directory into `$HOME/.local/opt` or `/opt`; the launcher does not use the Ubuntu Snap package. Verify the browser opens as your regular user with its sandbox enabled. This mode needs a local graphical display; the Windows demo and an SSH port forward to the synthetic wall do not provide it.
2. From the updated Linux project directory, run:

   ```bash
   read -r -p 'Paste your Cloudflare Pages or Workers HTTPS URL: ' site
   read -r -p 'Enter the absolute Linux path of the folder containing six profiles: ' profiles
   read -r -p 'Paste the embeddable YouTube video URL: ' video
   sudo --preserve-env=DISPLAY,XAUTHORITY,PULSE_SERVER bash "$(pwd)/ops/routed-wall/run-linux.sh" --youtube-6 "$site" "$profiles" "$video"
   ```

   Chrome is the default. Append `firefox` after `"$video"` for a browser comparison using the same profiles and video. Compare the same numbered screen and check that the observed exit IPv4 matches between runs. Firefox doesn't turn off YouTube's verification; if prompted while testing signed-out playback, record **Sign-in required**.

3. After preflight finds six distinct exit IPv4s, six separate browser windows open in profile filename order. Chrome requests a 3×2 arrangement; use desktop window snapping to arrange Firefox or if Chrome's positions are ignored. Each window uses its own temporary browser data and shows the exit pinned for that screen. No YouTube player is loaded at startup.
4. In each window, click **Load player** to recheck its exit, then press **Play** inside the embed. If a route check fails, that window does not load the player or retry over the host connection. If YouTube restricts embedding or playback, the pilot respects that restriction. The displayed address is what your test site observed before playback, not an IP reported by YouTube. There is no automatic playback, looping, or engagement measurement.
5. If YouTube says **Sign in to confirm you’re not a bot**, start with one screen. Click **Open on YouTube** next to **Close player**. This opens the official watch page in a new tab of that screen’s browser window, on the same tunnel. If you are testing signed-in playback, use YouTube’s **Sign in** button and complete any Google verification yourself on `accounts.google.com`. Return to the StreamGrid tab and choose **Close player**, then **Load player** to recheck the exit and reload the embed. If the video plays on YouTube but the embed still requires sign-in, record the embed as blocked. StreamGrid never receives your password or copies sessions between screens.
6. Use **Close player** to unload a single embed, or press **Ctrl+C** in the terminal to close the windows and remove the temporary browser data and WireGuard namespaces. Each screen has a separate browser profile; sign-in in another screen or in Windows does not carry over, and the temporary sign-in is discarded when the pilot ends.

## Connect eight real routes

### Use eight original VPN downloads (recommended for Proton)

1. With a plan that permits eight simultaneous WireGuard connections, download eight **Linux** WireGuard profiles for eight separately selected servers. [Proton VPN Plus lists ten simultaneous connections; Free lists one](https://protonvpn.com/support/proton-vpn-plans). Distinct server endpoints alone do not prove distinct public exit IPs. Don't start these profiles in a separate VPN client while running this test.
2. Put exactly eight original `.conf` files in a folder outside the project. In WSL, a folder called `StreamGrid-VPN` in your Windows Downloads can be reached at `/mnt/c/Users/Paul Ella/Downloads/StreamGrid-VPN` on this PC. The launcher assigns screen numbers in filename order and prints that mapping. Do not share or upload the files; they contain private keys.
3. Stop any existing StreamGrid server or one-route diagnostic on port 3000. Start the batch from the Linux project directory:

   ```bash
   read -r -p 'Paste your Cloudflare Pages or Workers HTTPS URL: ' site
   read -r -p 'Enter the absolute Linux path of the folder containing the eight profiles: ' profiles
   sudo bash "$(pwd)/ops/routed-wall/run-linux.sh" --profiles "$site" "$profiles"
   ```

   Do **not** edit `Address` or `DNS` just to make them unique. Each worker has its own [network namespace](https://www.wireguard.com/netns/), so private tunnel addresses can repeat. The launcher does not use `wg-quick`, alter host routing tables, or set system-wide DNS. It rejects reused client keys and uses temporary root-only copies of the profiles.
4. If the preflight reports eight distinct public IPv4 addresses, open [the local routed wall](http://127.0.0.1:3000/wall/#routed) and click **Start all 8**. The wall requires each download to use the same public exit IP seen at startup. If the preflight reports a duplicate or missing IP, fix or replace the named profile and rerun the command. If you are using a separate Linux host, follow the SSH port-forward steps below.

### Manual setup for known public exit IPs

#### 1. Get the host and the tunnel profiles

- Use one Ubuntu 24.04 host (a Linux VM or a server) with SSH access. Install Node.js 20+, `wireguard-tools`, and `iproute2`; `setpriv` is provided by `util-linux`. Copy the full StreamGrid project to a directory accessible by your regular Linux login, and run `npm ci` there. Run only trusted project code on this host.
- Obtain eight independent **IPv4 WireGuard profiles with distinct known egress IPv4s**. They can use the same region. Addresses don't need to be permanently dedicated if you know the eight distinct exits for this run. They must support simultaneous connections with distinct client keys/sessions. You need usable WireGuard profiles, not the Windows Windscribe app's locations or eight VPN server names. You can use your own gateways (see the [single-peer gateway guide](../wireguard/README.md)) or profiles you are authorized to use. This launcher doesn't create cloud accounts or allocate addresses. On a shared gateway, the operator must assign a different egress IPv4 to each tunnel; separate client tunnel addresses by themselves are not enough.
- From your existing Cloudflare Pages or Workers test page, note the project hostname. The file `https://<that-host>/test-pattern-v1.mp4` must be the exact MP4 supplied with StreamGrid. `https://<that-host>/cdn-cgi/trace` must return `h=` and `ip=` lines for that hostname. Don't use a site you don't operate. The worker pins the configured origin and bundled clip hash, and does not follow redirects.

#### 2. Configure the workers on Linux

```bash
sudo install -d -m 0700 /etc/streamgrid/routed-wall
sudo install -m 0600 /dev/null /etc/streamgrid/routed-wall/routes.json
sudoedit /etc/streamgrid/routed-wall/routes.json
```

In the JSON file, set `host` to your Cloudflare hostname (no `https://` or trailing slash). Set `routes` to a list of eight entries in screen order. Each entry needs `address` (the private IPv4 from the profile's `[Interface] Address` line, written as `/32`) and `expectedIpv4` (the public exit you assign to that route). For example, an entry with a tunnel address of `10.203.1.2/32` and an assigned public exit of `8.8.4.4` would be `{"address":"10.203.1.2/32","expectedIpv4":"8.8.4.4"}`. Use your assigned IPs, not the illustrative address. The eight `expectedIpv4` values must be distinct; private `address` values can repeat. You can set a tunnel-specific IPv4 resolver with the optional `dns` field.

Save the profiles as `/etc/streamgrid/routed-wall/screen-1.conf` through `/etc/streamgrid/routed-wall/screen-8.conf`. On each file use owner `root`, mode `0600`. Keep the WireGuard sections and keys, `Endpoint`, `AllowedIPs`, and `PersistentKeepalive` (if set); remove `Address`, `DNS`, `MTU`, routing options, and any hooks (`PreUp`, `PostUp`, etc.). The launcher reads **`wg setconf` format**, not the full `wg-quick` format. Each file must have one peer, a numeric IPv4 `Endpoint` with port, and `AllowedIPs = 0.0.0.0/0` (remove IPv6 routes). The worker uses IPv4 DNS through the tunnel. Never paste private keys in chat, commit them, or include them in the browser site.

#### 3. Start the wall and verify

On the Linux host, from the directory containing the project, run:

```bash
sudo bash "$(pwd)/ops/routed-wall/run-linux.sh" /etc/streamgrid/routed-wall
```

Leave it running. It gives each worker only a WireGuard network interface and uses private Unix sockets to transfer the clip to the wall server. It does not modify the host's default network route. The server binds to loopback; do not open port 3000 publicly.

On Windows, open PowerShell and run:

```powershell
$linuxLogin = Read-Host 'Enter your Linux SSH login (user@server)'
ssh.exe -N -o ExitOnForwardFailure=yes -L 127.0.0.1:3300:127.0.0.1:3000 $linuxLogin
```

Verify the server's SSH fingerprint before connecting. Keep that window open, then go to [the live wall over SSH](http://127.0.0.1:3300/wall/#routed). Click **Start all 8**. Each tile must verify the public IPv4 reported by the clip host and fetch the matching MP4 on the same HTTPS connection. If any route can't be verified or the download fails, **Start all 8** withholds playback for the batch. Each tile can also be started separately for troubleshooting. Use **Stop all** to stop loading or playing, and **Ctrl+C** on the Linux launcher to remove its temporary workers and namespaces.

This is a routed **download** test followed by local playback, not a continuous measurement of playback data over the tunnels. Already downloaded bytes can be played locally even if you disconnect a tunnel afterward. To check that a failed tunnel cannot silently retry over the host connection, stop one of your VPN endpoints **before** a new batch; that screen should show **Blocked** and the batch should not play. There is no direct-download fallback in WireGuard mode.