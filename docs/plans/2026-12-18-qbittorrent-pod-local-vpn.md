# Put qBittorrent on a pod-local VPN

qBittorrent, Gluetun and the split DNS resolver share one pod in `downloads`.
The Web UI hostname, service, config PVC and NFS downloads mount stay where
they are. Gluetun and qBittorrent take the same static forwarded port from the
existing Bitwarden item, so there is no forwarding DNAT or port-sync sidecar.
There are no declared clients of the old gateway proxy; check for out-of-band
clients before retirement. Leave unrelated Multus and node networking alone.

Startup waits for Gluetun health. The qBittorrent UID can only send traffic
via loopback or WireGuard, except for established Web UI replies. This guard
is in a separate iptables table so it survives Gluetun's own firewall changes.
It needs Gluetun's userspace WireGuard (`WIREGUARD_IMPLEMENTATION: userspace`):
with the kernel implementation the encrypted packets still count as
qBittorrent's, so the guard drops them on `eth0` and qBittorrent has no network.
The loopback resolver sends cluster names to CoreDNS and public queries to
Cloudflare over TLS through the tunnel.

## Cutover

1. Verify the Bitwarden item still has the three WireGuard fields plus
   `FIREWALL_VPN_INPUT_PORTS` (a single provider-assigned port), that eligible
   nodes have the TUN device, and that no other client uses the old proxy.
2. Before merging, suspend the old qBittorrent Flux Kustomization and HelmRelease,
   and the old gateway Flux Kustomization and HelmRelease. Stop the old
   placement reconciler and scale the old qBittorrent and VPN gateway Deployments
   to zero. Verify their pods have stopped. The old and new gateway must never
   log in concurrently with the same WireGuard credentials. Do not delete the
   config PVC or PV.
3. Merge the change and reconcile `cluster-apps`. Resume the surviving
   qBittorrent Kustomization and HelmRelease if still suspended. Reconcile and
   verify that there is exactly one qBittorrent pod and the same Web UI and
   config claim are available. If the saved qBittorrent preferences explicitly
   bind to the old Multus interface or IP, clear that stale binding (or select
   `wg0`). The old gateway, DNS workload and placement reconciler are no longer
   declared in Git.
4. Verify cluster and public DNS separately. From qBittorrent, compare external
   egress with the expected VPN provider and verify that public IPv4/IPv6 and
   public DNS fail during a planned tunnel interruption, not just that the pod
   becomes unready. Check that the listening port matches the provider setting
   and restart/reschedule once to confirm the VPN returns with the app.

If cutover fails, stop the new VPN session before reverting the commit and
restoring the old gateway and qBittorrent. Keep the same claim throughout.
