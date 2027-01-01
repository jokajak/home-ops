# Migration Plan: ingress-nginx → Cilium Gateway API

> **Revised 2026-11-19.** The February draft was stale: it predated the namespace reorganisation,
> listed half the current hostnames, installed CRDs with `kubectl apply`, and gave no account of how
> DNS moves. Most importantly it had no cutover mechanics, so "both run in parallel" did not say what
> stops working, or when. This revision replaces it. The Cilium-vs-Envoy-Gateway question in
> [`2026-08-04-upstream-template-realignment.md` §5](./2026-08-04-upstream-template-realignment.md)
> is settled here in favour of **Cilium**: it is already the CNI and already ships Envoy, so this
> adds no control plane.

> **Revised 2027-01-01, the shorter path.** Phase 1 (the CRDs) merged on 2026-12-24. The owner
> asked for simpler over complete, so this revision trims the plan: the Gateways take their
> addresses from LB-IPAM instead of pinned `cluster-secrets` variables, the certificate move waits
> for the nginx removal, and the six app batches become four larger ones. It also records a
> problem Phase 1 exposed in k8s-gateway, fixed in Phase 2 (see Current state).

## Why now

ingress-nginx is retired upstream. Its bundled nginx (1.27.1) is affected by NGINX2Root
(CVE-2026-123007 and others, disclosed 2026-11-18), and no fixed controller release will ship.
**Interim mitigation until Phase 6:** set `use-http2: "false"` in `controller.config` of both nginx
HelmReleases. That closes the lead CVE's HTTP/2 path. It is a separate, small change and does not
wait on this plan.

## Goal: downtime measured in seconds, not minutes

The constraint that shapes everything below is that **Home Assistant and its satellites (esphome,
zwave-js-ui, matter-hub) should be unreachable for no more than a few coordinated minutes, and
ideally only seconds.** The design gets there with one property:

> **A hostname is never served by nothing.** For each host, the Gateway starts serving it *before*
> DNS points at the Gateway, and nginx keeps serving it *until after* DNS has moved. The cutover
> is a DNS answer changing between two working backends, not a teardown and rebuild.

That works because of how this cluster's DNS already behaves, which was verified against source
for this revision:

- **k8s-gateway prefers an HTTPRoute over an Ingress.** It looks up resource types in the order
  its `resources` line lists them (HTTPRoute, Ingress, Service here) and returns the *first* type
  that matches.
  So once an HTTPRoute for `home.${SECRET_DOMAIN}` exists, k8s-gateway answers with the Gateway's
  address, even while the old Ingress still exists. Deleting the HTTPRoute flips the answer back.
  **Creating a route is the flip, and removing it is the rollback.**
- **external-dns (Pi-hole) does *not* prefer either.** Given two sources for one name, it picks
  one by owner label, or else by the lowest target string, and with `registry: noop` there are
  no owner labels. So in the same change as the route, the Ingress is hidden from external-dns
  with `external-dns.alpha.kubernetes.io/ingress-hostname-source: annotation-only` (its
  hostnames stop being published, and nginx still serves it). That makes the Pi-hole answer as
  deterministic as k8s-gateway's. The annotation key was read from external-dns's constants but not
  from its annotations package, so confirm the exact spelling against the deployed 1.24 chart's
  app version during Batch 1.

So each app migrates in **two merges**:

1. **Flip.** Add the `route`, and add the `annotation-only` annotation to the still-present
   `ingress`. DNS moves to the Gateway, nginx still serves anyone whose resolver cached the old
   answer, and nothing is down.
2. **Retire.** Delete the `ingress` block. The only clients affected are those still holding a
   long-lived connection to nginx, such as a Home Assistant frontend websocket. They drop and
   reconnect within seconds, now through the Gateway.

Retire merges can ride along with the next batch's flip merge. They are independent.

## Current state (2027-01-01)

| Piece | State |
| --- | --- |
| Ingress | `nginx-internal` (default class) and `nginx-external`, chart `ingress-nginx` 4.15.1 (controller v1.15.1, the project's final release, March 2026; no newer chart exists), in `networking`. Their LB IPs are **not pinned**; LB-IPAM picks them. |
| Wildcard cert | `Certificate` `${SECRET_DOMAIN/./-}-production` lives in **`kubernetes/apps/networking/nginx/certificates/`**, inside the nginx Kustomization tree (`cluster-apps-nginx-certificates`). nginx serves it as `--default-ssl-certificate`. Per-app `secretName: wildcard-cert-tls` references point at nothing and are ignored. |
| CNI | Cilium 1.20.6 (`kubernetes/apps/network-system/cilium`): kube-proxy replacement, native routing, L2 announcements, Maglev, DSR. The Gateway API v1.6.3 standard CRDs are installed (Phase 1). Gateway support is turned on in Phase 2. |
| Internal DNS | `k8s-gateway` answers `${SECRET_DOMAIN}` from Ingress status and from annotated LoadBalancer Services. `external-dns` 1.24.0 also writes Pi-hole local records from `sources: ["crd", "ingress"]`, `policy: upsert-only`, `registry: noop`. |
| **k8s-gateway vs the new CRDs** | The pinned ori-edge chart 2.4.0 (app v0.4.0, the last ori-edge release) sees the Gateway CRDs and starts informers for TLSRoute and GRPCRoute at `v1alpha2`. The v1.6.3 CRDs no longer serve those versions, so the informers never sync and v0.4.0 answers **SERVFAIL for every name in the zone**. The pod that was running on 2026-12-24 is unaffected until it restarts; any restart since then breaks it. Pi-hole's local records from external-dns may be hiding this. Phase 2 moves to the maintained fork (`k8s-gateway/k8s_gateway`, chart 4.0.1, app 1.9.2, built against Gateway API v1.6.3). |
| App chart | bjw-s `app-template` **3.7.3** everywhere. It supports a `route:` key that renders an HTTPRoute. |
| Backups | **CNPG WAL archiving and all volsync restic repositories use `https://s3.${SECRET_DOMAIN}`, the MinIO Ingress.** The ingress tier is therefore on the durability path, not just the UI path. |
| Bootstrap | `talos/cilium/kustomization.yaml` references a `values.yaml` that does not exist in the repo. This is a pre-existing rebuild gap, and Phase 1 has to close it anyway. |

### Ingress inventory and how each translates

nginx annotations do not carry over. The table records what each one did and its Gateway API
equivalent. `hajimari.io/*` annotations are dropped, since no Hajimari is deployed, and so is
`nginx.org/websocket-services` on matter-hub, which belongs to a different controller and was
always a no-op. Envoy proxies websockets and streams request and response bodies without a size
cap by default, so **`proxy-body-size: 0`, `proxy-buffering: off` and
`proxy-request-buffering: off` need no replacement.**

| Host(s) | App (ns) | Class | Rendered by | Needs on the Gateway | Batch |
| --- | --- | --- | --- | --- | --- |
| `echo-server` | echo-server (networking) | ext | app-template | — (canary) | 0 |
| `inventory`, `garage`, `subs`, `tasks`, `wiki`, `recipes` | homebox, mygarage, wallos, vikunja, outline, mealie (productivity) | int | app-template | — | 1 |
| `calibre` | calibre (media) | int | app-template | — | 1 |
| `metube`, `qbittorrent` | (downloads) | int | app-template | — | 1 |
| `minecraft-rcon` | minecraft-rcon-web (games) | int | raw Ingress | — | 1 |
| `prowlarr`, `sonarr`, `radarr`, `lidarr` | (downloads) | int | app-template | — | A |
| `requests` | seerr (media) | int | app-template | — | A |
| `sure`, `sure-sync` | sure, sure-sync (productivity) | int | app-template | sure: 900s read timeout, see timeouts below | A |
| `anki` | anki (productivity) | int | app-template | — | A |
| `spoolman`, `spoolmansync` | spoolman, spoolmansync (productivity) | int | app-template | — | A |
| `spoolman` `/wall` | spool-wall (productivity) | int | app-template | **shares spoolman's host**: a `PathPrefix: /wall` rule. Move it in the same merge as spoolman so the host is never split across both stacks. | A |
| `opencode` | opencode (ai) | int | app-template | — | A |
| `homepage` | homepage (observability) | int | app-template | — | A |
| `photos` | immich (default) | int | app-template | large uploads (default OK) | 2 |
| `paperless` | paperless (productivity) | int | app-template | large uploads (default OK) | 2 |
| `git` | forgejo (productivity) | int | forgejo chart 17.3.2 | large pushes (default OK) | 2 |
| `minio`, `s3` | minio (storage) | int | app-template | **backup path**, see Batch 2 | 2 |
| `home` | home-assistant (default) | int | app-template | websocket, proxy trust (see pre-flight) | 3 |
| `esphome`, `zwave` | esphome, zwave-js-ui (default) | int | app-template | websocket | 3 |
| `matterhub` | home-assistant-matter-hub (home-automation) | int | app-template | websocket, 3600s timeout | 3 |
| `grafana` | grafana (observability) | int | grafana chart 10.5.15 | — | 4 |
| `n8n` | n8n (ai) | int | app-template | long requests (3600s) | 4 |
| open-webui host, `llm` | hearthai (ai) | int | **hearthai git chart** | streaming (3600s) | 4 |
| `chat`, `mindroom`, `matrix` (3 paths), `mindroom-dashboard`, apex `/.well-known/matrix/client` | mindroom (ai) | int | raw Ingress ×4 | streaming (3600s), **CORS on the apex well-known** | 4 |
| `unifi` | unifi-os (default) | int | app-template | **HTTPS backend** (`backend-protocol: HTTPS`). The legacy `unifi` app's ingress is already off. | D |
| `status` | gatus (observability) | ext | app-template | — | 6 |
| `auth` | authentik (security) | ext | authentik chart 2026.8.5 | websocket (3600s) | 6 |
| `flux-webhook` (`/hook/`) | webhooks (flux-system) | ext | raw Ingress | — | 6 |
| `jellyfin` | jellyfin (default) | ext | app-template | **source-IP allowlist** (`whitelist-source-range`) | 6 |

The Batch column uses the numbers from the November plan for the original rows, and letters for
the shorter path in Phase 3. Map them as: 1, 2 (except minio) and 4 → **A**; minio → **B**;
3 → **C**; 5 → **D**; 6 → **E**.

How each special need translates:

- **Long timeouts (3600s).** nginx's `proxy-read-timeout` is an *idle* timeout between reads.
  Gateway API's `timeouts.request` is a *total* timeout, so copying 3600s across would cut a
  healthy websocket after an hour. Envoy's per-route default (15s) and how Cilium translates it
  are **not settled by Cilium's docs**, so Phase 2 measures it instead of guessing. If streams or
  websockets are cut, set `timeouts: {request: "0s"}` (disables it) on exactly the routes in the
  table marked 3600s or streaming.
- **CORS on the apex `/.well-known/matrix/client`.** Use a `ResponseHeaderModifier` filter that
  adds `Access-Control-Allow-Origin: *`. That is all the nginx annotations amounted to for an
  unauthenticated GET. It is standard channel and needs no experimental CRDs.
- **HTTPS backend (unifi).** This needs a `BackendTLSPolicy`, which Cilium 1.20 supports. Gateway
  API has **no "skip verification" option**, and unifi serves a self-signed cert. That is a real
  decision, made in Batch 5.
- **Allowlist (jellyfin).** Gateway API has no per-route source-IP filter. Cilium can filter
  *which clients reach Gateway Envoy* with a `CiliumClusterwideNetworkPolicy` on the
  `reserved:ingress` identity, but that identity is shared by **every** Gateway and route, so it
  cannot express "only jellyfin is restricted". That is also a decision, made in Batch 6.
- **Lost globals.** nginx added an HSTS header (`hsts-max-age`) and Brotli compression to every
  host. Neither is replicated by default. HSTS can be restored per route with a
  `ResponseHeaderModifier` if wanted. Brotli is not worth reproducing.

## Target state

- Gateway API CRDs (standard channel, v1.6.3, the version Cilium 1.20.6's docs list as supported)
  reconciled by Flux from a pinned `GitRepository`. Nothing goes in with `kubectl apply`.
- Cilium with `gatewayAPI.enabled: true`. It creates the `cilium` GatewayClass.
- Two Gateways in `networking`: `internal` and `external`. Each takes its LB address from LB-IPAM
  (no `spec.addresses`), has an HTTP listener that only redirects to HTTPS, and an HTTPS listener
  terminating the wildcard cert. Only `external` may get a pinned address later, in Batch E, if
  the WAN port-forward needs one.
- Every host is an HTTPRoute. app-template apps use `route:`, the forgejo, grafana and authentik
  charts use their own route support where the chart version has it, and everything else is a
  raw `httproute.yaml` in the app's directory.
- k8s-gateway (the maintained fork) and external-dns resolve HTTPRoutes.
- The wildcard Certificate lives beside the Gateways, not under `nginx/`.
- nginx, its HelmRepository, its Grafana dashboard and its ServiceMonitor are all gone.

## Owner pre-flight (answer before the batch that needs it)

These are facts about the live network and the HA config that the repo does not hold. Each one
changes a step below.

1. **How does WAN traffic reach `nginx-external`?** For example, a router port-forward to its LB
   IP. Since that IP is not pinned, check whether the forward targets an address LB-IPAM could
   reassign. The external cutover (Batch 6) is a change *on the router*, so it needs to be known.
2. **What does Pi-hole hold for `${SECRET_DOMAIN}`?** Export its local DNS records and note whether
   it conditionally forwards `${SECRET_DOMAIN}` to k8s-gateway (`${DNS_CIDR_V4}`). With
   `upsert-only`, stale records are never removed. A stale local record would override every flip
   for its name, so delete stale ones now.
3. **Home Assistant `http:` block** (`configuration.yaml` on the PVC, not in this repo). Record
   `use_x_forwarded_for` and `trusted_proxies`. HA returns **400 to every request** if a proxy it
   does not trust sends `X-Forwarded-For`. Gateway Envoy sends XFF, as nginx does, and its
   connections to backends originate from per-node addresses in the pod CIDR, much like nginx's
   pod IPs. So if pod-CIDR sources are trusted today it should just work. Batch 3's rehearsal
   confirms it before the flip.
4. **`JELLYFIN_ALLOWLIST`**: is it only private ranges (LAN/VPN) or does it include public CIDRs?
   That decides Batch 6's jellyfin option.
5. ~~Pick two addresses for the Gateways.~~ Dropped on 2027-01-01: LB-IPAM assigns them, as it
   already does for nginx. Nothing goes into `cluster-secrets`.

## Phase 1: CRDs (one merge) — merged 2026-12-24

- Add a Flux `GitRepository` (`kubernetes/flux/repositories/git/gateway-api.yaml`) pinned to the
  `kubernetes-sigs/gateway-api` tag `v1.6.3`, ignoring everything except `config/crd/standard`,
  and `kubernetes/apps/networking/gateway-api-crds/ks.yaml` with a `Kustomization`
  (`cluster-apps-gateway-api-crds`, `prune: false`, `wait: true`, substitution disabled) on that
  path. Renovate's flux manager tracks the tag. The standard directory also carries the optional
  `tcproutes`, `udproutes` and `listenersets` CRDs and the upstream safe-upgrades
  `ValidatingAdmissionPolicy`; Cilium enables the optional features only when their CRDs exist,
  and nothing uses them.
- Wire it into `kubernetes/apps/networking/kustomization.yaml`.
- Add `dependsOn: cluster-apps-gateway-api-crds` to the cilium Flux Kustomization, so a
  from-scratch rebuild never enables Gateway API without the CRDs.

**Verify:** the `gatewayclasses`, `gateways`, `httproutes`, `grpcroutes`, `referencegrants`,
`backendtlspolicies` and `tlsroutes` CRDs exist and are `Established`. Cilium lists TLSRoute and
BackendTLSPolicy as *required*. With any of them missing, the operator logs "Required
GatewayAPI resources are not found" and turns Gateway support off.

**Why it is its own merge:** the Cilium operator and k8s-gateway both check for CRDs **once, at
startup**. If Phase 2 landed in the same merge and their pods started first, Gateway support would
be silently off until something restarted them.

## Phase 2: Gateways and canary (one merge, then soak)

Everything here is one merge. Only the echo-server canary hosts use the Gateways. Every app stays
on nginx.

### 2.1 Cilium

In `kubernetes/apps/network-system/cilium/app/helmrelease.yaml`, set `gatewayAPI.enabled: true`
(`enableAlpn` stays false, so clients speak HTTP/1.1) and fix the envoy `limit:` typo to `limits:`
with requests of 100m CPU and 64Mi memory and a 256Mi memory limit. The `cni` and `operator`
blocks carry the same typo and are **left alone on purpose**: fixing them would start enforcing
memory limits of 150Mi and 75Mi on the agent and operator, which is a change of its own.

`rollOutCiliumPods` and `operator.rollOutPods` are true, so the merge restarts the operator, every
agent and the envoy DaemonSet. Each node loses pod networking for a few seconds while its agent
restarts. That is accepted here.

Trimmed: the Talos bootstrap `talos/cilium/values.yaml` is still missing (a pre-existing rebuild
gap). It is not needed to run, so it is left for the upstream-realignment work.

### 2.2 Gateways

`kubernetes/apps/networking/gateway/` (`cluster-apps-gateway`, depending on the CRDs, `cilium`
and `cluster-apps-nginx-certificates`) holds:

- Gateways `internal` and `external`, each with an `http` listener (port 80, routes from its own
  namespace only) and an `https` listener (port 443, routes from all namespaces, serving
  `${SECRET_DOMAIN/./-}-production-tls` from the same namespace, so no ReferenceGrant).
  **No `spec.addresses`**: LB-IPAM assigns each Gateway's Service an address and the existing L2
  announcement policy, which has no Service selector, announces it. DNS reads the address from
  Gateway status.
- One `https-redirect` HTTPRoute on both `http` listeners with no hostnames and a 301 to `https`.

Trimmed: the certificate directory stays under `nginx/certificates` until the nginx removal. The
Gateways read the same Secret either way.

### 2.3 DNS tools

- `external-dns`: `sources: ["crd", "ingress", "gateway-httproute"]`.
- `k8s-gateway`: moves to the maintained fork, `oci://codeberg.org/k8s-gateway/charts`, chart
  4.0.1 (app 1.9.2). The values carry the same Corefile as before (same apex, ttl 1, forward,
  container port 1053, Service port 53, same LB-IPAM pin) with `resources HTTPRoute Ingress Service`.
  **The order on that line is the "first match wins" order**, so HTTPRoute before Ingress keeps
  the flip mechanism above working. The chart switch restarts the pod after the CRDs exist, which
  the old plan's annotation bump was for. Selector labels match the old chart, so it upgrades in
  place.

### 2.4 Canary: echo-server

echo-server gets two app-template routes: `echo-gw-int.${SECRET_DOMAIN}` on `internal` and
`echo-gw-ext.${SECRET_DOMAIN}` on `external`. Its Kustomization now depends on the CRDs, because
app-template picks the HTTPRoute `apiVersion` from the CRDs present at install time. The real
`echo-server` host stays on nginx.

In app-template 3.7.3 a route's backend is named by the Service identifier under **`name:`**, not
`identifier:`.

### 2.5 Verify (owner, after the merge reconciles)

```sh
flux get ks -A | grep -E 'cilium|gateway|k8s-gateway|external-dns|echo-server'
kubectl -n kube-system rollout status ds/cilium ds/cilium-envoy deploy/cilium-operator
kubectl get gatewayclass cilium                         # ACCEPTED True
kubectl -n networking get gateway                       # PROGRAMMED True, ADDRESS filled
kubectl -n networking get httproute                     # https-redirect and two echo-server routes
kubectl -n networking logs deploy/k8s-gateway | head -30 # no SERVFAIL / sync errors
dig +short echo-gw-int.<domain> @<pihole>               # the internal Gateway's address
dig +short echo-gw-int.<domain> @<k8s-gateway address>  # same address
dig +short home.<domain> @<k8s-gateway address>         # still nginx-internal's address
curl -sv https://echo-gw-int.<domain>/ 2>&1 | grep -E 'subject|HTTP/'
curl -sI http://echo-gw-int.<domain>/                   # 301 to https
curl -s -H 'x-set-response-delay-ms: 30000' https://echo-gw-int.<domain>/ -o /dev/null -w '%{http_code}\n'
```

- The 30-second delayed request must return 200. If it is cut at 15 seconds, the long-lived
  routes in Batches A, C and E get `timeouts: {request: "0s"}`.
- echo-server's JSON reply shows the client's real address in `x-forwarded-for`.
- If connections to the Gateway hang without reaching Envoy, the TPROXY netfilter path is missing
  on Talos. Try `bpf.tproxy: true` in the Cilium values.

**Rollback** is reverting the merge. The k8s-gateway part should stay, since the old chart cannot
run against the installed CRDs.

## Phase 3: migrate apps in batches

Each batch is the two-merge pattern from the top of this doc.

**Flip merge**, per app:

```yaml
# app-template 3.7.3: keep the ingress for now, hide it from external-dns
ingress:
  app:
    className: internal
    annotations:
      external-dns.alpha.kubernetes.io/ingress-hostname-source: annotation-only
    # …unchanged hosts/tls…
route:
  app:
    parentRefs:
      - name: internal
        namespace: networking
        sectionName: https
    hostnames: ["home.${SECRET_DOMAIN:=internal}"]
    rules:
      - backendRefs:
          - name: app    # the Service identifier in app-template 3.7.3
            port: 8123
        # timeouts: { request: "0s" }   # only if Phase 2 showed cuts
```

**Verify after each flip:** `dig` from a LAN client returns the Gateway IP from both resolvers, the
app works in a fresh browser session, and `kubectl -n networking logs deploy/nginx-internal` shows
that host's traffic tailing off.

**Rollback:** revert the flip merge. The HTTPRoute disappears, k8s-gateway falls back to the
Ingress, and external-dns republishes it.

**Retire merge:** delete the `ingress:` block, the raw `ingress.yaml`, or `ingress.enabled: true`.
Do it only after the flip has been verified. **Running it first, or squashing both into one
merge, turns a zero-downtime flip into an outage of up to the DNS cache lifetime.** That is why
they are separate merges with a check in between, not separate commits in one merge.

### The shorter path (2027-01-01)

Four flip merges instead of six, each followed by its retire merge, which can ride along with the
next flip. The careful hosts keep their own merges: the backup path, Home Assistant, unifi and the
external hosts.

- **Batch A: every ordinary internal host in one flip.** Everything marked A in the inventory,
  which folds in the November batches 1, 2 (without minio) and 4. Long-lived routes (n8n,
  hearthai, mindroom, sure) get `timeouts: {request: "0s"}` if the Phase 2 check showed cuts.
  hearthai, mindroom and minecraft-rcon need raw `httproute.yaml` files, forgejo and grafana use
  their charts' route support if the pinned versions render it, and spoolman and spool-wall move
  together. **Also add the Home Assistant canary routes here** (Batch C step 1), so the HA check
  happens with no extra merge.
- **Batch B: minio alone**, with the durability checks below before its retire merge.
- **Batch C: Home Assistant and satellites**, as below, minus the separate rehearsal merge.
- **Batch D: unifi-os**, an owner decision, as below.
- **Batch E: external hosts and the WAN cutover**, as below. If the router forward must target a
  fixed address, pin the `external` Gateway here with `spec.addresses` and a new
  `GATEWAY_EXTERNAL_IP` in `cluster-secrets`. LB-IPAM only moves an address when the Service is
  recreated, so it is also fine to forward to whatever it assigned and accept that risk, as today
  with nginx-external.

The sections below keep the details for each group. Their numbers are the November batches.

### (A) Batch 1: low-stakes internal

homebox, mygarage, wallos, vikunja, outline, mealie, calibre, metube, qbittorrent, minecraft-rcon.
Use this batch to tune the pattern. Nothing here is time-sensitive.

### (A and B) Batch 2: large bodies and the backup path

immich, paperless, forgejo, minio (`minio`, `s3`).

`s3.${SECRET_DOMAIN}` carries **CNPG WAL archiving and every volsync job**. The flip is still
zero-downtime, and both clients retry, but verify durability explicitly rather than by absence of
complaints:

- Every CNPG `Cluster` reports `ContinuousArchiving: True` after the flip, and a manual
  `Backup` completes.
- The next scheduled volsync `ReplicationSource` run succeeds, or trigger one manually.
- Do the minio retire merge only after both checks pass.

For forgejo: chart 17.x may template its own HTTPRoute. If it does, use it. If not, set
`ingress.enabled: false` in the retire merge and add a raw `httproute.yaml` in the flip merge.

### (C) Batch 3: Home Assistant and satellites

home-assistant, esphome, zwave-js-ui, home-assistant-matter-hub.

1. **Rehearse (own merge, no user impact).** Add routes for all four under canary hostnames
   (`home-gw.${SECRET_DOMAIN}` etc.). In a browser on the canary host, confirm:
   - HA loads, logs in, and its log has **no** "untrusted proxy" or "reverse proxy" errors (the
     pre-flight item 3 check, done for real);
   - the HA dashboard stays live for more than 10 minutes, so the websocket survives;
   - the esphome and zwave-js-ui UIs connect, as does the matter-hub UI.

   Fix anything found here, for example widening `trusted_proxies` to the pod CIDR in HA's config
   (an owner step). Then drop the canary hostnames.
   matter-hub's ingress also carries `external-dns.alpha.kubernetes.io/hostname:
   internal.${SECRET_DOMAIN}`, which publishes `internal.${SECRET_DOMAIN}` from that Ingress.
   Under `annotation-only` it would keep doing so, so remove it in the flip merge.
2. **Flip (one merge, all four together).** Swap the hostnames to the real ones and add the
   `annotation-only` annotation. Nobody is cut off: existing sessions stay on nginx, and new ones
   go to the Gateway.
3. **Retire (one merge, at a time you choose).** Delete the four ingresses. Open HA frontends and
   companion apps drop their websocket and reconnect through the Gateway, which is **the only
   user-visible moment: seconds, at a time the owner picks**. HA automations, Z-Wave and Matter
   traffic never cross the ingress and are not affected at all.

Mosquitto, matter-server and the Z-Wave/Matter device paths are not HTTP ingress, so this
migration does not touch them.

### (A) Batch 4: AI and observability

grafana, n8n, hearthai (open-webui and `llm`), mindroom (four ingresses).

- grafana: chart 10.x has a `route:` value. Use it if the pinned version renders it, and fall back
  to a raw HTTPRoute if not.
- hearthai: the chart is the owner's own git chart. Either add route support there, which is a
  hearthai change, or set its ingress values off in the retire merge and add raw HTTPRoutes here
  that point at the chart's Services. Take the Service names from `task k8s:flate`'s render.
- mindroom: there are four raw Ingresses. `mindroom-matrix` becomes one HTTPRoute with three
  `PathPrefix` matches. The apex `/.well-known/matrix/client` route carries the CORS
  `ResponseHeaderModifier`. The apex host is in the wildcard cert's `dnsNames`, so the HTTPS
  listener needs no extra hostname.
- Apply `timeouts.request: "0s"` here if Phase 2 found cuts.

### (D) Batch 5: unifi-os (HTTPS backend), owner decision

Options, in order of preference:

1. **Give unifi a cert the Gateway can verify.** Use a cert-manager `Issuer` of type CA, local to
   `default`, issuing a cert for `unifi.default.svc`. Install it as unifi's keystore cert (an
   owner step in the unifi UI or keystore, done once), then add a `BackendTLSPolicy` with that CA
   in `caCertificateRefs` and `hostname: unifi.default.svc`.
2. **Pin unifi's existing self-signed cert as the CA** in a ConfigMap for `BackendTLSPolicy`. This
   is less work, but it breaks silently whenever unifi regenerates its cert.
3. **Skip the Gateway.** Browse unifi on its own LoadBalancer address
   (`${LB_UNIFI_CIDR_V4}`, already exposed by unifi-os) and accept its self-signed cert. This is
   the simplest option and fits the "simpler" direction.

### (E) Batch 6: external hosts and the WAN cutover

gatus, authentik, flux-webhook, jellyfin, and echo-server's real host.

The LAN side flips per host as above. WAN clients follow the router, not DNS, so:

1. **Flip merge**: routes on `external` for all five hosts, plus the `annotation-only`
   annotation. Also add the Gateway target annotation
   `external-dns.alpha.kubernetes.io/target: external.${SECRET_DOMAIN}` on the `external` Gateway,
   and the hostname annotation `external.${SECRET_DOMAIN}` to its Service via
   `spec.infrastructure.annotations`. During the overlap k8s-gateway returns both stacks'
   addresses for that name, and both serve every external host, so the overlap is harmless.
2. **Owner, on the router**: repoint the WAN port-forward from nginx-external's address to
   the `external` Gateway's address. In-flight WAN connections drop once. A GitHub webhook missed in that
   moment just means Flux catches up on its interval.
3. **Retire merge**: delete the external ingresses and remove the `external.${SECRET_DOMAIN}`
   hostname annotation from nginx-external.

**jellyfin's allowlist**, owner decision from pre-flight item 4:

- If `JELLYFIN_ALLOWLIST` holds only private ranges, attach jellyfin to **`internal`** instead.
  Only LAN and VPN clients could ever use it, so this is the same effect with less machinery.
- If it includes public ranges, enforce the list in Jellyfin itself: Dashboard → Networking →
  remote IP filter, with the Gateway's pod-CIDR source addresses as known proxies so that it
  reads the real client IP from XFF. That is an owner step in Jellyfin's UI. A
  `reserved:ingress` network policy would restrict *every* external host, not just jellyfin.

## Phase 4: remove nginx

Only when `kubectl get ingress -A` is empty:

1. Delete `kubernetes/apps/networking/nginx/{external,internal}` and their Kustomizations from
   `nginx/ks.yaml`. Move the certificates: **keep the Flux Kustomization name**
   `cluster-apps-nginx-certificates` and change only its `path` to
   `./kubernetes/apps/networking/gateway/certificates` (a `git mv`). Renaming it would prune and
   re-create the Certificate.
2. Remove `kubernetes/flux/repositories/helm/ingress-nginx.yaml` and its kustomization entry.
3. Drop `"ingress"` from external-dns `sources`.
4. Remove the nginx dashboard from the grafana HelmRelease.
5. Update `kubernetes/apps/networking/README.md` and the "Routing" lines in other plan docs.
6. **Owner:** delete the Pi-hole records that external-dns left pointing at the old nginx
   addresses and at the canary hostnames. `upsert-only` never removes them.

NGINX2Root exposure ends here.

## Phase 5 (optional): gatus-sidecar

This is unchanged from the original draft and independent of the cutover. Swap the k8s-sidecar
ConfigMap pattern for `ghcr.io/home-operations/gatus-sidecar` with HTTPRoute discovery, once
every host is a route.

## Order constraints at a glance

| If this happens out of order | Effect |
| --- | --- |
| Cilium `gatewayAPI.enabled` before the CRDs are Established | The operator turns Gateway support off and stays that way until restarted. |
| k8s-gateway not restarted after the CRDs exist | HTTPRoutes are never resolved. Canary hosts don't resolve, and flips do nothing. |
| The ori-edge k8s-gateway (v0.4.0) restarted after the CRDs exist | Every name in the zone gets SERVFAIL from k8s-gateway. Phase 2 replaces it. |
| `resources` on the k8s-gateway line with Ingress before HTTPRoute | Ingress wins, so adding a route no longer moves DNS. |
| Flip and retire in one merge | The host is down for clients with cached DNS until their cache expires. |
| Deleting the `cluster-apps-nginx-certificates` Kustomization instead of moving its path | The Certificate is pruned and recreated, with a needless re-issue risk. |
| Removing minio's ingress before CNPG archiving is confirmed on the Gateway | WAL archiving stalls and backups silently stop. |
| Retiring nginx-external before the router forward moves | WAN access is down until the forward moves. |

## Variables

None after the 2027-01-01 revision. `GATEWAY_EXTERNAL_IP` comes back only if Batch E pins the
`external` Gateway. No new secrets or Bitwarden items are needed.

## References

- [Cilium Gateway API support (1.20)](https://docs.cilium.io/en/stable/network/servicemesh/gateway-api/gateway-api/): required CRDs, `spec.addresses` with LB-IPAM, source-IP behaviour
- [Cilium: Ingress/Gateway and network policy](https://docs.cilium.io/en/stable/network/servicemesh/ingress-and-network-policy/): the `reserved:ingress` identity
- [Cilium 1.20 release notes](https://github.com/cilium/cilium/releases/tag/v1.20.0): Gateway API v1.6.1, BackendTLSPolicy
- [k8s_gateway fork](https://github.com/k8s-gateway/k8s_gateway) (primary home on Codeberg): `gateway.go` resource order (the configured `resources` order, first match wins), chart 4.x values
- [external-dns `plan/conflict.go`](https://github.com/kubernetes-sigs/external-dns/blob/master/plan/conflict.go): the PerResource resolver
- [external-dns Gateway API sources](https://kubernetes-sigs.github.io/external-dns/latest/docs/sources/gateway-api/)
- [Gateway API HTTPRoute timeouts](https://gateway-api.sigs.k8s.io/api-types/httproute/#timeouts-optional)
- [bjw-s app-template](https://bjw-s-labs.github.io/helm-charts/docs/app-template/)
