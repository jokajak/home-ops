# Home Assistant's LiteLLM virtual key, for the conversation agent on the
# local-qwen lane. Nothing in the cluster reads this item: the core LiteLLM
# integration is configured in HA's UI and keeps the key in its own config
# entry (on the VolSync-backed /config claim). The item is the record of which
# key HA holds, so it can be revoked in LiteLLM or re-entered after a rebuild.
# See kubernetes/apps/default/home-assistant/README.md.
resource "bitwarden_item_login" "home_assistant_litellm" {
  organization_id = var.terraform_organization
  collection_ids  = [var.collection_id]
  name            = "home assistant litellm"
  notes           = "Replace sentinel with a Home Assistant-only virtual key restricted to local-qwen (no fallback). Not a master key."

  field {
    name   = "litellm_api_key"
    hidden = "replace-me"
  }

  lifecycle {
    ignore_changes = [field]
  }
}
