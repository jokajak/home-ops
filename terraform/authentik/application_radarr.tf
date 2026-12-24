## -----------------------------------------------------------------------------
## Authentik Application - Radarr
## Native OIDC sign-in for Radarr (7.0.3 and later). Radarr's own settings come
## from env in kubernetes/apps/downloads/radarr (RADARR__AUTH__OIDC*).
## -----------------------------------------------------------------------------

## -------------------------------------------
## Radarr - Authentication (authn) resources
## -------------------------------------------
module "radarr_oidc_creds" {
  source          = "./oidc_creds"
  application     = "radarr"
  organization_id = var.organization_id
  collection_id   = var.collection_id
}

resource "authentik_provider_oauth2" "radarr_oauth" {
  name = "radarr-provider"

  client_id     = module.radarr_oidc_creds.client_id
  client_secret = module.radarr_oidc_creds.client_secret

  # Radarr validates the id_token with ASP.NET's OpenIdConnect handler against
  # the provider's JWKS, so it needs an asymmetric signature, not HS256. Same
  # requirement as MyGarage, Vikunja and Homebox; see the data source in main.tf.
  signing_key = data.authentik_certificate_key_pair.default_signing.id

  # Radarr allows exactly one OIDC user and compares RADARR__AUTH__OIDCUSERIDENTIFIER
  # with the subject. Making the subject the user's email keeps that a readable
  # value, and sidesteps the email_verified=false that Authentik 2025.10+ sends
  # from the default email mapping (integrations.goauthentik.io/media/radarr).
  sub_mode = "user_email"

  # Same explicit grant types as application_paperless.tf; Authentik's default
  # is an empty list, which rejects response_type=code.
  grant_types = ["authorization_code", "refresh_token"]

  authorization_flow = resource.authentik_flow.provider-authorization-implicit-consent.uuid
  invalidation_flow  = resource.authentik_flow.invalidation.uuid

  property_mappings = data.authentik_property_mapping_provider_scope.oauth2.ids

  access_token_validity = "hours=8"

  # ASP.NET's default callback path. Radarr is served at the root (no URL base).
  allowed_redirect_uris = [
    {
      matching_mode     = "strict",
      redirect_uri_type = "authorization",
      url               = "https://radarr.${var.domain}/signin-oidc"
    }
  ]
}

resource "authentik_application" "radarr_application" {
  name               = "Radarr"
  slug               = authentik_provider_oauth2.radarr_oauth.name
  protocol_provider  = authentik_provider_oauth2.radarr_oauth.id
  group              = authentik_group.home.name
  open_in_new_tab    = true
  meta_icon          = "https://raw.githubusercontent.com/walkxcode/dashboard-icons/main/png/radarr.png"
  meta_launch_url    = "https://radarr.${var.domain}"
  policy_engine_mode = "any"
}

## ------------------------------------------
## Radarr - Authorization (authz) resources
## ------------------------------------------
# Bound to all users like the other apps. Radarr itself admits only the one
# OIDC user named in "servarr oidc user" (terraform/bitwarden), so anyone else
# is turned away by Radarr after signing in to Authentik.
resource "authentik_policy_binding" "radarr_users" {
  target = authentik_application.radarr_application.uuid
  group  = authentik_group.users.id
  order  = 0
}
