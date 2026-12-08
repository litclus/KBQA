# Backend scripts

| Directory | Scripts |
| --- | --- |
| `db/` | `migrate`, `migrate:rollback` |
| `maintenance/` | `reconcile` |
| `eval/` | `eval-worker` |
| `ops/` | `scheduler`, `notifier`, `metrics-sampler` |

Run them through the workspace scripts, for example `pnpm --filter @kbqa/backend migrate`; do not depend on the file path from other packages.
