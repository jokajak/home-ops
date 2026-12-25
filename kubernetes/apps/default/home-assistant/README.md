# Home Assistant

Most of what is reproducible about Home Assistant lives in the YAML packages under
[`app/`](./app), mounted into `/config/packages`. This file covers the parts that are
configured in HA's own UI and therefore written down here rather than reconciled.

## Who owns what: UI and Git

Home Assistant has two sources of truth, the UI and Git, and that is deliberate. Integrations
are set up in the app; the entities built on top of them are defined in code. What breaks
things is one object defined in both places, so the rule is: **every object has exactly one
owner.**

- **UI owns** integrations and their config entries, devices, areas, labels, entity renames
  (see [`docs/home-assistant-entity-naming.md`](../../../../docs/home-assistant-entity-naming.md)),
  and experiments that haven't settled. These live in `/config/.storage` on the VolSync-backed
  `home-assistant` claim. `configuration.yaml` is on that claim too and is not in Git.
- **Git owns** the model layer (below), YAML-only integration options such as the recorder and
  the InfluxDB allowlist, and anything else once it has settled.

### Layers

| Layer | What it holds | Owner | References |
|---|---|---|---|
| Integrations | Raw entities, whatever each device happens to report | UI | — |
| Model | Stable entities with names chosen here: template sensors, helpers, groups, and automations that only keep derived state up to date | Git | Raw entities |
| Behavior | Automations and scripts that change something outside HA (notify, switch a light, pause Pi-hole) | UI while experimental, Git once settled | Model entities |
| View | Dashboards | UI while experimental, Git once settled | Model entities |

Only the model layer touches raw entity ids, so swapping a smart plug means editing one
template, not every dashboard and automation that cares about it. To tell model from behavior,
ask "does it change anything outside HA?" The washer done-flag automation only sets an
`input_boolean`, so it is model. The Pi-hole pause script calls `pi_hole.disable`, so it is
behavior.

The model layer is one layer, not one file. Every file under `/config/packages` is its own
package, so it can be split by area or system as it grows.

### References only go one way

- Anything in the UI may use Git's model entities.
- In Git, only the model layer references raw, UI-owned entities. Nothing in Git depends on a
  UI-created helper, script or automation, because a rebuild from Git wouldn't have it.

### Promoting something from the UI to Git

A promotion is a move, not a copy: delete the UI copy as part of the same change.

If both exist, the UI copy keeps the plain entity id and the Git one gets a `_2` suffix, so
everything pointing at the plain id keeps reading the stale UI copy. A duplicated automation
runs twice. Delete the UI copy before the merge reaches HA. If a `_2` shows up anyway, delete
the UI copy and rename the `_2` entity back in Settings > Entities.

### Guardrails (ideas, none in place yet)

- A template sensor counting entities whose id ends in `_2`, so a collision is visible.
- A CI lint that fails when a Git dashboard or behavior automation references an entity the
  model layer doesn't define.
- `hass --script check_config` in CI. It would need a stub `configuration.yaml`, and it can't
  read the SOPS-encrypted packages without the age key.
- A periodic read-only snapshot of `.storage`, so UI-side changes show up as diffs.
- Owner labels (for example `git` and `ui`) on entities and automations, so the owner is
  visible from the UI.

### Where things live today

Packages are split by feature, one ConfigMap each, mounted at `/config/packages/<name>.yaml`:

| Package | ConfigMap | Contents | Layer |
|---|---|---|---|
| `recorder` | [`configmap.yaml`](./app/configmap.yaml) | Recorder options | Integration options |
| `rtl433` | [`configmap-rtl433.sops.yaml`](./app/configmap-rtl433.sops.yaml) | MQTT entities for the security sensors (the broker is a UI entry) | Integration |
| `pollen` | [`configmap-pollen.yaml`](./app/configmap-pollen.yaml) | Scrape sensors | Integration |
| `influxdb` | [`configmap-influxdb.sops.yaml`](./app/configmap-influxdb.sops.yaml) | InfluxDB allowlist, TV power template sensors | Integration options, model |
| `laundry` | [`configmap-laundry.yaml`](./app/configmap-laundry.yaml) | Washer helper, status sensor, done-flag automation | Model |
| `hvac` | [`configmap-hvac.yaml`](./app/configmap-hvac.yaml) | Heating and cooling on/off sensors per thermostat, for the Grafana HVAC dashboard | Model |
| `pihole` | [`configmap-pihole.yaml`](./app/configmap-pihole.yaml) | Pause timer and length helper; pause script and automations | Model, behavior |
| `home_dashboard` | [`configmap-home-dashboard.yaml`](./app/configmap-home-dashboard.yaml) | Home (draft) dashboard; two TV template sensors | View, model |
| `air_quality` | [`configmap-air-quality.yaml`](./app/configmap-air-quality.yaml) | Air Quality dashboard | View |
| `command_center` | [`configmap-command-center.yaml`](./app/configmap-command-center.yaml) | Command Center wall-panel dashboard; lights-on count sensor; floor picker | View, model |

In the UI: every integration's config entry, the main **Home** dashboard (including the
Pi-hole badges), and any automations, scripts and helpers created there.

Where that doesn't match the model yet:

- **Split by feature, not by layer.** Model entities sit inside feature packages (`laundry`,
  `pihole`, `influxdb`) and inside a dashboard package (`home_dashboard`). `laundry` is all
  model, so it only needs to move; `pihole` mixes model and behavior.
- **Git dashboards reference raw entities.** Home (draft) points straight at device entities
  (lights, climate, media players, covers, cameras), relying on the naming convention for
  stable ids. Air Quality reads the pollen scrape sensors directly.
- **No guardrails** from the list above exist yet.

## Command Center wall panel (Fire HD 10)

A Fire HD 10 in landscape runs [Fully Kiosk Browser](https://www.fully-kiosk.com) pointed at
the **Command Center** dashboard. It has three views, switched with HA's tabs: **Calendar**
(`/command-center/home`, the start page) shows the family calendars as a rolling three weeks
(this week from Sunday, and the next two), **House** (`/command-center/house`) has one card per
room and All lights off, and **Floor plan** (`/command-center/floor-plan`) shows the house in
isometric view, one floor at a time. All share the time, date and a badge row (weather, lights on,
washer, distiller).

The House view's room cards are [room-card-minimalist](https://github.com/unbekannt3/room-card-minimalist):
temperature and humidity where the room has a sensor, plus up to four indicators (lights and
outlets toggle, the rest open more-info). Tapping a room opens a
[Bubble Card](https://github.com/Clooos/Bubble-Card) pop-up with every device in it. Both are
HACS cards and must be installed. Each pop-up lists its devices by hand: add a tile when a device
joins a room.

The Floor plan view uses only built-in cards. Tap a floor on the left to show it, or a room to open
its House pop-up; a room is lit up while its main lights are on. This repo is public, so the plan is
SOPS-encrypted in [`app/configmap-house-plan.sops.yaml`](./app/configmap-house-plan.sops.yaml),
mounted beside the dashboard and pulled in with `!include`. It is generated by a script kept outside
this repo along with the house's measurements; replace the file rather than editing it. A new floor
also needs an option in `input_select.command_center_floor`.

The Calendar view is [week-planner-card](https://github.com/FamousWolf/week-planner-card), also
from HACS: the core calendar card's month view always shows the whole month, so by late month
most of the screen is past weeks.

Fully rather than the HA Companion app: Fire OS has no Google Play, the Appstore's HA build
is the minimal flavour and lags releases, and Fully's **Plus** licence (one-time, per device)
adds motion wake, the screensaver, and Remote Admin. Remote Admin is what the core
[Fully Kiosk integration](https://www.home-assistant.io/integrations/fully_kiosk/) talks to;
it exposes the screen, brightness, battery and charging state to HA.

### Owner steps (one-off)

1. **Calendars (Google Calendar).** The integration and its OAuth client are UI-owned; nothing
   in Git sets them up. Steps follow the
   [integration docs](https://www.home-assistant.io/integrations/google/):
   - In the Google Cloud console, create a project and enable the **Google Calendar API**.
   - Google Auth Platform > **Get started**: audience **External**. Under **Branding**, use
     `https://home-assistant.io` for the three app-domain links and `home-assistant.io` as the
     authorized domain. Under **Audience**, **Publish app**; left in Testing, the token
     expires every 7 days.
   - **Clients > Create client**: type **Web application**, authorized redirect URI
     `https://my.home-assistant.io/redirect/oauth` (literal, not a placeholder). Note the
     client ID and secret; Google shows the secret once.
   - In HA: Settings > Devices & services > Add integration > **Google Calendar**, paste the
     client ID and secret, sign in, and accept the "app not verified" warning (it is your own
     client). Then in the entry's **Configure**, choose **Read-only access**, and sign in to
     Google again when HA asks, so its access matches. The calendar card can't edit events
     (tapping one only opens its details), but HA's own Calendar page in the sidebar can
     create and delete them unless the integration is read-only.
   - Every calendar in that account's Google Calendar list becomes `calendar.<name>`,
     including ones others share with it. Rename each one to show on the panel to
     `calendar.panel_1`, `calendar.panel_2`, and so on (entity settings > Entity ID), so the
     calendars' names stay out of Git; the display names stay as they are. The Command
     Center's calendar card lists `panel_1` to `panel_7`; add or remove entries to match.

   **Several calendars.** The card takes a list, one entity per entry, each with a colour set
   in the dashboard YAML (a theme colour such as `var(--blue-color)`); it doesn't read
   Google's colours. The card shows no legend, and the panel deliberately doesn't add one.
   For a calendar the account doesn't have, the simplest-first options are:
   - **Share it with the account.** From the owner's Google Calendar settings, share it with
     "See all event details". It joins the account's list and gets an entity on the next
     reload. "See only free/busy" shows up too, but only as busy blocks.
   - **A second Google account.** Add the Google Calendar integration again and sign in as
     that account; each account is its own entry (keyed by its primary calendar), and the
     same OAuth client works for both while the app is published.
   - **Remote Calendar** (core, read-only) for anything with an iCal address, such as a
     Google calendar's *Secret address in iCal format* or a school or team feed. It refreshes
     only **every 24 hours** by default; for a wall panel, turn off polling in the entry's
     System options and refresh it from an automation with `homeassistant.update_entity`.
     The secret address is a credential: it stays in the UI config entry, never in Git.

2. **Kiosk user.** Settings > People > add a person with login, **not** an administrator, and
   "Can only log in from the local network" on. The tablet signs in as this user, which is why
   the dashboard is not `require_admin`.
3. **Tablet.** Enable Developer Options and *Apps from Unknown Sources* for Silk, download the
   Fully APK from fully-kiosk.com, and install it. Start URL
   `https://home.${SECRET_DOMAIN}/command-center/home`, Start on boot on. Fire OS won't let
   Fully replace the launcher, so rely on Start on boot rather than Kiosk Mode's home lock.
4. **Keep it awake and connected.** Fire Settings > Battery: turn off Automatic Low Power
   Mode, Automatic Smart Suspend and Scheduled Smart Suspend; these drop Wi-Fi and are the
   usual cause of a frozen panel. In Fully, turn on Web Auto Reload > Auto Reload on Network
   Reconnect.
5. **Plus licence and integration.** Buy Plus, enable Remote Administration with a password,
   then add the **Fully Kiosk Browser** integration in HA with the tablet's address and that
   password.
6. **Battery.** A Fire tablet left on the charger permanently can swell. Put the charger on a
   smart plug and have HA keep the battery roughly between 30 and 80 % using the integration's
   battery sensor (a UI automation until it settles; it is behaviour, not model).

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

- **In Git, SOPS-encrypted**: [`app/configmap-influxdb.sops.yaml`](./app/configmap-influxdb.sops.yaml),
  mounted as a package. It holds the recording options, including the **allowlist** of
  what is sent (only listed domains, entities and globs go out), and the TV power/input
  template sensors. Change it with `sops kubernetes/apps/default/home-assistant/app/configmap-influxdb.sops.yaml`.
- **In Git, plain**: the VMSingle and its ingest relabel rules, and the Grafana datasource.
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
string. The `hvac` package ([`app/configmap-hvac.yaml`](./app/configmap-hvac.yaml)) turns it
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
