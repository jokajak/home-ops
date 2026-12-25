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
- **Library in the shared Postgres.** Each app has its own role (`sonarr`, `radarr`)
  owning a main and a log database (`sonarr_main`/`sonarr_log`,
  `radarr_main`/`radarr_log`) on `database/postgres`, created by the postgres-init
  init container from the Bitwarden `<app> pgcreds` item, the same way paperless and
  mygarage do it. CNPG backs it up to MinIO.
- **Config on `nfs-csi`** (`<app>-config-nfs`), backed up hourly by the VolSync
  component. With the library in Postgres it holds only `config.xml` and the poster
  cache, so there is no SQLite to keep off NFS and the pods are not pinned to a node.
- **Identity 1000:100**, the one MeTube already writes into the media share with.
- **Login.** Both apps always require a Forms login (see "Plain logins" below). The
  method is left for the first-run screen, which is where the user gets created;
  setting `AUTH__METHOD=Forms` by env (as the first version did) skips that screen and
  leaves a login page with no user.
- **Sonarr pinned to v4.** v5 is still a pre-release upstream. Renovate will raise a
  major-version PR for it; majors are never automerged, so that stays your call.

## Owner steps after merge

These live in each app's own UI and database. They happen once, so they are written
down here rather than automated.

1. **Create the database credentials.** Run `tofu apply` in `terraform/bitwarden`.
   It creates the Bitwarden login items `sonarr pgcreds` and `radarr pgcreds`.
   Until they exist the ExternalSecrets fail and the pods wait; nothing breaks.
2. **Check write access.** On the NAS, make sure UID 1000 / GID 100 can write to the
   library folders and to the rips folder (Manual Import deletes the source after a
   move). Files the Mac rip script creates are owned by whatever user its share
   connection uses.
3. **Create the login.** Open `sonarr.${SECRET_DOMAIN}` and `radarr.${SECRET_DOMAIN}`.
   On each first-run screen choose Forms and enter the username and password from the
   Bitwarden item `sonarr credentials` or `radarr credentials` (`tofu apply` in
   `terraform/bitwarden` creates them).
4. **Root folders.** In each app, Settings > Media Management > Root Folders, add the
   library folders under `/media` that Jellyfin's Movies and Shows libraries point at.
   Set the naming format there too.
5. **Download client (optional).** Settings > Download Clients > qBittorrent:
   host `qbittorrent`, port `8080`, and qBittorrent Web UI credentials (or allow the
   cluster pod subnet to bypass auth in qBittorrent's Web UI settings). Use a
   category per app (`radarr`, `sonarr`) so imports stay separate.
6. **Importing rips.** Wanted > Manual Import, browse to the rips folder under
   `/media`, pick "Move", and confirm the matches.
7. **Indexers (optional).** Only needed for searching; add them directly or via
   Prowlarr later.

## Radarr sign-in through Authentik (2026-12-24, removed 2026-12-25)

Removed on 2026-12-25: the household reaches Radarr and Sonarr through Seerr, so the
owner is the only UI user and a Forms login is enough. See "Plain logins" below. The
original notes are kept for the record.

Radarr has native OIDC from 7.0.3 (stable since Nov 2026). The Authentik provider and
application are in `terraform/authentik/application_radarr.tf`; Radarr's side is env
in its HelmRelease plus the `radarr-oidc` ExternalSecret.

- **One user.** Radarr admits exactly one OIDC user, matched against the token's
  subject. The provider sets the subject to the user's email, and the address comes
  from the Bitwarden secure note `servarr oidc user` (field `user_email`), which
  terraform creates with a `replace-me` sentinel and then leaves alone.
- **Fallback.** If any OIDC value is missing Radarr falls back to Forms. To get back in
  without Authentik, remove `RADARR__AUTH__METHOD` and the OIDC env, then enter the
  username and password from the Bitwarden item `radarr credentials` on the screen
  that asks for a login. That item does nothing while Authentik sign-in is on.
- **Sonarr is not included.** Its native OIDC exists only in v5, which is still a
  pre-release upstream. Until v5 is stable, Sonarr stays on v4 with
  `SONARR__AUTH__REQUIRED=DisabledForLocalAddresses`. Behind ingress-nginx every
  request looks local, so there is no login prompt at all, and the `internal`
  ingress class (LAN only) is the boundary. Revisit when v5 goes stable.

Owner steps:

1. `tofu apply` in `terraform/bitwarden`, then edit the `servarr oidc user` note and
   replace `replace-me` with the email on your Authentik user.
2. `tofu apply` in `terraform/authentik` (creates `authentik-client-radarr` in
   Bitwarden and the Radarr provider and application).
3. Merge. Radarr restarts with the new secret and its login page sends you to
   Authentik.

## Plain logins (2026-12-25)

Radarr's Authentik sign-in is gone and Sonarr no longer skips the login on the LAN.
Both now behave like Prowlarr: login always required, method chosen on the first-run
screen, user and password from terraform-generated Bitwarden items (`sonarr
credentials`, `radarr credentials`). To skip the prompt on the LAN again, set
`<APP>__AUTH__REQUIRED` back to `DisabledForLocalAddresses`.

Removed: `terraform/authentik/application_radarr.tf` (provider, application, policy
binding and the `authentik-client-radarr` Bitwarden item from its `oidc_creds` module),
the `servarr oidc user` note in `terraform/bitwarden`, the `radarr-oidc` ExternalSecret
and Radarr's OIDC env.

Owner steps, after merging:

1. `tofu apply` in `terraform/bitwarden`. It creates `sonarr credentials`,
   `radarr credentials` and `prowlarr credentials`, and destroys the `servarr oidc user`
   note.
2. `tofu apply` in `terraform/authentik`. It destroys the Radarr provider, application
   and policy binding, and the `authentik-client-radarr` item.
3. Create the logins (step 3 of the owner steps above).

## Switch to the shared Postgres (2026-12-24)

The first version kept each app's SQLite database on an `openebs-hostpath` claim
(`sonarr-config`, `radarr-config`). Nobody had got past the login screen yet, so there
was no library to migrate: the switch starts both apps on empty Postgres databases and
an empty `config.xml`.

Order: run step 1 above (`tofu apply`) before or right after merging; either way works,
the pods just wait for the secret. After merging:

1. Check both pods are running and the first-run "Authentication Required" screen
   appears, then create the login (step 3 above).
2. Delete the old claims. They carry `kustomize.toolkit.fluxcd.io/prune: disabled` on
   the live object, so Flux leaves them behind on purpose:
   `kubectl -n downloads delete pvc sonarr-config radarr-config`.
   This is the one irreversible step, and it is yours. Their VolSync snapshots of the
   old SQLite config stay in MinIO under the same restic repository.

The API keys each app generates live in its `config.xml` on the backed-up claim.
If something else needs them later (Homepage widgets, Prowlarr), that is the time
to move them into Bitwarden.
