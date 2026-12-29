# Add an Anki sync server

Anki's own sync server, so the desktop and phone apps keep flashcards in sync at home
instead of through AnkiWeb. It starts empty: no old decks are migrated.

## Layout

- **Image** `ghcr.io/jokajak/anki-sync-server`, compiled from Anki's release tag in
  [`jokajak/containers`](https://github.com/jokajak/containers), since Anki's docs offer a
  Dockerfile but no ready image. It holds one static binary on Alpine and runs as 1000:1000.
- **Address** `anki.${SECRET_DOMAIN}` on the `internal` ingress only. There is no web page:
  `/` is a 404 and `/health` is what the probes and Gatus use.
- **Login** from the Bitwarden item `anki credentials`. Not behind Authentik, because the
  Anki apps can only send their own username and password.
- **Data** on `nfs-csi`, one folder per user with a SQLite collection and the media files,
  backed up hourly by VolSync.

## Decisions

- **SQLite WAL on NFS, on purpose.** The usual objection is that WAL needs shared memory,
  which NFS doesn't provide. Anki takes an exclusive lock before it turns WAL on, and SQLite
  then [works without shared memory](https://sqlite.org/wal.html#noshm). This relies on a
  single writer: keep one replica and `strategy: Recreate`. `openebs-hostpath` would pin the
  pod to one node. Every synced device also holds a full copy of the collection, so a lost
  or damaged server copy is replaced by a full upload from any of them.
- **The server may be newer than the apps, not older.** Anki warns that syncing can stop
  when an app is updated past the server. Renovate raises the version in `containers`, and
  then the tag here.

## Owner steps

1. **Image first.** Merge the `anki-sync-server` PR in `containers` and wait for its Release
   run on `main` to go green, so tag `26.11` exists on ghcr.io.
2. **Login, before merging here:** `tofu apply` in `terraform/bitwarden`. It creates
   `anki credentials`. Without it the pod waits for its secret.
3. **Merge this PR** and check that the server answers:

   ```sh
   kubectl -n productivity rollout status deploy/anki
   ```

4. **Desktop:** Tools > Preferences > Syncing. Self-hosted sync server
   `https://anki.${SECRET_DOMAIN}/`, close, then press Sync and log in with
   `anki credentials`.
5. **Phones:** same address and login. AnkiDroid: Settings > Sync > Custom sync server.
   AnkiMobile: the Syncing section of its settings.
6. **First sync:** the device that has the cards uploads, every other device downloads.
7. **Backup:** after the first hour, check that a snapshot landed:

   ```sh
   kubectl -n productivity get replicationsource anki
   ```
