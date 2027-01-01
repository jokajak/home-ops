# productivity

Personal productivity and self-hosted utilities.

Every app here has its PVCs backed up to MinIO via
[VolSync](../volsync-system/README.md).

**Where household documentation goes.** Facts about a physical thing — model, serial,
warranty, manual, location, breaker — go in **Homebox**, one item each. Procedures — how
to fix it, how the network is laid out by role, the handover for whoever takes over the
house — go in **Outline**, linked from the item. Real addresses and credentials go in
Bitwarden, never in either app. See
[the plan doc](../../../docs/plans/2026-11-08-bookstack-to-outline-and-homebox.md).

| App | Description | Manifest |
| --- | --- | --- |
| [anki](https://docs.ankiweb.net/sync-server.html) | Anki's own sync server: the desktop and phone apps sync flashcards here instead of AnkiWeb. Image built in `jokajak/containers`; no web page. Collections (SQLite) and media on `nfs-csi`. | [ks.yaml](./anki/ks.yaml) |
| [forgejo](https://forgejo.org/) | Self-hosted git forge: repositories, issues, PRs, package registry. Own CNPG Postgres, shared dragonfly for cache/session/queue, repository tree on a static `Retain` NFS PV, git-over-SSH on its own LoadBalancer address. | [ks.yaml](./forgejo/ks.yaml) |
| [homebox](https://homebox.software/) | House inventory: appliances and Z-Wave devices with warranty, manual, location and breaker fields, plus QR/asset-ID labels for the physical things. Own role on the shared CNPG Postgres, OIDC-only login, attachments on `nfs-csi`. | [ks.yaml](./homebox/ks.yaml) |
| [mealie](https://mealie.io/) | Recipe manager and meal planner (data on a static `Retain` NFS PV). | [ks.yaml](./mealie/ks.yaml) |
| [mygarage](https://github.com/homelabforge/mygarage) | Vehicle maintenance log: service visits, fuel and DEF fill-ups, reminders, tires and vehicle documents. Own role on the shared CNPG Postgres, uploads on `nfs-csi`. | [ks.yaml](./mygarage/ks.yaml) |
| [outline](https://www.getoutline.com/) | Knowledge base: procedures, runbooks, the household handover. Own role on the shared CNPG Postgres, shared dragonfly for queues, attachments on `nfs-csi`, OIDC-only login, MCP endpoint at `/mcp` for local agents. | [ks.yaml](./outline/ks.yaml) |
| [paperless](https://docs.paperless-ngx.com/) | Document archive: OCRs incoming scans and indexes them. Own CNPG Postgres, shared dragonfly broker, Gotenberg + Tika sidecars for Office/e-mail parsing, documents on a static `Retain` NFS PV. | [ks.yaml](./paperless/ks.yaml) |
| [spoolman](https://github.com/Donkie/Spoolman) | 3D-printer filament inventory and a label designer whose QR codes open the spool's page. Own role on the shared CNPG Postgres, no volume of its own. Internal-only; it has no login. | [ks.yaml](./spoolman/ks.yaml) |
| [spoolmansync](https://github.com/gibz104/SpoolmanSync) | Takes the filament each Bambu print used off the right spool in Spoolman, by watching the printers through Home Assistant. Settings and usage log (SQLite) on `nfs-csi`. Internal-only; it has no login. | [ks.yaml](./spoolmansync/ks.yaml) |
| [sure](https://github.com/we-promise/sure) | Personal finance, bank sync and local-only LiteLLM integration. Shared Postgres and Dragonfly; NFS uploads. | [ks.yaml](./sure/ks.yaml) |
| [sure-sync](https://github.com/jokajak/sure-sync) | Local transaction ingestion; development `latest` images, internal dashboard (currently unauthenticated), shared NFS state and consume directory. | [ks.yaml](./sure-sync/ks.yaml) |
| [vikunja](https://vikunja.io/) | Task manager: projects, tasks, due dates, labels, and a CalDAV endpoint under `/dav` that the household phones subscribe to. Own role on the shared CNPG Postgres, attachments on `nfs-csi`. | [ks.yaml](./vikunja/ks.yaml) |
| [wallos](https://github.com/ellite/Wallos) | Subscription and recurring-payment tracker. | [ks.yaml](./wallos/ks.yaml) |

### Sure Sync development deployment

Create a Bitwarden item named `sure-sync credentials` with a custom field
`api_key` containing a Sure read/write API key. The dashboard is internal-only
at `https://sure-sync.<domain>`; it has no application authentication yet.
The worker and dashboard share a single pod and NFS claim. The current fork
uses SQLite; migrate to Postgres when supported. This claim is not yet covered
by VolSync. Do not import real financial data until ingestion and deduplication
have been validated. Both images use floating `latest` tags with Always pull;
restart the deployment after new builds (Flux alone does not restart unchanged
pod templates). Verify that both fork images are published and accessible.
