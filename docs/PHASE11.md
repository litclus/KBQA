# Phase 11：生产加固

## 目标

- 可备份、可恢复数据库与 artifacts。
- 迁移支持成对 down 文件和一键回滚。
- 提供密钥轮换脚本。
- 容器设置资源上限，Nginx 增加安全头与压缩。
- 提供完整部署、升级、恢复和排障手册。

## 备份与恢复

```bash
pnpm backup
pnpm backup -- --db-only
pnpm restore -- backups/kbqa-xxxx.dump --yes
pnpm restore -- backups/kbqa-xxxx.dump --yes --artifacts=backups/artifacts-xxxx.tar.gz
```

- 数据库使用 `pg_dump -Fc`
- artifacts 使用 `kbqa_artifacts` 卷打包
- 每次生成 manifest
- 恢复使用 `pg_restore --clean --if-exists --no-owner`

## 迁移回滚

迁移文件现在与 `*.down.sql` 成对出现：

- `002_eval_async.down.sql`
- `003_schedules.down.sql`
- `004_eval_settings.down.sql`
- `005_metric_samples.down.sql`

```bash
pnpm migrate:rollback --steps 1 --dry-run
pnpm migrate:rollback --steps 1
pnpm migrate:rollback --all
```

`001_init.sql` 没有 down 文件，避免误删整库。bootstrap 只执行 `*.sql`，明确排除 `*.down.sql`。

## 密钥轮换

```bash
pnpm rotate:keys --file=.env
pnpm rotate:keys --file=.env --rotate-state --yes
```

- 轮换 `JWT_SECRET`、`SESSION_SECRET`、`MCP_TOKEN`
- `--rotate-state` 同时轮换 `STATE_ENC_KEY` 并清理 `crawl_states`
- 自动生成 `.env.bak.<timestamp>`
- 打印需要重建的容器命令

## 资源限制与 Nginx

Compose 增加了 `mem_limit`、`cpus`、`pids_limit`：

| 服务 | 内存 | CPU | pids |
|---|---|---|---|
| app | 2 GB | 2 | 512 |
| worker | 2 GB | 2 | 1024 |
| parser | 1.5 GB | 1.5 | 256 |
| models | 6 GB | 4 | 512 |
| postgres | 1 GB | 2 | 512 |
| redis | 256 MB | 0.5 | 128 |
| nginx | 128 MB | 0.5 | 128 |

Nginx 增加：

- `server_tokens off`
- `X-Content-Type-Options`
- `X-Frame-Options`
- `Referrer-Policy`
- `Permissions-Policy`
- gzip
- 超时与 keepalive 设置

## 运维手册

完整流程见 [OPERATIONS.md](OPERATIONS.md)：首次部署、升级、回滚、备份恢复、密钥轮换、资源调整、日志指标、安全清单和常见问题。

## 验证

- `pnpm -r typecheck` 通过
- `pnpm test`：25 tests passed
- `pnpm backup -- --db-only` 生成有效 dump，`pg_restore --list` 可读
- `pnpm migrate:rollback --steps 1` 回滚 005 后重新 `pnpm migrate` 成功
- `pnpm rotate:keys --file=logs/test.env` 正确替换密钥并保留其他变量
- `docker compose config` 通过
- `docker inspect` 确认 app/worker/nginx 内存、CPU、pids 限制生效
- `nginx -t` 通过，响应包含安全头
