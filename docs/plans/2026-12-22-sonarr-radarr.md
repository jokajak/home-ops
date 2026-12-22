# Add Sonarr and Radarr

Radarr (movies) and Sonarr (TV) run in `downloads`, next to qBittorrent. The main job
is filing Blu-ray rips: rips land in a folder on the media share, and each app's
Manual Import matches them against TMDb or TheTVDB, then renames and moves them into
the Jellyfin library. They can also take qBittorrent's completed downloads.

## Layout

- **Not on the VPN.** They only talk to metadata APIs, indexers and qBittorrent's Web
  UI. Peer traffic, where the household IP would show, stays inside qBittorrent's pod.
  qBittorrent's egress guard already lets its Web UI answer cluster callers.
- **Media share at `/media`**, the same NFS export and path Jellyfin mounts. A rip
  anywhere on that share moves into the library as a rename on one mount.
- **Downloads at `/downloads`**, the same export, subPath and path qBittorrent uses,
  so the paths qBittorrent reports work as-is with no remote path mapping. This is a
  different export from the library, so imports from it are copies, not hardlinks.
  That also keeps torrents seeding. Merging the two exports would be a separate
  change on the NAS side.
- **Config on `openebs-hostpath`**, backed up hourly by the VolSync component. Both
  apps use SQLite in WAL mode, which does not belong on NFS. The cost is that each pod
  is pinned to the node that first binds its claim; a lost node means a restore.
- **Identity 1000:100**, the one MeTube already writes into the media share with.
- **Login always required** (Forms). Behind the ingress every request comes from a
  cluster address, so "disabled for local addresses" would turn the login off.
- **Sonarr pinned to v4.** v5 is still a pre-release upstream. Renovate will raise a
  major-version PR for it; majors are never automerged, so that stays your call.

## Owner steps after merge

These live in each app's own UI and database. They happen once, so they are written
down here rather than automated.

1. **Check write access.** On the NAS, make sure UID 1000 / GID 100 can write to the
   library folders and to the rips folder (Manual Import deletes the source after a
   move). Files the Mac rip script creates are owned by whatever user its share
   connection uses.
2. **Create the login.** Open `radarr.${SECRET_DOMAIN}` and `sonarr.${SECRET_DOMAIN}`
   and set a username and password on the first-run screen.
3. **Root folders.** In each app, Settings > Media Management > Root Folders, add the
   library folders under `/media` that Jellyfin's Movies and Shows libraries point at.
   Set the naming format there too.
4. **Download client (optional).** Settings > Download Clients > qBittorrent:
   host `qbittorrent`, port `8080`, and qBittorrent Web UI credentials (or allow the
   cluster pod subnet to bypass auth in qBittorrent's Web UI settings). Use a
   category per app (`radarr`, `sonarr`) so imports stay separate.
5. **Importing rips.** Wanted > Manual Import, browse to the rips folder under
   `/media`, pick "Move", and confirm the matches.
6. **Indexers (optional).** Only needed for searching; add them directly or via
   Prowlarr later.

The API keys each app generates live in its `config.xml` on the backed-up claim.
If something else needs them later (Homepage widgets, Prowlarr), that is the time
to move them into Bitwarden.
