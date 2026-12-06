# OpenCode

Single-user coding server, using HearthAI's existing LiteLLM service.
Local Qwen is the default implementation model. No dispatcher, extra model
gateway or automatic issue polling. Claude and dot can continue coordinating
work via GitHub.

## Owner steps

1. Run the usual OpenTofu apply in terraform/bitwarden.
2. Mint a dedicated LiteLLM virtual key initially limited to local-qwen and
   replace the sentinel in Bitwarden item opencode litellm, field litellm_api_key.
   Do not use a master key. To add cloud models later, explicitly add their
   aliases to the key and opencode.json.
3. Merge the PR. The OpenCode image workflow builds the toolchain image on main.
   Ensure the GHCR package is public or configure an image pull secret through
   the usual secret mechanism. Flux may retry image pulls until the build finishes.
4. Open https://opencode.${SECRET_DOMAIN}/ using Basic auth username opencode
   and the generated password in opencode credentials / server_password.
5. Clone a test repository from the terminal into /workspace. GitHub write
   credentials are deliberately not provisioned; configure a narrowly scoped
   credential when needed. Do not share this server with untrusted users.

The 10Gi NFS claim holds the workspace and session data. This is a single
replica, not a multi-tenant sandbox. The pod is non-root, has no Kubernetes
service account token and no host mounts. It retains ordinary network access
for Git and dependencies. The agent can read its own environment and workspace;
do not mount other application data or broad credentials.

Verify the server responds, a local-qwen prompt succeeds with Ollama awake,
and a small repository can be cloned and tested. The bundled Python and Node
toolchains are a starting point, not a complete build environment.
