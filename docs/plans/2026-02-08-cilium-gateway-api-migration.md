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

> **Revised 2027-01-01 (later), nginx's addresses stay.** Phase 2 merged on 2027-01-01. The owner
> then set a new constraint: the ingress addresses must not change. So the per-app flips in
> Phase 3 are replaced by one swap per class, in which the Gateway takes over the address nginx
> has today. Routes for every host go in first, beside the Ingresses, while DNS stays on nginx.
> This supersedes the "Goal" mechanics and the batches below where they differ.

## Why now

ingress-nginx is retired upstream. Its bundled nginx (1.27.1) is affected by NGINX2Root
(CVE-2026-123007 and others, disclosed 2026-11-18), and no fixed controller release will ship.
**Interim mitigation until Phase 6:** set `use-http2: "false"` in `controller.config` of both nginx
HelmReleases. That closes the lead CVE's HTTP/2 path. It is a separate, small change and does not
wait on this plan.

## Goal: the same addresses, and downtime measured in seconds

Two constraints shape everything below: **the two ingress addresses never change**, and Home
Assistant and its satellites are unreachable for seconds at most.

Both come from one move. Each Gateway ends up with the address its nginx controller has today, so
DNS, the router's port forward and every client's cache stay right throughout. No DNS record
changes during the migration.

- **Pin first.** nginx's two Services got their addresses dynamically from the LB-IPAM pool, so a
  recreated Service could have come back with a new one. Both are pinned to today's values with
  `lbipam.cilium.io/ips: ${INTERNAL_PROXY_CIDR_V4}` / `${EXTERNAL_PROXY_CIDR_V4}` (home-ops PR
  1715). Those variables were checked against the live Services on 2027-01-01.
- **Routes beside Ingresses.** Every host gets an HTTPRoute on the matching Gateway, with the
  Ingress kept. DNS keeps answering with nginx: k8s-gateway lists `Ingress` before `HTTPRoute`,
  and external-dns drops its `gateway-httproute` source. Each route can be tested straight
  against the Gateway's temporary address with `curl --resolve`.
- **One swap per class.** One merge removes that class's nginx and its Ingresses, and gives the
  Gateway `spec.addresses` with nginx's variable. Cilium copies that into the Gateway Service's
  `io.cilium/lb-ipam-ips` annotation. LB-IPAM re-runs its allocation on every Service delete, so
  the Gateway Service picks the address up within seconds of nginx's Service going, whichever of
  the two Flux applies first. The gap is those seconds.

Verified in Cilium 1.20.6 source (`operator/pkg/model/ingestion/gateway.go`,
`operator/pkg/lbipam`): an invalid address leaves the Gateway Accepted False; a value LB-IPAM
can't parse (a `/32`, say) is logged and ignored, so it pins nothing; and removing
`spec.addresses` later leaves the annotation behind, because the Service is patched with merged
annotations.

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

## Phase 3: routes beside the Ingresses (one merge)

Every Ingress gets an HTTPRoute with the same hosts, paths and backends, on the Gateway matching
its class, `sectionName: https`. app-template apps use the chart's `route:` block; the rest get an
`httproute.yaml` next to their Ingress (minecraft-rcon-web, the flux webhook, mindroom, hearthai,
forgejo, grafana, authentik). Every rule sets `timeouts.request: 0s`: with no timeout set, Cilium
leaves Envoy's 15 second route default in place, which would cut streamed answers, uploads and
long polls that nginx allowed.

Left out on purpose:

- **unifi and unifi-os.** Their backends are HTTPS with a self-signed certificate. A route needs a
  BackendTLSPolicy or a plain-HTTP port; decide before the internal swap.

In the same merge, DNS is held on nginx: k8s-gateway `resources Ingress HTTPRoute Service`, and
external-dns `sources: ["crd", "ingress"]`.

**Verify (owner).** Nothing changes for users. Each app can be checked through the Gateway:

```sh
D=<your domain>
GW=$(kubectl -n networking get gateway internal -o jsonpath='{.status.addresses[0].value}')
curl -s --resolve home.$D:443:$GW https://home.$D/ -o /dev/null -w '%{http_code}\n'
kubectl get httproute -A   # every route should show its parent Accepted
```

### Differences to settle before the swaps

- **Homepage** finds services by the `gethomepage.dev/*` annotations on Ingresses. Routes don't
  carry them, so at the internal swap Homepage needs its Gateway API discovery turned on and the
  annotations moved, or the tiles disappear.
- **Idle streams.** Cilium's stream idle timeout is 300 seconds; nginx allowed 3600 for authentik,
  hearthai and mindroom. A websocket that sends nothing for five minutes is closed. Most clients
  ping well inside that.
- **mindroom CORS.** The route sets `Access-Control-Allow-Origin` on responses; preflight
  `OPTIONS` handling that nginx did is not reproduced. Check the Matrix client after the swap.
- **Jellyfin (external)** has a `whitelist-source-range` allowlist. The external Gateway has no
  equivalent without a CiliumNetworkPolicy; decide at the external swap.
- **Home Assistant trusted proxies.** HA answers 400 when `X-Forwarded-For` comes from an address
  outside `HASS_HTTP_TRUSTED_PROXY_*` (`${SERVICE_CIDR}`, `${NODE_CIDR}` today). Cilium's Envoy
  reached HA from the node addresses and the test returned 400; trusting the node range in HA's
  network settings fixed it (2027-01-01).
- **Body size.** Envoy imposes no body limit on streamed requests, so forgejo's and minio's
  `proxy-body-size: 0` needs nothing.

## Phase 3b: internal swap (one merge)

Prerequisites: PR 1715 merged, and the pinned Service kept its address
(`kubectl -n networking get svc nginx-internal-controller`).

One merge:

1. Delete `kubernetes/apps/networking/nginx/internal` and its Kustomization, and the `ingress:`
   blocks (or Ingress files) of every internal app.
2. Add to the `internal` Gateway:
   ```yaml
   addresses:
     - type: IPAddress
       value: ${INTERNAL_PROXY_CIDR_V4}
   ```
3. Keep `resources Ingress HTTPRoute Service` in k8s-gateway and `sources: ["crd", "ingress"]`
   in external-dns. Internal names have no Ingress left, so k8s-gateway answers them from their
   routes; external names still have an Ingress, which must win until the external swap (their
   routes sit on the external Gateway's temporary address). Restore `HTTPRoute` first and
   `gateway-httproute` at the external swap.
4. Homepage: `gateway: true` in its `kubernetes.yaml`, read access to `httproutes` and `gateways`,
   and the `gethomepage.dev/*` annotations moved from each internal Ingress to its route.
5. UniFi OS serves HTTPS only, with a self-signed certificate for `unifi.local` (a DNS SAN too).
   The swap leaves it without a route (chosen 2027-01-01, so the swap doesn't wait on the
   certificate); a follow-up adds the route. Its route has a `BackendTLSPolicy` with `hostname: unifi.local` and that certificate, as the CA,
   in a ConfigMap (`ca.crt`). Cilium 1.20 supports BackendTLSPolicy with ConfigMap CA refs and
   checks the SAN. The certificate expires 2029-03-28; a new one means a new `ca.crt`.

Prerequisite besides 1715: `https://home...` returns 200 through the Gateway. Home Assistant
sees the node addresses (not the pod range) as the Gateway's source, and keeps its trusted proxies
in its own storage since the 2026.12 YAML migration (Settings > System > Network), so the
`HASS_HTTP_TRUSTED_PROXY_*` variables are unused; done by hand 2027-01-01.

**Verify.** `kubectl -n networking get gateway internal` shows the old nginx address,
Programmed True; a few app hosts load by name.

**Rollback.** Revert the merge, then
`kubectl -n networking delete svc cilium-gateway-internal`. The revert doesn't remove the
annotation from the Gateway's Service, so it would keep holding the address; deleting the Service
lets Cilium recreate it without, and nginx's pinned Service takes the address back.

## Phase 3c: external swap (one merge)

The same as 3b with `external`, `nginx-external-controller` and `${EXTERNAL_PROXY_CIDR_V4}`.
The router's port forward points at that address already, so it doesn't change.

## Phase 4: remove nginx

After both swaps, once `kubectl get ingress -A` is empty:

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
| A swap before the nginx pin (PR 1715) is live | nginx's address could already have moved, and the Gateway would take a stale one. |
| `${*_PROXY_CIDR_V4}` not equal to the live address, or written as a `/32` | The Service moves to the other address, or the pin does nothing. |
| k8s-gateway with HTTPRoute first, or external-dns with `gateway-httproute`, before the swap | Names move to the Gateway's temporary address. |
| Reverting a swap without deleting the Gateway's Service | The Gateway keeps nginx's address and nginx stays pending. |
| Deleting the `cluster-apps-nginx-certificates` Kustomization instead of moving its path | The Certificate is pruned and recreated, with a needless re-issue risk. |

## Variables

`INTERNAL_PROXY_CIDR_V4` and `EXTERNAL_PROXY_CIDR_V4`, already in `cluster-settings`, are plain
addresses equal to the two nginx Services' addresses. No new variables, secrets or Bitwarden items.

## References

- [Cilium Gateway API support (1.20)](https://docs.cilium.io/en/stable/network/servicemesh/gateway-api/gateway-api/): required CRDs, `spec.addresses` with LB-IPAM, source-IP behaviour
- [Cilium: Ingress/Gateway and network policy](https://docs.cilium.io/en/stable/network/servicemesh/ingress-and-network-policy/): the `reserved:ingress` identity
- [Cilium 1.20 release notes](https://github.com/cilium/cilium/releases/tag/v1.20.0): Gateway API v1.6.1, BackendTLSPolicy
- [k8s_gateway fork](https://github.com/k8s-gateway/k8s_gateway) (primary home on Codeberg): `gateway.go` resource order (the configured `resources` order, first match wins), chart 4.x values
- [external-dns `plan/conflict.go`](https://github.com/kubernetes-sigs/external-dns/blob/master/plan/conflict.go): the PerResource resolver
- [external-dns Gateway API sources](https://kubernetes-sigs.github.io/external-dns/latest/docs/sources/gateway-api/)
- [Gateway API HTTPRoute timeouts](https://gateway-api.sigs.k8s.io/api-types/httproute/#timeouts-optional)
- [bjw-s app-template](https://bjw-s-labs.github.io/helm-charts/docs/app-template/)
