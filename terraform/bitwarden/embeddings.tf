# Local embeddings service (kubernetes/apps/ai/embeddings): one bearer key that
# every in-cluster caller presents. Generated here so nobody has to mint it.
resource "random_password" "embeddings_api_key" {
  length  = 48
  special = false
}

resource "bitwarden_item_login" "embeddings" {
  organization_id = var.terraform_organization
  collection_ids  = [var.collection_id]
  name            = "embeddings credentials"
  notes           = "Bearer key for the in-cluster text-embeddings-inference service (embeddings.ai.svc:8080). Consumers read the api_key field through their own ExternalSecret."

  field {
    name   = "api_key"
    hidden = random_password.embeddings_api_key.result
  }

  field {
    name = "terraform"
    text = "true"
  }
}
