# Regional WireGuard endpoints

Start with two endpoints. Each is a small dedicated **Ubuntu Server 24.04 VM with a reserved public IPv4** in a different cloud region. It routes for exactly one WireGuard peer. Each **player** runs separately, on its own Windows PC or Windows VM. The player VM and the VPN endpoint VM are different things. Nothing in this setup provisions cloud resources or turns individual iframes in the same wall tab into separate network clients.

| Player environment | Gateway region (example) | Site ID | Player tunnel address |
| --- | --- | --- | --- |
| `sg-player-1` | US East | `1` | `10.203.1.2/32` |
| `sg-player-2` | Western Europe | `2` | `10.203.2.2/32` |

## 1. Create the gateway VMs

1. In your cloud account, create a fresh Ubuntu Server 24.04 VM in each region. Reserve a separate public IPv4 for each VM. The IP must handle both incoming UDP and outbound internet traffic; an ingress-only floating IP or a shared outbound NAT will not give the player the expected dedicated IP. A cloud example is an AWS EC2 instance in a public subnet with an Elastic IP associated with its primary private IP and a route to the internet gateway.
2. In each VM's cloud firewall, allow inbound **UDP 51820** from the player's ordinary public IP if it is stable. Allow inbound **TCP 22** only from your administration IP, using SSH key authentication. Allow outbound internet traffic, including DNS and HTTPS. Do not open a public proxy, RDP, or a StreamGrid port on these VMs.
3. Use dedicated gateway VMs with one internet uplink, inside networks that do not overlap the tunnel addresses. Remove any conflicting setup by using a fresh VM, not by disabling an existing host's firewall. If the cloud offers a metadata service, disable it on the gateway when it isn't needed. Update Ubuntu and install the official packages on each VM:

   ```bash
   sudo apt-get update
   sudo apt-get upgrade -y
   sudo apt-get install -y wireguard-tools nftables
   ```

   The installer manages IPv4 forwarding while the tunnel is up. It loads its own `streamgrid_vpn` nftables table without clearing other tables; it drops unrelated forwarded traffic, denies WireGuard peer access to gateway services and restricted IPv4 ranges, and does not route IPv6. Don't use it on a VM already acting as a router or sharing Docker or other forwarding services. An existing firewall can still block UDP or forwarding. Do not enable or reload the stock `nftables.service` on top of this setup if its configuration starts with `flush ruleset`; `wg-quick` loads these rules itself.

## 2. Create the Windows peers and install the gateways

1. On **each player environment**, install [WireGuard for Windows](https://www.wireguard.com/install/). Run the WireGuard app and choose **Add Tunnel → Add empty tunnel**. Name it `sg-player-1` or `sg-player-2`, as appropriate. Leave the editor open. Record the **public key** displayed above the editor. The `PrivateKey` line stays only on this player. Generate a different key on the second player.
2. From Windows PowerShell, upload the installer to each gateway. At the prompts, enter that gateway's SSH account (such as `ubuntu`) and its reserved IPv4:

   ```powershell
   $gateway = Read-Host 'Gateway SSH login (user@reserved-IPv4)'
   scp.exe 'C:\Projects\streamgrid-pro\ops\wireguard\setup-endpoint.sh' "${gateway}:setup-endpoint.sh"
   ssh.exe $gateway
   ```

   Verify the SSH host key against the provider's console before trusting a new host. In the Ubuntu SSH session, run the installer with the inputs for that gateway:

   ```bash
   read -r -p 'Reserved IPv4 of this VM: ' gateway_ip
   read -r -p 'Site ID (1 for the first player, 2 for the second): ' site_id
   read -r -p 'Matching Windows player public key: ' player_public_key
   sudo bash "$HOME/setup-endpoint.sh" "$gateway_ip" "$site_id" "$player_public_key"
   ```

   The installer keeps the gateway's private key in `/etc/wireguard/sgvpn.key` with root-only file permissions. It enables `wg-quick@sgvpn.service` on boot and prints the lines the matching Windows client needs. Re-running on the same gateway preserves its key and restarts the tunnel; it replaces the old authorized peer if you supply a new player public key.
3. In the matching player's WireGuard editor, retain the existing `[Interface]` heading and `PrivateKey`. Paste just the block beginning with `Address =` beneath `PrivateKey`. Save and activate the tunnel. Repeat separately on the other player. Do not activate both profiles on one Windows installation: the route and firewall apply to the whole player environment.

## 3. Verify before playback

On each **Windows player**, with the tunnel activated, verify that the observed external IPv4 matches the reserved IP assigned to that player. The command below makes a request to the public IP check service ipify:

```powershell
$expected = Read-Host 'This player gateway reserved IPv4'
$observed = curl.exe -4 --noproxy '*' --fail --silent --show-error --max-time 10 https://api4.ipify.org
if ($LASTEXITCODE -ne 0 -or $observed -ne $expected) {
    throw "Wrong or unavailable egress IPv4; expected $expected, observed $observed. Do not start playback."
}
"Verified IPv4: $observed"
```

- Both players must report **different** expected IPs. Also check the IPv4 from each player's browser at `https://api4.ipify.org`, using the same browser that will play the clip and no browser proxy. An optional IPv6 check, `curl.exe -6 --noproxy '*' --max-time 10 https://api6.ipify.org`, should fail because the gateway does not forward IPv6.
- On each **Ubuntu gateway**, run `sudo wg show sgvpn` to confirm a recent handshake and nonzero transfer. No handshake usually points to the endpoint address, UDP firewall, or mismatched keys. A handshake with the wrong public IPv4 usually means the provider is using a different outbound address; fix that rather than trusting the region label.
- Keep the [Windows WireGuard full-tunnel blocking behavior](https://git.zx2c4.com/wireguard-windows/about/docs/netquirk.md) enabled (the two `/0` routes in the generated profile). To test that playback cannot silently fall back while the tunnel is **active**, stop `wg-quick@sgvpn.service` from the gateway's SSH session, then confirm the Windows IPv4 check fails. Start the service and repeat the IP check. **Deactivating** WireGuard on Windows removes that blocking behavior and may restore the normal internet route. If fallback must be blocked even with WireGuard deactivated, restrict each VM's network outside the guest so it can reach only its gateway's UDP endpoint, apart from local network setup traffic.
- Once verified, open the same HTTPS-hosted [Regional Playback Check](../../README.md#regional-playback-check) on both players. Use the synthetic clip or media you own or are authorized to test. A page on `127.0.0.1` uses the VM's own loopback, not the VPN or the Windows host. The comparison page labels reports but does not assign or verify a route.

To scale one dedicated IPv4 per screen, repeat with a separate player environment and a separate reserved egress IP per screen. Running multiple wall tiles on one player still shares one egress IP. A combined display would need to show the separate players' outputs; it is not part of this endpoint setup. Cloud-region IPs are data-center IPs, and regional network measurements are not necessarily representative of residential connections.

Use the [egress preflight](../egress/README.md) to compare up to 128 players' observed public IPv4s in one run, whether your routes use reserved or shared exits. This installer still supports one peer per gateway.

## Stop or remove an endpoint

Stop the player, then run on its dedicated Ubuntu gateway:

```bash
sudo systemctl disable --now wg-quick@sgvpn.service
sudo sysctl -w net.ipv4.ip_forward=0
sudo nft delete table inet streamgrid_vpn
sudo rm -f /etc/wireguard/sgvpn.conf /etc/wireguard/sgvpn.nft /etc/wireguard/sgvpn.key
```

Remove the matching WireGuard profile from the player. Delete the unused VM and release its reserved IP if you no longer need them; both may incur charges until removed.

## Local installer checks

From Git Bash on Windows, run `bash /c/Projects/streamgrid-pro/ops/wireguard/test-endpoint.sh`. It checks input validation and generated configs without needing root, creating a tunnel, or contacting a server. Use the live verification steps above to check a deployed gateway.