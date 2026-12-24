# Move the UniFi controller to UniFi OS Server

## Why

- The legacy controller runs `jacobalberty/unifi:v10.0.162` (Network 10.0.162, Dec 2025). That image
  has not shipped since: its 10.1 bump was reverted in Feb 2026, it is still on Ubuntu 20.04 with
  the distro's MongoDB 3.6, and there is no newer tag to move to.
- Ubiquiti made **Network 10.6 the last standalone Network Application**. Network 11+ ships only
  inside UniFi OS — on consoles, or self-hosted as **UniFi OS Server**.
- UniFi OS Server is the platform that keeps getting Network releases, so the controller moves
  there rather than to another 10.6-only image.

## Hosting choice

UniFi OS Server is officially an installer for a Linux host with Podman (Ubuntu 24.04+/Debian 13+,
systemd, ≥2 GB RAM). It runs every component as a systemd unit, so it is not offered as a normal
container image. Options considered:

| Option | Verdict |
| --- | --- |
| **`ghcr.io/lemker/unifi-os-server` on Kubernetes** (chosen) | Repackages Ubiquiti's own image for Docker/k8s; tracks UniFi OS releases (6.0.24 shipped as v2.0.0 on 2026-12-09) and ships k8s manifests. One privileged pod with PostgreSQL 14, RabbitMQ and MongoDB **inside** — nothing extra to run. Stays GitOps. |
| `connorsapps/unifi-os-helm` (external CNPG Postgres + RabbitMQ) | Labelled experimental / not production-ready by its author. More moving parts. |
| `unihosted/unifi-os-server-docker` | Docker Compose oriented, no k8s manifests. |
| A dedicated Linux VM with the official installer | The only Ubiquiti-supported path, but there is no VM platform in this repo and it would sit outside GitOps. Fallback if the container route misbehaves. |

Trade-offs accepted: the pod is `privileged` (systemd needs the cgroup tree; zwave-js-ui already
runs privileged in this namespace), and PostgreSQL/MongoDB live on `nfs-csi` like the legacy
controller's MongoDB did. VolSync backs up the whole `unifi-os-data` PVC, and UniFi OS writes its
own scheduled `.unf` backups under `/data` too.

## Layout

- `kubernetes/apps/default/unifi-os/` — new app, `unifi-os-data` PVC (32 Gi, `retain`), VolSync,
  Gatus. Takes over `${LB_UNIFI_CIDR_V4}` (inform on 8080, STUN, syslog, speedtest, discovery
  10001→10002) and `unifi.${SECRET_DOMAIN}` (UI on 443). `UOS_SYSTEM_IP` = the same LB IP.
- `kubernetes/apps/default/unifi/` — legacy release kept **in standby**: 0 replicas, ClusterIP, no
  ingress, `unifi-config` PVC untouched (`retain: true`). It is the rollback path.
- `cluster-apps-unifi-os` `dependsOn: cluster-apps-unifi`, so the legacy Service lets go of the LB
  IP before the new one asks for it.

Network version after the move: **10.6.109** (bundled in UniFi OS Server 6.0.24). Network 11 comes
with a later UniFi OS Server release, i.e. a later image bump (Renovate).

## Cutover (owner steps, in order)

Before merging:

1. In the legacy controller (`https://unifi.<domain>`), Settings → System → Backups → **Download**
   a backup (`.unf`). "Settings only" is enough; include history if you want it carried over.
   Keep it off the cluster.
2. Confirm VolSync has a recent snapshot of `unifi-config`
   (`kubectl -n default get replicationsource unifi` → `lastSyncTime`), or trigger one.
3. Note which devices are adopted and online, and any **Settings → System → Advanced → Inform
   Host override**.

Merge, then:

4. Flux scales the legacy controller to 0 and starts `unifi-os`. First boot takes several
   minutes. If the `unifi-os` Service sits at `<pending>` for its IP, Cilium hands it over once the
   legacy Service has switched to ClusterIP.
5. Open `https://unifi.<domain>/` and run UniFi OS setup (owner account). Then open **Network**
   and choose **Restore from backup** with the `.unf` from step 1. Restoring a 10.0 backup onto
   10.6 (newer) is the supported direction.
6. Check every device comes back online. They inform to the same IP:8080 and the restore carries
   their adoption keys, so no re-adoption should be needed. Any that stay offline:
   `ssh` to it and run `set-inform http://<LB_UNIFI_CIDR_V4>:8080/inform`.
   Adopting brand-new devices later: L2 discovery doesn't cross the LB well, so use `set-inform`,
   DHCP option 43, or a `unifi` DNS record — same as today.
7. **unpoller:** UniFi OS manages users itself. If unpoller logs auth errors, create a local,
   read-only UniFi OS user with the `SECRET_UNPOLLER_USER`/`SECRET_UNPOLLER_PASS` credentials.
   Its URL (`https://unifi.<domain>`) is unchanged; unpoller detects UniFi OS on its own.
8. Re-apply any Inform Host override from step 3 if the restore didn't carry it.

What changes / is lost:

- Network **statistics history is not lost now** (still Network 10.6). It is cleared later, when
  Network 11 migrates its database to PostgreSQL.
- The UI is UniFi OS (login at `/`, not `/manage`). Captive-portal HTTPS moves 8843 → 8444
  (portals are disabled here).
- Zone-Based Firewall migration in Network 11 applies to UniFi gateways only; the gateway here is
  OPNsense.

## Rollback

Revert the PR. The legacy release scales back to 1 with its untouched `unifi-config` PVC and
gets the LB IP and ingress back; devices still hold the same inform URL and keys, so they return
to it. Changes made in UniFi OS after the cutover are not carried back. The `unifi-os-data` PVC is
kept (`retain`) — delete it by hand if the attempt is abandoned.

## Follow-up (after it has run cleanly for a while)

A separate PR removes the legacy `unifi` release and its folder; then delete the `unifi-config`
PVC (and its VolSync repo) by hand. Not before — it is the rollback copy.
