# downloads

Media-download and library-management applications. qBittorrent uses a pod-local WireGuard VPN;
Radarr and Sonarr deliberately do not.

| App | Description | Manifest |
| --- | --- | --- |
| [metube](https://github.com/alexta69/metube) | Web UI for `yt-dlp` to download video/audio from the web. | [ks.yaml](./metube/ks.yaml) |
| [qbittorrent](https://www.qbittorrent.org/) | BitTorrent client, routed through its Gluetun sidecar. | [ks.yaml](./qbittorrent/ks.yaml) |
| [radarr](https://radarr.video/) | Movie library manager: renames and files rips and downloads into the Jellyfin library. Library in the shared Postgres; config backed up via VolSync. | [ks.yaml](./radarr/ks.yaml) |
| [sonarr](https://sonarr.tv/) | TV series library manager, same role as Radarr, same storage layout. | [ks.yaml](./sonarr/ks.yaml) |

See the [VPN cutover notes](../../../docs/plans/2026-12-18-qbittorrent-pod-local-vpn.md).

See the [Sonarr and Radarr owner steps](../../../docs/plans/2026-12-22-sonarr-radarr.md).
