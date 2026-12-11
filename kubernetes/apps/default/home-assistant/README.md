# Home Assistant

Most of what is reproducible about Home Assistant lives in the YAML packages under
[`app/`](./app), mounted into `/config/packages`. This file covers the parts that are
configured in HA's own UI and therefore written down here rather than reconciled.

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
