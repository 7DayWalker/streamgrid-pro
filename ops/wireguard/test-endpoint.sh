#!/usr/bin/env bash
# Run with Bash; only validates input handling, routing discovery and config generation.
set -euo pipefail

installer="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/setup-endpoint.sh"
source "$installer"

fail() { printf 'FAIL: %s\n' "$*" >&2; exit 1; }
reject() { if "$@"; then fail "unexpectedly accepted $*"; fi; }
contains() { [[ $1 == *"$2"* ]] || fail "missing $2"; }
excludes() { [[ $1 != *"$2"* ]] || fail "unexpected $2"; }

public_ipv4 93.184.216.34 || fail 'public address rejected'
for value in 10.203.1.2 100.64.0.0 127.0.0.1 169.254.169.254 168.63.129.16 \
  172.31.0.1 192.168.1.1 198.51.100.12 203.0.113.255 224.0.0.1 255.255.255.255 \
  1.2.03.4 1.2.3.256 1.2.3.4/24 1.2.3.4:51820 ::1 example.org; do
  reject public_ipv4 "$value"
done
for value in 1 2 254; do valid_site_id "$value" || fail "invalid site $value"; done
for value in '' 0 01 255 '1; echo unwanted'; do reject valid_site_id "$value"; done

player_key=$(printf '%042dA=' 0)
server_key=$(printf '%042dE=' 0)
valid_public_key "$player_key" || fail 'public key rejected'
reject valid_public_key "${player_key%=}x"
reject valid_public_key "${player_key%A=}B="
reject valid_public_key AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=
reject valid_public_key $'injected\n[Peer]'

ip() {
  [[ $* == '-4 -o route get 1.1.1.1' ]] || fail "unexpected ip arguments: $*"
  printf '%s\n' "$mock_route"
}
mock_route='1.1.1.1 via 192.168.1.1 dev ens5 src 192.168.1.2 uid 0'
[[ $(default_uplink) == ens5 ]] || fail 'IPv4 uplink not detected'
for mock_route in 'local 1.1.1.1 dev lo' '1.1.1.1 dev sgvpn' 'blackhole 1.1.1.1'; do
  reject default_uplink
done

for site in 1 2; do
  server=$(render_server "$site" "$player_key" /etc/wireguard)
  client=$(render_client 93.184.216.34 "$site" "$server_key")
  firewall=$(render_firewall ens5 "$site" 93.184.216.34)
  contains "$server" "Address = 10.203.$site.1/30"
  contains "$server" "AllowedIPs = 10.203.$site.2/32"
  contains "$server" "PublicKey = $player_key"
  contains "$server" 'ListenPort = 51820'
  contains "$server" 'PreUp = nft -f /etc/wireguard/sgvpn.nft'
  excludes "$server" 'PrivateKey ='
  contains "$client" "Address = 10.203.$site.2/32"
  contains "$client" "PublicKey = $server_key"
  contains "$client" 'Endpoint = 93.184.216.34:51820'
  contains "$client" 'AllowedIPs = 0.0.0.0/0, ::/0'
  contains "$client" 'DNS = 1.1.1.1'
  excludes "$client" 'PrivateKey ='
  contains "$firewall" 'iifname "sgvpn" drop'
  contains "$firewall" 'hook forward priority filter; policy drop;'
  contains "$firewall" 'ip daddr != 93.184.216.34 ip daddr != @non_public_ipv4'
  contains "$firewall" '169.254.0.0/16'
  contains "$firewall" "oifname \"ens5\" ip saddr 10.203.$site.2 masquerade"
  excludes "$firewall" 'flush ruleset'
done

contains "$(bash "$installer" --help)" 'PUBLIC_IPV4 SITE_ID PLAYER_PUBLIC_KEY'
reject bash "$installer"
reject bash "$installer" 10.0.0.1 1 "$player_key"
reject bash "$installer" 93.184.216.34 01 "$player_key"
reject bash "$installer" 93.184.216.34 1 'invalid'
printf 'WireGuard endpoint checks passed.\n'