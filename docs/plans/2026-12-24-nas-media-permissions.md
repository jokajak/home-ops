# NAS media permissions: Unix groups owned by Git

The media tree on the NAS mixed two permission systems. `movies` and `metube` were
world-writable Unix mode, `tv` was Unix mode with the `media-readers` group, and
`books` and `music` carried Synology ACLs that gave write to the built-in `admin` user
only. The cluster apps that touch it each ran as a different identity, and nobody could
say from the repo who was allowed to write where. Two of them could not write where
they need to: Sonarr (1000:100) fell into "other" on `tv`, and Calibre (1026) had no
write entry in the `books` ACL.

## Why fsGroup didn't help

There are three ways this repo mounts the NAS, and they treat `fsGroup` differently:

| Mount | fsGroup applied? | Who sets ownership |
|---|---|---|
| `nfs-csi` / `nfs-csi-data` claims | Yes: csi-driver-nfs registers `fsGroupPolicy: File` | kubelet, at mount |
| Static PVs with `spec.nfs` | No (in-tree NFS) | the NAS folder, set once |
| Inline `type: nfs` volumes | No (in-tree NFS) | the NAS folder |

Every per-app config claim is on `nfs-csi`, which is why those work without thought.
Every media mount is in-tree, so the `fsGroup: 100` on Sonarr, Radarr and MeTube never
reached `/media`. This change does not touch the per-app folders; it only settles the
shared media tree.

## The model

- **One media group, carried by the pods.** The media folders are plain Unix mode,
  group `media-readers` (GID 65537, already a NAS group with `josh` in it), setgid
  directories at 2775 and files at 664. Writers join with `supplementalGroups: [65537]`,
  as qBittorrent already does with its NAS group. Who can write lives in this repo;
  the NAS holds only the group on the folders.
  - **Writers:** Sonarr, Radarr, MeTube, and `josh` over SMB.
  - **Group write survives new folders:** Sonarr and Radarr start under `umask 0002`
    (their image has no UMASK setting), MeTube sets `UMASK=002`, and setgid keeps the
    group.
- **Books has one writer.** `books` is owned by UID 1026, the NAS account Calibre
  already runs as, at 755/644. Calibre now mounts only `books`, at the same path as
  before, instead of the whole media export.
- **Jellyfin can't write.** It runs as 568:568 instead of root and mounts the media
  share `readOnly: true`, which the node enforces whatever the NAS allows. It reads
  through the folders' "other" bits. Its config PV is in-tree NFS, so its NAS folder is
  chowned to 568 once; the transcode claim is `nfs-csi`, so fsGroup covers it and the
  root `chown` init container is gone.
- **Root squash stays off** on the NFS rule. kubelet's fsGroup chown on every `nfs-csi`
  claim depends on root reaching the NAS as root. Revisiting that is a separate change.

### What this does not cover

- The downloads tree (`torrents` on the data export) keeps qBittorrent's 2000:2000 with
  `umask 022`; Sonarr and Radarr only read it.
- Sonarr, Radarr and MeTube still share 1000:100, so they can write each other's media
  folders and `music`. Splitting them is possible later with one more NAS group each.
- Calibre runs as the UID of an account in DSM's administrators group. Over NFS only file
  ownership counts, but a dedicated UID would be cleaner.

## Owner steps, in order

Run steps 1 to 3 on the NAS as root, then merge straight away. Between the two, Radarr and
MeTube can't write (their folders lose world-write before they gain the group), and after
the merge Jellyfin can't start until its config folder is chowned.

1. **Media folders** (replace `<media>` with the media export path; add the rips folder to
   the list if it is a separate folder under it):

   ```sh
   M=<media>
   ls -ld "$M"    # if this shows a '+', the parent still has an ACL; that's fine
   for d in movies tv music metube; do
     chgrp -R 65537 "$M/$d"
     find "$M/$d" -type d -exec chmod 2775 {} +
     find "$M/$d" -type f -exec chmod 664 {} +
   done
   ```

   `chmod` on a Synology ACL folder replaces the ACL with Unix mode, which is the point
   for `music`.

2. **Books:**

   ```sh
   chown -R 1026:100 "$M/books"
   find "$M/books" -type d -exec chmod 755 {} +
   find "$M/books" -type f -exec chmod 644 {} +
   ```

3. **Jellyfin config** (replace `<apps>` with the `SECRET_NFS_PATH` export):

   ```sh
   chown -R 568:568 <apps>/jellyfin
   ```

4. **Check:** `ls -l "$M"` shows no `+` on the media folders, `movies tv music metube`
   are group `media-readers` with `drwxrwsr-x`, and `books` is `Halt8311` with
   `drwxr-xr-x`.

5. **Jellyfin library settings.** With a read-only mount, Jellyfin can't save into media
   folders. Under Dashboard > Libraries, each library should have "Save artwork into
   media folders" off, no Nfo metadata saver ticked, and trickplay and chapter images not
   saved next to the media.

6. Optional: rename `media-readers` to `media-rw` in DSM. The GID stays 65537, so nothing
   here changes.
