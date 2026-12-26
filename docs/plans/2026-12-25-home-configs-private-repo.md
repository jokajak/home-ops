# Move the Home Assistant configuration to a private repository

> Status: **DONE** · 2026-12-25 · Owner: Josh · Author: Claude

## Decision

The Home Assistant packages and dashboards hold details that do not need to be public, and this
repository is public. They move to the private repository `jokajak/home-configs`, which Flux reads
as a second source. The app itself stays here.

| home-configs (private) | home-ops |
| --- | --- |
| The 11 `home-assistant-*` ConfigMaps, `rtl433` and `influxdb` still SOPS-encrypted | HelmRelease, storage, database, ExternalSecrets, ingress, Gatus |
| The docs about those packages, and the entity naming rules | `ks.yaml`, and the mounts that name each ConfigMap |

`home-configs` is meant for other apps later. Each app gets a folder there, with what Flux applies
in `<app>/manifests/`, and its own Flux Kustomization here. The `GitRepository`, the deploy key and
the Bitwarden item are therefore named for the repository, not for Home Assistant.

## How it is wired

- `kubernetes/apps/flux-system/home-configs` holds the `GitRepository` and the `ExternalSecret`
  for its deploy key.
- The key is read-only and does not expire, but it can read **everything** in the repository, for
  every app added later. The same goes for the token Forgejo uses for its copy.
- The key is RSA 4096, and GitHub's RSA host key is the one pinned. After the NSA advisory of
  December 2026, 256-bit curves such as Ed25519 are best avoided. GitHub does not accept
  post-quantum (ML-DSA) keys yet, so RSA is the stopgap: replace it once GitHub does. The key
  exchange is already a post-quantum hybrid on both sides.
- GitHub is where edits happen. Forgejo keeps a private pull mirror, for the same reason as the
  August decision on this repository: it runs inside the cluster that Flux builds.
- Home Assistant does not get a `dependsOn` on the new source, so trouble with the private
  repository cannot hold up app updates. If it is unreachable, the ConfigMaps stay as they are.
- A rebuild from scratch needs one more thing than before: the deploy key in Bitwarden.

**Trade-off:** a new package needs two changes, the ConfigMap there and its mount here.

## Cutover

Flux deletes what disappears from a Kustomization with `prune: true`. It skips objects marked
`kustomize.toolkit.fluxcd.io/prune: disabled`, but it reads the marker from the **live object**.
So this is two merges with a check in between. Pause Home Assistant config edits from step 1
until step 4 is confirmed.

### Step 1: source, key and marker. Nothing moves

Owner steps, before the merge:

1. Make the key pair, and add the public half to `home-configs` under Settings > Deploy keys,
   without write access:
   ```sh
   ssh-keygen -t rsa -b 4096 -N "" -C flux-home-configs -f ./home-configs-flux
   ```
2. Save the whole private half in the notes of a Bitwarden secure note named
   `home-configs deploy key`, in the same organization and collection as the others. Then delete
   both local files.
3. Merge the `home-configs` pull request that adds the `home-assistant` folder.

### Step 2: check the live cluster

```sh
kubectl -n flux-system get gitrepository home-configs
kubectl -n default get cm -l app.kubernetes.io/name=home-assistant \
  -o custom-columns='NAME:.metadata.name,PRUNE:.metadata.annotations.kustomize\.toolkit\.fluxcd\.io/prune'
```

Go on only when the source is Ready and all 11 ConfigMaps say `disabled`. **If step 3 lands
before that, Flux deletes the ConfigMaps**, and Home Assistant cannot start again until they
are back.

### Step 3: hand over

One merge that removes the 11 files and the marker patch here, and adds the Kustomization
`cluster-apps-home-assistant-config`, which applies `./home-assistant/manifests` from
`home-configs` into `default` with `prune: false`. The old Kustomization leaves the marked
ConfigMaps alone and the new one takes them over by name.

Compare both copies again before this merge, so an edit made here in the meantime isn't lost.

### Step 4: check again

```sh
kubectl -n default get cm -l kustomize.toolkit.fluxcd.io/name=cluster-apps-home-assistant-config
```

All 11 are listed and Home Assistant is up. Their data is the same, so no restart is expected.

### Step 5: clean up

Set `prune: true` on the new Kustomization, so a ConfigMap removed from `home-configs` is also
removed from the cluster. Older plans keep the old file paths, as a record of their time.

## Rollback

- **After step 1:** revert. Nothing has moved.
- **After step 3:** revert. This repository applies the same ConfigMaps again, and removing the
  new Kustomization deletes nothing while its `prune` is `false`. That is why it starts that way.
- **After step 5:** set `prune: false` first, wait until it is live, then revert.

## Not covered

- Old versions of these files stay in this repository's public history. Whether to rewrite it is
  a separate decision, and the move does not depend on it.
- Flux has only used HTTPS sources so far. Whether SSH to GitHub gets out of the network shows in
  step 2. If it doesn't, `ssh.github.com` on port 443 is the fallback; its host key entry differs.
