# media

Media libraries and servers. (Immich and Jellyfin still live in
[`default`](../default/README.md) for now — see the
[namespace reorg plan](../../../docs/plans/2026-06-20-namespace-reorganization.md).)

| App | Description | Manifest |
| --- | --- | --- |
| [calibre](https://calibre-ebook.com/) | E-book library management and conversion. Data backed up via VolSync. | [ks.yaml](./calibre/ks.yaml) |
| [seerr](https://docs.seerr.dev/) | Movie and show requests (formerly Jellyseerr). The household signs in with Jellyfin; approved requests go to Radarr and Sonarr. Data in the shared Postgres; settings backed up via VolSync. | [ks.yaml](./seerr/ks.yaml) |

See the [Seerr owner steps](../../../docs/plans/2026-12-24-seerr.md).
