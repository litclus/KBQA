# Server utilities

The files are grouped by responsibility. Imports should point at the layer, not at a flat `utils/` directory.

| Directory | Responsibility | Examples |
| --- | --- | --- |
| `core/` | Runtime primitives shared by every route | `db`, `redis`, `http`, `validate`, `spa`, `metrics`, `bootstrap` |
| `config/` | Environment and provider configuration | `env`, `providers`, `secret-box` |
| `security/` | Identity, sessions and human verification | `auth`, `captcha` |
| `knowledge/` | Knowledge-base domain and RAG pipeline | `kb`, `rag`, `crawl`, `eval`, `reconcile` |
| `ops/` | Observability and operational workflows | `alerts`, `alert-diff`, `audit`, `webhook` |

Rules:

- `core/` must not import from `knowledge/` or `ops/`.
- `knowledge/` may import `core/`, `config/` and `security/`.
- Route handlers import from these layers; they should not contain reusable domain logic.
- Tests live next to the module they cover.
