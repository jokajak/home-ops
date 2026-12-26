# Hardlink finished torrents into the media library

Sonarr and Radarr copied every finished download into the library, so anything still
seeding used its space twice. They now hardlink it: one file on the NAS, with one name
under `torrents` for qBittorrent and one under `media` for Jellyfin.

## What a hardlink needs here

- **One mount.** The library and the downloads were two NFS volumes in each pod, and Linux
  refuses a link across mounts, even between two subPaths of one export. Both apps now
  mount the whole data export once, at `/data`: the library is `/data/media`, the
  downloads are `/data/torrents`. When a link fails the apps copy without saying so, so
  this must not be split again.
- **Write access to the source file.** Talos sets `fs.protected_hardlinks=1`. A process
  that doesn't own a file can link it only if it can read and write it. qBittorrent's files
  were 2000:2000 with mode 644, and Sonarr and Radarr are 1000. So qBittorrent now runs
  with `umask 0002` (its image ignored the old `UMASK` variable), and Sonarr and Radarr
  join group 2000.

qBittorrent does not join the media group. It is the pod that talks to strangers, and it
has no reason to write to the library.

qBittorrent keeps `/downloads`, so no torrent moves or needs a recheck. Sonarr and Radarr
translate that path with a Remote Path Mapping. Jellyfin keeps `/media`.

Trade-offs: Sonarr and Radarr can now see everything on the data export (Unix permissions
still apply) and can change files in `torrents`, so a Manual Import in Move mode would
take a file away from a seeding torrent. Linked files in the library keep qBittorrent's
owner and group.

## Owner steps, in order

1. **Merge and let Flux sync.** Between here and step 4, Sonarr and Radarr report a
   missing root folder and import nothing. They delete nothing, and imports catch up.
2. **NAS permissions**, as root on the NAS. After the merge, so files written in between
   are covered. This replaces the Synology ACLs under `torrents` with Unix modes, as was
   done for the media folders. Accounts other than UID 2000 and group 2000 can then
   only read there. Replace `<data>` with the `SECRET_NFS_DATA_PATH` export.

   ```sh
   T=<data>/torrents
   chown -R 2000:2000 "$T"
   find "$T" -type d -exec chmod 2775 {} +
   find "$T" -type f -exec chmod 664 {} +
   ls -ld <data> "$T"
   ```

3. **Test a link** from the Sonarr pod. The two lines must show the same inode number and
   a link count of at least 2. "Cross-device link" means the mount is wrong, "Operation
   not permitted" means step 2 didn't take.

   ```sh
   kubectl -n downloads exec deploy/sonarr -c app -- sh -c '
   f=$(find /data/torrents -type f -size +50000k | head -n 1)
   t=/data/media/tv/.linktest
   ln "$f" "$t" && ls -li "$f" "$t"
   rm -f "$t"'
   ```

4. **Sonarr**, then the same in **Radarr** with `movies` for `tv`:
   - Settings > Media Management: add root folder `/data/media/tv`. Under Importing (Show
     Advanced), "Use Hardlinks instead of Copy" stays on.
   - If series exist: select them all, Edit, change the root folder to `/data/media/tv`,
     and answer "No, I'll Move the Files Myself". Then remove the `/media/tv` root folder.
   - Settings > Download Clients > Remote Path Mappings: host `qbittorrent` (exactly as in
     the download client), remote path `/downloads/`, local path `/data/torrents/`.
5. **Seerr:** Settings > Services, edit both servers, press Test and pick the new root
   folder.
6. **Older torrents:** add each title first with Monitor set to None and the search box
   unticked, so nothing is downloaded again. Then Wanted > Manual Import, folder
   `/data/torrents`, and choose **Hardlink/Copy Files**, never Move.
7. **Check:** this lists library files that share their data with another name.

   ```sh
   kubectl -n downloads exec deploy/sonarr -c app -- find /data/media/tv /data/media/movies -type f -links +1
   ```

To undo, revert the PR and set the old root folders again. Existing links keep working.
