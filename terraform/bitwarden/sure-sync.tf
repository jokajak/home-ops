resource "bitwarden_item_login" "sure_sync" {
  organization_id = var.terraform_organization
  collection_ids  = [var.collection_id]
  name            = "sure-sync credentials"
  notes           = "Replace sentinel with an API key generated in Sure for Sure Sync."

  field {
    name   = "api_key"
    hidden = "replace-me"
  }

  lifecycle {
    ignore_changes = [field]
  }
}
