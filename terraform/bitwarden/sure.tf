resource "random_password" "sure_pgpass" {
  length  = 32
  special = false
}

resource "bitwarden_item_login" "sure_pgcreds" {
  organization_id = var.terraform_organization
  collection_ids  = [var.collection_id]
  name            = "sure pgcreds"
  username        = "sure"
  password        = random_password.sure_pgpass.result
}

resource "random_password" "sure_secret_key_base" {
  length  = 128
  special = false
}

resource "bitwarden_item_login" "sure" {
  organization_id = var.terraform_organization
  collection_ids  = [var.collection_id]
  name            = "sure credentials"

  field {
    name   = "secret_key_base"
    hidden = random_password.sure_secret_key_base.result
  }
}

resource "bitwarden_item_login" "sure_litellm" {
  organization_id = var.terraform_organization
  collection_ids  = [var.collection_id]
  name            = "sure litellm"
  notes           = "Replace sentinel with a virtual key restricted to local-qwen (no fallback)."

  field {
    name   = "litellm_api_key"
    hidden = "replace-me"
  }

  lifecycle {
    ignore_changes = [field]
  }
}
