# downloads

Media-download and library-management applications. qBittorrent uses a pod-local WireGuard VPN,
and Prowlarr reaches indexers through the HTTP proxy in that VPN container; Lidarr, Radarr and
Sonarr deliberately do not use the VPN, and get indexers only through Prowlarr.

| App | Description | Manifest |
| --- | --- | --- |
| [lidarr](https://lidarr.audio/) | Music library manager, same role as Radarr, same storage layout. Works by album. | [ks.yaml](./lidarr/ks.yaml) |
| [metube](https://github.com/alexta69/metube) | Web UI for `yt-dlp` to download video/audio from the web. | [ks.yaml](./metube/ks.yaml) |
| [prowlarr](https://prowlarr.com/) | Indexer manager that syncs indexers to Lidarr, Sonarr and Radarr. Internet only through qBittorrent's VPN proxy. | [ks.yaml](./prowlarr/ks.yaml) |
| [qbittorrent](https://www.qbittorrent.org/) | BitTorrent client, routed through its Gluetun sidecar. | [ks.yaml](./qbittorrent/ks.yaml) |
| [radarr](https://radarr.video/) | Movie library manager: renames and files rips and downloads into the Jellyfin library. Library in the shared Postgres; config backed up via VolSync. | [ks.yaml](./radarr/ks.yaml) |
| [sonarr](https://sonarr.tv/) | TV series library manager, same role as Radarr, same storage layout. | [ks.yaml](./sonarr/ks.yaml) |

See the [VPN cutover notes](../../../docs/plans/2026-12-18-qbittorrent-pod-local-vpn.md).

See the [Sonarr and Radarr owner steps](../../../docs/plans/2026-12-22-sonarr-radarr.md).

See the [Lidarr owner steps](../../../docs/plans/2026-12-27-lidarr.md).

See the [Prowlarr owner steps](../../../docs/plans/2026-12-25-prowlarr.md).

See how [finished torrents are hardlinked into the library](../../../docs/plans/2026-12-26-torrent-hardlinks.md).
