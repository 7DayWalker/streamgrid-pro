#!/usr/bin/env bash
# Run on a dedicated Ubuntu 24.04 VM. No client private key is needed here.

vpn_interface=sgvpn
vpn_table=streamgrid_vpn
vpn_port=51820
vpn_dns=1.1.1.1
vpn_blocked_ipv4=(
  0.0.0.0/8 10.0.0.0/8 100.64.0.0/10 127.0.0.0/8 168.63.129.16/32
  169.254.0.0/16 172.16.0.0/12 192.0.0.0/24 192.0.2.0/24 192.88.99.0/24
  192.168.0.0/16 198.18.0.0/15 198.51.100.0/24 203.0.113.0/24 224.0.0.0/3
)

usage() {
  printf 'Usage: sudo bash setup-endpoint.sh PUBLIC_IPV4 SITE_ID PLAYER_PUBLIC_KEY\n'
  printf 'SITE_ID is an integer from 1 to 254. Run on one dedicated Ubuntu 24.04 VM per endpoint.\n'
}

die() {
  printf 'WireGuard setup: %s\n' "$*" >&2
  exit 1
}

ipv4_number() {
  local octet='(0|[1-9][0-9]{0,2})' a b c d
  [[ $1 =~ ^${octet}\.${octet}\.${octet}\.${octet}$ ]] || return 1
  IFS=. read -r a b c d <<< "$1"
  (( a <= 255 && b <= 255 && c <= 255 && d <= 255 )) || return 1
  printf '%d\n' "$(( (a << 24) | (b << 16) | (c << 8) | d ))"
}

public_ipv4() {
  local address range network shift_bits
  address=$(ipv4_number "$1") || return 1
  for range in "${vpn_blocked_ipv4[@]}"; do
    network=$(ipv4_number "${range%/*}") || return 1
    shift_bits=$(( 32 - ${range#*/} ))
    (( (address >> shift_bits) == (network >> shift_bits) )) && return 1
  done
  return 0
}

valid_site_id() {
  [[ $1 =~ ^[1-9][0-9]{0,2}$ ]] && (( $1 <= 254 ))
}

valid_public_key() {
  [[ $1 =~ ^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$ && $1 != AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA= ]]
}

default_uplink() {
  local route field next=0
  local -a fields
  route=$(ip -4 -o route get "$vpn_dns") || return 1
  read -r -a fields <<< "$route"
  for field in "${fields[@]}"; do
    if (( next )); then
      [[ $field =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,14}$ && $field != lo && $field != "$vpn_interface" ]] || return 1
      printf '%s\n' "$field"
      return 0
    fi
    if [[ $field == dev ]]; then next=1; fi
  done
  return 1
}

render_firewall() {
  local uplink=$1 site=$2 public_ip=$3 blocked
  local player_ip="10.203.$site.2"
  printf -v blocked '%s, ' "${vpn_blocked_ipv4[@]}"
  cat <<EOF
# Managed by StreamGrid WireGuard setup
# Replace only this table atomically; never flush the host's whole ruleset.
add table inet $vpn_table
delete table inet $vpn_table
table inet $vpn_table {
  set non_public_ipv4 {
    type ipv4_addr
    flags interval
    elements = { ${blocked%, } }
  }

  chain input {
    type filter hook input priority filter; policy accept;
    iifname "$vpn_interface" drop
  }

  chain forward {
    type filter hook forward priority filter; policy drop;
    ct state invalid drop
    iifname "$vpn_interface" oifname "$uplink" ip saddr $player_ip ip daddr != $public_ip ip daddr != @non_public_ipv4 accept
    iifname "$uplink" oifname "$vpn_interface" ip daddr $player_ip ct state established,related accept
  }

  chain postrouting {
    type nat hook postrouting priority srcnat; policy accept;
    iifname "$vpn_interface" oifname "$uplink" ip saddr $player_ip masquerade
  }
}
EOF
}

render_server() {
  local site=$1 player_key=$2 config_dir=$3
  cat <<EOF
# Managed by StreamGrid WireGuard setup
[Interface]
Address = 10.203.$site.1/30
ListenPort = $vpn_port
PreUp = nft -f $config_dir/$vpn_interface.nft
PostUp = wg set %i private-key $config_dir/$vpn_interface.key
PostUp = sysctl -q -w net.ipv4.ip_forward=1
PostDown = sysctl -q -w net.ipv4.ip_forward=0

[Peer]
PublicKey = $player_key
AllowedIPs = 10.203.$site.2/32
EOF
}

render_client() {
  local public_ip=$1 site=$2 server_key=$3
  cat <<EOF
Keep the Windows client's existing [Interface] section and PrivateKey. Add below PrivateKey:

Address = 10.203.$site.2/32
DNS = $vpn_dns

[Peer]
PublicKey = $server_key
Endpoint = $public_ip:$vpn_port
AllowedIPs = 0.0.0.0/0, ::/0
PersistentKeepalive = 25
EOF
}

install_endpoint() (
  local public_ip=$1 site=$2 player_key=$3
  local config_dir=/etc/wireguard service="wg-quick@$vpn_interface.service"
  local uplink server_key name dep workdir
  umask 077
  for dep in ip wg wg-quick nft systemctl sysctl flock; do
    command -v "$dep" >/dev/null || die "Missing $dep. See the endpoint prerequisites."
  done
  exec 9>/run/streamgrid-vpn.lock
  flock -n 9 || die 'Another endpoint setup is running.'
  uplink=$(default_uplink) || die 'No supported IPv4 outbound interface found.'

  mkdir -p -- "$config_dir"
  for name in "$vpn_interface.conf" "$vpn_interface.nft"; do
    if [[ -e $config_dir/$name || -L $config_dir/$name ]]; then
      [[ -f $config_dir/$name && ! -L $config_dir/$name ]] &&
        grep -Fxq '# Managed by StreamGrid WireGuard setup' "$config_dir/$name" ||
        die "Refusing to overwrite unmanaged $config_dir/$name."
    fi
  done
  if ip link show dev "$vpn_interface" >/dev/null 2>&1 && ! systemctl is-active --quiet "$service"; then
    die "An unmanaged $vpn_interface interface is already running."
  fi

  workdir=$(mktemp -d "$config_dir/.sgvpn.XXXXXXXX")
  trap 'rm -f -- "$workdir/sgvpn.key" "$workdir/sgvpn.conf" "$workdir/sgvpn.nft"; rmdir -- "$workdir"' EXIT
  render_firewall "$uplink" "$site" "$public_ip" > "$workdir/$vpn_interface.nft"
  nft --check --file "$workdir/$vpn_interface.nft"
  render_server "$site" "$player_key" "$config_dir" > "$workdir/$vpn_interface.conf"

  if [[ -e $config_dir/$vpn_interface.key || -L $config_dir/$vpn_interface.key ]]; then
    [[ -f $config_dir/$vpn_interface.key && ! -L $config_dir/$vpn_interface.key ]] || die 'Invalid server key file.'
    chmod 600 -- "$config_dir/$vpn_interface.key"
    server_key=$(wg pubkey < "$config_dir/$vpn_interface.key")
  else
    wg genkey > "$workdir/$vpn_interface.key"
    server_key=$(wg pubkey < "$workdir/$vpn_interface.key")
  fi
  [[ $server_key != "$player_key" ]] || die 'The client and server must have different keys.'
  if [[ -f $workdir/$vpn_interface.key ]]; then
    mv -T -- "$workdir/$vpn_interface.key" "$config_dir/$vpn_interface.key"
  fi
  mv -T -- "$workdir/$vpn_interface.nft" "$config_dir/$vpn_interface.nft"
  mv -T -- "$workdir/$vpn_interface.conf" "$config_dir/$vpn_interface.conf"
  systemctl restart "$service" || die "Tunnel failed to start. See: sudo journalctl -u $service -n 50 --no-pager"
  [[ $(wg show "$vpn_interface" public-key) == "$server_key" && $(wg show "$vpn_interface" peers) == "$player_key" ]] ||
    die 'Running tunnel keys do not match the installed configuration.'
  systemctl enable "$service"

  printf 'WireGuard is running on %s; verify the peer handshake and public IP from the player.\n\n' "$uplink"
  render_client "$public_ip" "$site" "$server_key"
)

main() {
  set -euo pipefail
  if [[ $# -eq 1 && $1 == --help ]]; then usage; return; fi
  if [[ $# -ne 3 ]]; then usage >&2; exit 1; fi
  public_ipv4 "$1" || die 'PUBLIC_IPV4 must be a public IPv4 address, not a hostname, private or reserved address.'
  valid_site_id "$2" || die 'SITE_ID must be an integer from 1 to 254.'
  valid_public_key "$3" || die 'PLAYER_PUBLIC_KEY must be a WireGuard public key.'
  [[ $(uname -s) == Linux && $EUID -eq 0 ]] || die 'Run this with sudo on the Ubuntu VPN VM, not on the Windows player.'
  install_endpoint "$@"
}

if [[ ${BASH_SOURCE[0]} == "$0" ]]; then main "$@"; fi