# system-upgrade

Automated, Git-driven Talos Linux and Kubernetes upgrades.

| App | Description | Manifest |
| --- | --- | --- |
| [tuppr](https://github.com/home-operations/tuppr) | Controller that reconciles `TalosUpgrade` and `KubernetesUpgrade` resources to roll node OS and Kubernetes versions. | [ks.yaml](./tuppr/ks.yaml) |

The desired versions live in the `TalosUpgrade`/`KubernetesUpgrade` resources under
[`tuppr/plans/`](./tuppr/plans/) and are bumped by Renovate. tuppr version-swaps each node's
running install image, so per-node Talos schematics are preserved automatically, and it
serializes Talos vs. Kubernetes upgrades itself.

Requires `machine.features.kubernetesTalosAPIAccess` enabled for this namespace in
[`talos/control-plane/04-api-access.yaml`](../../../talos/control-plane/04-api-access.yaml).

## Upgrade order and recovery

Serialization does not guarantee Talos goes first. Check the [Talos support matrix](https://docs.siderolabs.com/talos/latest/getting-started/support-matrix)
before merging a Kubernetes minor. Merge the Talos plan first and wait for
`kubectl get talosupgrade cluster` to report `Completed`. Verify every node's OS,
kubelet and scheduling status with `kubectl get nodes -o wide`. Only then merge the
Kubernetes minor. Keep `talos/topf.yaml` compatible with the running fleet throughout.

Before each Talos drain, tuppr waits for all CloudNativePG clusters to report Ready.
Check `kubectl get clusters.postgresql.cnpg.io -A` if the plan waits in `HealthChecking`.
With `policy.waitForVolumeDetach: true`, Tuppr manages draining, respects disruption
budgets, waits for CSI volume detachment (bounded), and uncordons if the drain fails.
It retries the batch a minute later. A failure after the upgrade Job starts can still
leave a node cordoned; confirm the Job has stopped and the node is healthy before
uncordoning it manually.

A spec change retries a failed plan within its maintenance policy. If the spec is
unchanged and the blocker is fixed, [reset only the failed plan](https://tuppr.home-operations.com/operations/#retry-a-failed-upgrade),
for example `kubectl annotate talosupgrade cluster tuppr.home-operations.com/reset="$(date -u +%s)"`.
