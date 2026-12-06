# Sure

Personal finance at `sure.${SECRET_DOMAIN}`, using the existing shared CNPG
database, Dragonfly index 7, and a shared NFS claim for web/worker uploads.
Postgres and VolSync follow the existing MinIO backup paths. No extra
encryption layer or proxy is introduced; retain the generated Rails secret.

## Owner steps

1. Run the usual OpenTofu apply in terraform/bitwarden before merging.
2. In LiteLLM mint a Sure-only virtual key allowing **local-qwen only**.
   Confirm this route has no cloud fallback (including default and wildcard
   routing); replace the sentinel in Bitwarden item `sure litellm`.
   Do not use a master key or a general-purpose key. If the local model is
   unavailable, AI should fail; banking sync should remain usable.
3. Create the first Sure account and close onboarding in Settings.
4. Connect SimpleFIN in Sure. No bank credential is committed here.
5. Verify the configured model and endpoint in Sure's AI settings. Do not
   configure Anthropic, Jev, commercial API keys, or cloud assistants.
   Document embeddings select pgvector instead of hosted OpenAI vector storage.
   Embeddings go directly to the shared TEI service from #1563 at
   `http://embeddings.ai.svc.cluster.local:8080/v1`, using Qwen3-Embedding-0.6B
   (1024 dimensions) and the existing Bitwarden `embeddings credentials` key.
   No embedding model or additional permission is needed in LiteLLM.
   Live verification confirmed pgvector 0.5.1 is available in shared CNPG.
   The web init-extensions container enables vector in the sure database
   after init-db and before Rails starts, using bootstrap credentials only.
   Verify the service is healthy and document indexing works before use. Changing embedding weights requires re-indexing.
   PDF vision is disabled pending a suitable local model.
6. Test with synthetic data, then stop local inference and confirm AI errors
   instead of falling back. Check LiteLLM routing and logs before real data.
   Test document indexing and search against TEI, including failure when TEI is unavailable.

## Validation

Run task k8s:flate, yamllint and tofu fmt/checks. Confirm the worker starts
after web database preparation, /up returns success, and the storage claim
is backed up. The web init container provisions the database using the same
postgres-init image as Paperless. Confirm init-extensions succeeds and
`SELECT extversion FROM pg_extension WHERE extname = 'vector';` in the sure
database returns the installed version. Keep the Rails secret unchanged on rebuild.
