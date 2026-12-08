#!/usr/bin/env bash
set -euo pipefail

die() { printf 'Routed wall: %s\n' "$*" >&2; exit 1; }
if [[ $# -eq 1 && $1 == --help ]]; then
  printf 'Usage: sudo bash run-linux.sh /etc/streamgrid/routed-wall\n'
  printf '       sudo bash run-linux.sh --diagnostic CLOUDFLARE_URL /absolute/path/to/profile.conf\n'
  printf '       sudo bash run-linux.sh --profiles CLOUDFLARE_URL /absolute/path/to/profile-folder [SCREENS]\n'
  printf '       sudo bash run-linux.sh --profiles-6 CLOUDFLARE_URL /absolute/path/to/profile-folder [SCREENS]\n'
  printf '       sudo --preserve-env=DISPLAY,XAUTHORITY,PULSE_SERVER bash run-linux.sh --youtube-6 CLOUDFLARE_URL /absolute/path/to/profile-folder YOUTUBE_URL [chrome|firefox]\n'
  printf 'SCREENS is optional. Six tunnels support 6, 12, 24, 48 or 96 screens; eight support 8, 16, 32, 64 or 128.\n'
  exit 0
fi
mode=wireguard
youtube=0
route_count=8
screen_count=8
if [[ $# -eq 3 && $1 == --diagnostic && $3 == /* ]]; then
  mode=diagnostic
  route_count=1
  screen_count=1
  site=$2
  profile=$3
elif [[ ( $# -eq 4 || $# -eq 5 ) && $1 == --youtube-6 && $3 == /* ]]; then
  mode=preflight
  youtube=1
  route_count=6
  screen_count=6
  site=$2
  profiles_dir=$3
  video=$4
  browser=${5-chrome}
  [[ $browser == chrome || $browser == firefox ]] || die 'Choose chrome or firefox for the YouTube pilot.'
elif [[ ( $# -eq 3 || $# -eq 4 ) && ( $1 == --profiles || $1 == --profiles-6 ) && $3 == /* ]]; then
  mode=preflight
  if [[ $1 == --profiles-6 ]]; then route_count=6; fi
  screen_count=$route_count
  if [[ $# -eq 4 ]]; then
    [[ $4 =~ ^[1-9][0-9]{0,3}$ ]] || die 'The screen count must be a positive whole number.'
    screen_count=$4
  fi
  site=$2
  profiles_dir=$3
elif [[ $# -eq 1 && $1 == /* ]]; then
  conf_dir=$1
else
  die 'See run-linux.sh --help for the available modes.'
fi
[[ $(uname -s) == Linux && $EUID -eq 0 && ${SUDO_UID:-0} != 0 ]] || die 'Run with sudo from a non-root Linux login.'

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
for executable in ip wg setpriv node; do command -v "$executable" >/dev/null || die "Missing $executable."; done
node_bin=$(command -v node)
[[ $("$node_bin" -p 'Number(process.versions.node.split(".")[0])') -ge 20 ]] || die 'Node.js 20+ is required.'
[[ -d $root/node_modules/express ]] || die "Run npm ci in $root as your regular user first."

if [[ $mode == wireguard ]]; then
  [[ -d $conf_dir && ! -L $conf_dir && $(stat -c '%u:%a' -- "$conf_dir") == 0:700 ]] || die 'The configuration directory must be owned by root with mode 0700.'
  for file in "$conf_dir/routes.json" "$conf_dir"/screen-{1,2,3,4,5,6,7,8}.conf; do
    [[ -f $file && ! -L $file && $(stat -c '%u:%a' -- "$file") == 0:600 ]] || die "$file must be owned by root with mode 0600."
  done
fi

as_user=(setpriv --reuid "$SUDO_UID" --regid "$SUDO_GID" --clear-groups --no-new-privs env -i PATH=/usr/bin:/bin)
if ((youtube)); then
  "${as_user[@]}" "$node_bin" "$root/ops/routed-wall/youtube-screen.js" validate "$video"
  entry=$(getent passwd "$SUDO_UID") || die 'Could not find the home directory of the Linux login.'
  IFS=: read -r _ _ _ _ _ user_home _ <<< "$entry"
  [[ $user_home == /* ]] || die 'The Linux login must have an absolute home directory.'
  if [[ $browser == firefox ]]; then
    browser_name=Firefox
    browser_bin=''
    for candidate in "$user_home/.local/opt/firefox/firefox" /opt/firefox/firefox /usr/lib/firefox/firefox /usr/lib/firefox-esr/firefox-esr; do
      if [[ -x $candidate ]]; then browser_bin=$candidate; break; fi
    done
    [[ -n $browser_bin ]] || die 'Install native Firefox for Linux (Mozilla package or tarball, not Snap). See the routed wall guide.'
  else
    browser_name=Chrome
    browser_bin=$(command -v google-chrome-stable || command -v google-chrome) || die 'Install Google Chrome for Linux in this distribution or desktop first.'
  fi
  [[ $browser_bin == /* && -x $browser_bin ]] || die "A native Linux $browser_name executable is required."
  [[ ${DISPLAY:-} =~ ^(unix)?:([0-9]+)(\.[0-9]+)?$ ]] || die 'A local X11/XWayland display is required. Use WSLg or a Linux desktop and preserve DISPLAY in sudo.'
  [[ -S /tmp/.X11-unix/X${BASH_REMATCH[2]} ]] || die 'The local X11 display socket was not found.'
  display_env=("DISPLAY=$DISPLAY")
  xauth=${XAUTHORITY:-}
  if [[ -z $xauth && -f $user_home/.Xauthority ]]; then xauth="$user_home/.Xauthority"; fi
  if [[ -n $xauth ]]; then display_env+=("XAUTHORITY=$xauth"); fi
  if [[ ${PULSE_SERVER:-} == unix:/* && -S ${PULSE_SERVER#unix:} ]]; then display_env+=("PULSE_SERVER=$PULSE_SERVER"); fi
  # Run the browser as the Linux login with its sandbox enabled.
  as_browser_user=(setpriv --reuid "$SUDO_UID" --regid "$SUDO_GID" --clear-groups env -i PATH=/usr/bin:/bin "${display_env[@]}")
fi
runtime=$(mktemp -d /run/streamgrid-wall.XXXXXXXX)
workers=()
namespaces=()
players=()
resolver_dirs=()
unmoved=''
wall_pid=''
cleanup() {
  trap - EXIT INT TERM
  if [[ -n $wall_pid ]]; then kill "$wall_pid" 2>/dev/null || true; fi
  for pid in "${players[@]}" "${workers[@]}"; do kill "$pid" 2>/dev/null || true; done
  if [[ -n $wall_pid ]]; then wait "$wall_pid" 2>/dev/null || true; fi
  for pid in "${players[@]}" "${workers[@]}"; do wait "$pid" 2>/dev/null || true; done
  if [[ -n $unmoved ]]; then ip link del "$unmoved" 2>/dev/null || true; fi
  for namespace in "${namespaces[@]}"; do ip netns del "$namespace" 2>/dev/null || true; done
  for directory in "${resolver_dirs[@]}"; do
    rm -f -- "$directory/resolv.conf" "$directory/nsswitch.conf"
    rmdir -- "$directory"
  done
  rm -rf -- "$runtime"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

chmod 0755 -- "$runtime"
if [[ $mode != wireguard ]]; then
  conf_dir=$runtime/private
  install -d -m 0700 -- "$conf_dir"
  if [[ $mode == diagnostic ]]; then
    profiles=("$profile")
  else
    [[ -d $profiles_dir ]] || die 'The selected profile folder does not exist.'
    export LC_ALL=C
    shopt -s nullglob
    profiles=("$profiles_dir"/*.conf)
    [[ ${#profiles[@]} -eq $route_count ]] || die "Expected exactly $route_count .conf files in the selected folder; found ${#profiles[@]}."
  fi
  for index in "${!profiles[@]}"; do
    source_profile=${profiles[index]}
    screen=$((index + 1))
    [[ -f $source_profile && ! -L $source_profile ]] || die "Screen $screen needs a regular profile file, not a symlink."
    if [[ $mode == preflight ]]; then printf 'Screen %s: %q\n' "$screen" "${source_profile##*/}"; fi
    # Read the original as the regular user; only the root-owned staging file contains keys.
    (umask 077; "${as_user[@]}" "$node_bin" "$root/ops/routed-wall/worker.js" prepare-single "$source_profile" "$site" > "$conf_dir/prepared") || die "Could not prepare the profile for screen $screen."
    (umask 077; head -n 1 -- "$conf_dir/prepared" >> "$conf_dir/plans.jsonl")
    (umask 077; tail -n +2 -- "$conf_dir/prepared" > "$conf_dir/screen-$screen.conf")
    rm -- "$conf_dir/prepared"
  done
  install -m 0600 -o "$SUDO_UID" -g "$SUDO_GID" /dev/null "$runtime/routes.json"
  if [[ $mode == diagnostic ]]; then
    cat -- "$conf_dir/plans.jsonl" > "$runtime/routes.json"
  else
    "${as_user[@]}" "$node_bin" "$root/ops/routed-wall/batch-profiles.js" combine "$route_count" "$screen_count" < "$conf_dir/plans.jsonl" > "$runtime/routes.json"
  fi
else
  install -m 0600 -o "$SUDO_UID" -g "$SUDO_GID" "$conf_dir/routes.json" "$runtime/routes.json"
fi
plan=$("${as_user[@]}" "$node_bin" "$root/ops/routed-wall/worker.js" plan "$runtime/routes.json" "$mode")
mapfile -t lines <<< "$plan"
[[ ${#lines[@]} -eq $((route_count + 1)) ]] || die "Expected $route_count configured tunnels."
host=${lines[0]}
client_keys=()
for route in "${lines[@]:1}"; do
  IFS=$'\t' read -r screen address expected dns <<< "$route"
  namespace="sgwall-$BASHPID-$screen"
  iface="sg$screen-$BASHPID"
  ip netns add "$namespace"
  namespaces+=("$namespace")
  ip link add "$iface" type wireguard
  unmoved=$iface
  ip link set "$iface" netns "$namespace"
  unmoved=''
  ip -n "$namespace" link set "$iface" name wg0
  ip netns exec "$namespace" env WG_ENDPOINT_RESOLUTION_RETRIES=0 wg setconf wg0 "$conf_dir/screen-$screen.conf"
  client_key=$(ip netns exec "$namespace" wg show wg0 public-key)
  [[ -n $client_key && $client_key != '(none)' ]] || die "Screen $screen does not have a client key."
  for key in "${client_keys[@]}"; do
    [[ $key != "$client_key" ]] || die "Screen $screen reuses a client key. Generate an independent profile for it."
  done
  client_keys+=("$client_key")
  peers=$(ip netns exec "$namespace" wg show wg0 allowed-ips)
  [[ $peers != *$'\n'* && ${peers#*$'\t'} == 0.0.0.0/0 ]] || die "Screen $screen requires one WireGuard peer with AllowedIPs = 0.0.0.0/0."
  endpoint=$(ip netns exec "$namespace" wg show wg0 endpoints)
  [[ ${endpoint#*$'\t'} =~ ^[0-9.]+:[0-9]+$ ]] || die "Screen $screen requires a numeric IPv4 WireGuard endpoint."
  ip -n "$namespace" -4 addr add "$address" dev wg0
  ip -n "$namespace" link set wg0 up
  ip -n "$namespace" -4 route add default dev wg0

  if ((youtube)); then
    # Bind resolver files only inside the browser's namespace. There is no host network interface there.
    mkdir -p -- /etc/netns
    directory=/etc/netns/$namespace
    mkdir -m 0755 -- "$directory"
    resolver_dirs+=("$directory")
    printf 'nameserver %s\noptions timeout:2 attempts:2\n' "$dns" > "$directory/resolv.conf"
    sed 's/^hosts:.*/hosts: files dns/' /etc/nsswitch.conf > "$directory/nsswitch.conf"
    chmod 0644 -- "$directory/resolv.conf" "$directory/nsswitch.conf"
    ip -n "$namespace" link set lo up
    if ! ip netns exec "$namespace" cmp -s /etc/resolv.conf "$directory/resolv.conf" ||
       ! ip netns exec "$namespace" cmp -s /etc/nsswitch.conf "$directory/nsswitch.conf"; then
      die "Could not apply the isolated DNS configuration for screen $screen."
    fi
  fi

  install -d -m 0700 -o "$SUDO_UID" -g "$SUDO_GID" -- "$runtime/$screen"
  socket="$runtime/$screen/worker.sock"
  ip netns exec "$namespace" "${as_user[@]}" "$node_bin" "$root/ops/routed-wall/worker.js" serve "$host" "$expected" "$socket" "$dns" &
  workers+=("$!")
done

for route in "${lines[@]:1}"; do
  screen=${route%%$'\t'*}
  socket="$runtime/$screen/worker.sock"
  for ((attempt = 0; attempt < 60; attempt++)); do
    [[ -S $socket ]] && break
    sleep .1
  done
  [[ -S $socket ]] || die "Worker $screen did not start."
done

if [[ $mode == preflight ]]; then
  printf 'Checking all %s tunnels against the clip host. This can take up to 21 seconds.\n' "$route_count"
  pinned=$("${as_user[@]}" "$node_bin" "$root/ops/routed-wall/batch-profiles.js" pin "$runtime/routes.json" "$runtime")
  printf '%s\n' "$pinned" > "$runtime/routes.json"
  printf 'Preflight passed: %s distinct public IPv4 addresses shared by %s screens. Each screen rechecks its assigned exit before loading.\n' "$route_count" "$screen_count"
  mode=wireguard
fi

if ((youtube)); then
  printf 'Opening six YouTube test windows in %s. Load the player in each window, then press Play inside it. Ctrl+C closes the pilot.\n' "$browser_name"
  for route in "${lines[@]:1}"; do
    screen=${route%%$'\t'*}
    namespace=${namespaces[screen-1]}
    ip netns exec "$namespace" "${as_browser_user[@]}" HOME="$runtime/$screen" \
      "$node_bin" "$root/ops/routed-wall/youtube-screen.js" run "$runtime/routes.json" "$screen" "$browser_bin" "$video" "$browser" &
    players+=("$!")
  done
  for pid in "${players[@]}"; do wait "$pid" || die 'A YouTube window failed. See the screen error above.'; done
  exit 0
fi

printf 'Open http://127.0.0.1:3000/wall/#routed from this host or through an SSH local port forward. Ctrl+C stops the pilot.\n'
"${as_user[@]}" HOST=127.0.0.1 PORT=3000 STREAMGRID_ROUTED_MODE="$mode" \
  STREAMGRID_ROUTED_CONFIG="$runtime/routes.json" STREAMGRID_ROUTED_SOCKETS="$runtime" "$node_bin" "$root/server.js" &
wall_pid=$!
wait "$wall_pid"