# Home Assistant

The app itself: HelmRelease, storage, database, secrets and ingress. This file covers the parts
that are configured in HA's own UI and therefore written down here rather than reconciled.

The YAML packages and dashboards are in the private
[`home-configs`](https://github.com/jokajak/home-configs) repository, under `home-assistant/`,
with the rules on what the UI owns and what Git owns, the entity naming and the wall panel setup.
Flux applies them from there as `cluster-apps-home-assistant-config` ([`ks.yaml`](./ks.yaml)), and
the [HelmRelease](./app/helm-release.yaml) mounts each ConfigMap at
`/config/packages/<name>.yaml`.

- **Changing a package or dashboard:** edit it in `home-configs`. Nothing changes here.
- **Adding one:** add the ConfigMap there first, then its mount here. Without the ConfigMap the
  pod can't start.

## Assist on the local lane (`local-qwen`)

Home Assistant's conversation agent uses HearthAI's LiteLLM, restricted to the `local-qwen`
model — the laptop-served lane with one backend and **no fallback** (see
[`../../ai/hearthai/README.md`](../../ai/hearthai/README.md#local-lane)). When the laptop is
asleep the agent fails; it must not be rerouted to a cloud model.

It uses the core [LiteLLM integration](https://www.home-assistant.io/integrations/litellm)
(HA 2026.8+), pointed at the in-cluster Service:

```text
http://hearthai-litellm.ai.svc.cluster.local:4000
```

### Why there is no ExternalSecret

The integration is UI-only: its URL and API key are fields of a config flow, stored in HA's
config entry under `/config/.storage`. There is no YAML option or environment variable it
reads, so a Kubernetes Secret would have nowhere to go. The config entry is on the
`home-assistant` claim, which VolSync backs up, so it survives restarts and restores.

The key is still recorded in Bitwarden item `home assistant litellm`
([`terraform/bitwarden/home-assistant.tf`](../../../../terraform/bitwarden/home-assistant.tf)),
so it can be identified and revoked in LiteLLM, or re-entered if HA is ever rebuilt from
scratch. Nothing in the cluster reads that item. Entering the key is a one-off owner step in
the sense of the repo's "steps that only ever happen once or twice" rule.

### Network path

No network policy is needed. Nothing in the `default` namespace selects Home Assistant for
egress, and HearthAI's chart puts policies only on meridian and the local gate, not on
LiteLLM. Sure, in `productivity`, is wired to it across namespaces the same way. If a policy is
ever added in front of `hearthai-litellm`, it must admit the `home-assistant` pods.

### Owner steps (one-off)

1. Run the usual `tofu apply` in `terraform/bitwarden` to create `home assistant litellm`
   with its `replace-me` sentinel.
2. In the LiteLLM admin UI at `llm.${SECRET_DOMAIN}`, mint a Home Assistant-only virtual key
   allowing **`local-qwen` only**. Confirm the route has no fallback, including default and
   wildcard routing. Do not use the master key or a general-purpose key.
3. Paste the key over the sentinel in `home assistant litellm`, field `litellm_api_key`.
   Edit the field; don't delete it.
4. In HA: Settings > Devices & services > Add integration > **LiteLLM**.
   - **URL**: `http://hearthai-litellm.ai.svc.cluster.local:4000` (the integration adds `/v1`).
   - **API key**: the key from step 2.
5. On the new LiteLLM entry, choose **Add conversation agent**:
   - **Model**: `local-qwen`.
   - **AI tools**: **Device control** (acts only on entities exposed to voice assistants;
     "Home Assistant" is admin-only and doesn't work on voice satellites).
6. Settings > Voice assistants: pick that agent as the pipeline's conversation agent and turn
   on **Prefer handling commands locally**, so simple commands ("turn off the kitchen light")
   are handled by HA's built-in intents and never wait on the laptop.

### Verify

- With the laptop **awake**, ask the agent something the built-in intents can't answer and
  check it replies, and that the request shows against the HA key in LiteLLM's logs.
- With the laptop **asleep**, check that a free-form request fails quickly with an error
  rather than being answered by another model, and that a simple device command still works
  through local handling.

## Long-term history in VictoriaMetrics

A chosen set of entities is sent to a Home Assistant-only VictoriaMetrics with a **5-year**
retention ([`victoriametrics/home-assistant`](../../observability/victoriametrics/home-assistant/)),
separate from the cluster's main VictoriaMetrics, which keeps 2 years. Open-source
VictoriaMetrics has one retention per instance, so a second instance is the way to keep
one source longer. In Grafana it is the **Home Assistant** datasource.

HA sends the data with its core [InfluxDB integration](https://www.home-assistant.io/integrations/influxdb/),
because VictoriaMetrics accepts the InfluxDB 1.x write protocol. That integration pushes
every state change instead of being sampled on a scrape interval, so short events are kept.

What is in Git and what isn't:

- **In `home-configs`, SOPS-encrypted**: `home-assistant/manifests/configmap-influxdb.sops.yaml`,
  mounted as a package. It holds the recording options, including the **allowlist** of
  what is sent (only listed domains, entities and globs go out), and the TV power/input
  template sensors. Change it there with `sops`.
- **In this repo, plain**: the VMSingle and its ingest relabel rules, and the Grafana datasource.
- **UI config entry**: the connection (URL and database). Current HA sets these up only
  through the integration's config flow, so they are stored in `/config/.storage` on the
  VolSync-backed `home-assistant` claim. No credentials are involved: the in-cluster
  VictoriaMetrics is unauthenticated, like the main one, so there is no ExternalSecret.

In VictoriaMetrics an entity looks like:

```promql
homeassistant_value{domain="sensor", entity_id="office_fan_temperature", unit_of_measurement="°C", device_class="temperature"}
```

Numeric attributes become `homeassistant_<attribute>` (for example
`homeassistant_current_temperature` on a thermostat). Non-numeric states and string
attributes are dropped at ingest, because VictoriaMetrics would store them as a flat 0.

TVs are tracked through template binary sensors named `<area> TV power`, because a
media player's state and input are strings. Each is 1 while the TV is on and carries the
input as a `source` label, which reads `off` while the TV is off:

```promql
homeassistant_value{entity_id="<area>_tv_power", source="HDMI 1"}
```

Heating and cooling are tracked the same way, because a thermostat's `hvac_action` is a
string. The `hvac` package in `home-configs` turns it
into `binary_sensor.<zone>_hvac_heating` and `binary_sensor.<zone>_hvac_cooling`, and the
allowlist sends them with the glob `binary_sensor.*_hvac_*`. `hvac_action` is also in the
integration's `tags_attributes`, so every thermostat sample carries it as a label, for ad-hoc
queries like `homeassistant_current_temperature{hvac_action="heating"}`. That splits one
thermostat into a series per action; the dashboard's thermostat queries keep only the series
written most recently (`tlast_over_time`) so a stale action's last value isn't picked up. Use
the on/off sensors, not the label, for time spent heating or cooling. The Grafana **HVAC** dashboard
(folder *Home Assistant*, source
[`grafana/app/dashboards/hvac.json`](../../observability/grafana/app/dashboards/hvac.json))
charts them next to each thermostat's `current_temperature` and setpoint and the outdoor
temperature from `weather.forecast_home`.

The InfluxDB integration writes only on change, so a sensor that sits at off for a week has
no sample in that week. The dashboard's queries use `last_over_time(...)` with a long
window (30 days for the on/off sensors) to carry the last value forward; use the same in
new panels.

### Owner steps (one-off)

1. After the change is reconciled, check that the `vmsingle-home-assistant` pod in
   `observability` is running and its PVC is bound. HA restarts at the same time with the
   new package. If it reports an InfluxDB setup error before step 3, that is the package
   loading without a connection entry yet; step 3 should clear it.
2. If an **InfluxDB** integration already exists in HA (Settings > Devices & services), delete
   it first. Only one InfluxDB entry is allowed.
3. Settings > Devices & services > Add integration > **InfluxDB**, choose the **1.x** API:
   - **URL**: `http://vmsingle-home-assistant.observability.svc.cluster.local:8428`
   - **Database**: `home_assistant` (VictoriaMetrics ignores it; the relabel rules drop it)
   - **Username / password**: leave empty
   - **Verify SSL**: off (plain HTTP inside the cluster)
4. After a few minutes, in Grafana Explore pick the **Home Assistant** datasource and run
   `count by (domain) (homeassistant_value)` to see what is arriving, and
   `homeassistant_value{entity_id=~".*_tv_power"}` for the TVs.

Data already sent to the main VictoriaMetrics, if any, stays there under its 2-year
retention. It is not copied over.
