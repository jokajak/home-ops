resource "random_password" "opencode_server" {
  length  = 48
  special = false
}

resource "bitwarden_item_login" "opencode" {
  organization_id = var.terraform_organization
  collection_ids  = [var.collection_id]
  name            = "opencode credentials"

  field {
    name   = "server_password"
    hidden = random_password.opencode_server.result
  }
}

resource "bitwarden_item_login" "opencode_litellm" {
  organization_id = var.terraform_organization
  collection_ids  = [var.collection_id]
  name            = "opencode litellm"
  notes           = "Replace sentinel with a dedicated LiteLLM virtual key; start with local-qwen only."

  field {
    name   = "litellm_api_key"
    hidden = "replace-me"
  }

  lifecycle {
    ignore_changes = [field]
  }
}
