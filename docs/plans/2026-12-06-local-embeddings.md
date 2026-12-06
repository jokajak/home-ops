# Local embeddings service

**Status:** proposed (2026-12-06). **Scope:** one new app, `kubernetes/apps/ai/embeddings`, plus
one Bitwarden item from `terraform/bitwarden/embeddings.tf`.

## Why

Two things want vectors and have nowhere local to get them:

- **Sure** (jokajak/home-ops#1561) sets `VECTOR_STORE_PROVIDER: pgvector` and an embedding
  endpoint, and its README says document search stays unused until a local embedding model
  exists. Finance documents are exactly what should not go to a hosted embedding API.
- **CPU inference trial** (jokajak/home-ops#1562): an embedding model is the cheapest useful
  local model this cluster can run, and a good first measurement of what the amd64 nodes can do
  without a GPU.

## Decision: standalone, not through hearthai's LiteLLM

The LiteLLM model catalogue is owned by the hearthai chart (`files/litellm-config.yaml`, no
values hook for extra models), so routing embeddings through it means a hearthai change and a
coupled release. The owner chose to keep this independent of hearthai. Callers use the service
directly:

- URL, in-cluster: `http://embeddings.ai.svc.cluster.local:8080/v1` (OpenAI-compatible
  `POST /embeddings`; native TEI `POST /embed` also works).
- URL, LAN: `https://embeddings.${SECRET_DOMAIN}/v1`, on the `internal` ingress class, for agents
  on the laptop. Same key. Never exposed on the external class.
- Auth: `Authorization: Bearer <api_key>` from Bitwarden item `embeddings credentials`.
- `model` in the request is ignored — the server has exactly one.

Trade-off: no per-consumer keys, budgets or spend logs. For one household and a CPU-bound local
model that costs nothing per call, a single shared key is enough. If per-consumer keys are ever
wanted, putting LiteLLM (or a catalogue entry in hearthai) in front is additive.

## Model choice: Qwen3-Embedding-0.6B

Constraints: English, CPU only (Intel 4th–6th gen, 4 cores, no usable GPU per #1562), a few GiB
of RAM, permissive licence.

| Model | Params | MTEB eng v2 (mean) | Context | Dims | Licence | Verdict |
| --- | --- | --- | --- | --- | --- | --- |
| **Qwen3-Embedding-0.6B** | 0.6B | ~70.5 | 32k | 1024 (MRL down to 32) | Apache-2.0 | **Chosen.** Best quality in the CPU-sized class. |
| EmbeddingGemma-300m | 0.3B | ~69.7 | 2k | 768 | Gemma terms | Close second, faster; 2k context and non-OSI licence. Fallback if 0.6B is too slow. |
| granite-embedding-english-r2 | 149M | retrieval-only figures, lower | 8k | 768 | Apache-2.0 | Fastest; noticeably lower quality. |
| nomic-embed-text v1.5 | 137M | ~62 (older MTEB) | 8k | 768 | Apache-2.0 | Superseded. |
| Qwen3-Embedding-4B/8B, QZhou | 4–8B | 74–76 | 32k | up to 4096 | mixed | Top of the board; far too slow on these CPUs. |

Leaderboard figures differ between sources and metric versions; they are for ranking, not
promises. Benchmark on real data before treating any as settled.

**Query instruction.** Qwen3-Embedding scores best when *queries* (not documents) are prefixed
with `Instruct: <task>\nQuery: <text>`. The OpenAI-shaped endpoint can't select a prompt name, so
a caller that wants the extra 1–5% retrieval quality adds the prefix itself. Documents are sent
as-is.

## Serving: text-embeddings-inference (CPU)

`ghcr.io/huggingface/text-embeddings-inference:cpu-1.10.1`. Purpose-built for embeddings,
supports Qwen3 on CPU since 1.7.2/1.8, OpenAI-compatible API, built-in bearer auth (`API_KEY`),
dynamic batching. llama.cpp `--embedding` (the backend #1562 suggests for chat) would also work,
but TEI needs no GGUF conversion and pins the upstream safetensors directly.

The model is pinned to a huggingface.co commit (`--revision`). Renovate tracks the image tag,
not the model revision. **Moving the model or its revision changes every vector**: anything that
stored embeddings must re-embed.

## Sizing and placement

- Requests `250m` / `6Gi`, limit `8Gi` memory, no CPU limit. The initial `3Gi` / `4Gi`
  trial OOMKilled TEI during Qwen3 warmup (exit 137, before opening port 8080). The
  higher sizing is a correction, not a measured peak; check RSS under a real batch.
- Weights cache on an `nfs-csi` claim, `embeddings-cache` (5Gi), following the namespace convention
  (Open WebUI keeps its embedding model on its own nfs claim) and #1562's note that model files are
  re-downloadable cache. NFS so the pod isn't pinned to the node that first bound it; restarts load
  from NFS instead of re-downloading. **Not backed up and not prune-protected**: losing it costs
  one 1.2 GB download.
- No node pinning. At the current memory requests, `6Gi` places the pod on
  `basement-dell-sff`, the amd64 node with the most headroom. If other workloads
  move, it can reschedule elsewhere; measure alongside the chat-model trial.

## Network

An `internal`-class ingress at `embeddings.${SECRET_DOMAIN}` serves the LAN (TLS, since the bearer
key is on every request). A `CiliumNetworkPolicy` admits only in-cluster sources
(`fromEntities: cluster`), which covers the ingress controller and kubelet probes; the API key is
the gate for every caller. Egress is open so
the pod can fetch weights from huggingface.co.

## Owner steps

1. `cd terraform/bitwarden && tofu apply` — creates `embeddings credentials` with a generated
   `api_key`. Do this **before** merging, or the ExternalSecret has nothing to read and the pod
   waits on a missing Secret.
2. Merge the memory correction. The initial deployment downloaded the model but
   OOMKilled during warmup; check the pod becomes Ready without further OOMKills.
3. Smoke test from any pod in the cluster:
   `curl -s -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json'
   -d '{"input":"hello","model":"x"}' http://embeddings.ai.svc.cluster.local:8080/v1/embeddings`
   — expect one 1024-length vector. Repeat from the laptop against
   `https://embeddings.${SECRET_DOMAIN}/v1/embeddings`.
4. Record peak RSS and time to embed a realistic batch while Jellyfin/qBittorrent/Minecraft are
   busy (the #1562 measurement), and adjust requests/limits from that.

## Consumer wiring (follow-ups, not in this change)

- **Sure (#1561):** point `EMBEDDING_URI_BASE` at `http://embeddings.ai.svc.cluster.local:8080/v1`
  instead of LiteLLM, set its embedding key from Bitwarden `embeddings credentials` / `api_key`,
  and drop the `local-finance-embed` LiteLLM model and the matching virtual-key step from its
  README. Check Sure's pgvector column dimension matches **1024**.
- **Open WebUI** currently embeds in-process with a sentence-transformers model. It could use
  this service (`RAG_EMBEDDING_ENGINE=openai`), but that is a hearthai chart change and is out of
  scope until the owner wants to touch hearthai again; switching would also mean re-indexing its
  knowledge bases.

## Rollback

Remove `./embeddings/ks.yaml` from `kubernetes/apps/ai/kustomization.yaml`. Flux prunes the
`embeddings-cache` claim with it, which is fine: it only holds re-downloadable weights. Callers fail until pointed elsewhere.
