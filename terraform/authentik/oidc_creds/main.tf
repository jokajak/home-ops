resource "random_password" "client_id" {
  length  = 16
  special = false
}

resource "random_password" "client_secret" {
  length           = 32
  special          = true
  override_special = "_=+-,~"
}

# A secure note, not a login: login items take part in browser autofill, and these
# random client pairs should never be offered on a sign-in page. Consumers read them
# through the `bitwarden-fields` ClusterSecretStore (properties client_id/client_secret).
resource "bitwarden_item_secure_note" "this_oidc_client" {
  organization_id = var.organization_id
  collection_ids  = [var.collection_id]

  name = "authentik-client-${var.application}"

  field {
    name = "client_id"
    text = random_password.client_id.result
  }

  field {
    name   = "client_secret"
    hidden = random_password.client_secret.result
  }

  field {
    name    = "terraform"
    boolean = true
  }

  field {
    name = "repository"
    text = "jokajak/home-lab/terraform/authentik"
  }
}
