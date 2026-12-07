# KBQA 运维手册

## 1. 前置条件

- Docker Desktop / Docker Engine + Compose v2
- 8 GB 内存起步，运行 `models` 建议 12 GB 以上
- 80 端口空闲；PostgreSQL 只绑定 `127.0.0.1:5432`
- 从 `.env.example` 复制 `.env` 并填入真实值

## 2. 首次部署

```bash
cp .env.example .env
# 编辑 .env：POSTGRES_PASSWORD、APP_DB_PASSWORD、JWT_SECRET、SESSION_SECRET、STATE_ENC_KEY、MCP_TOKEN
docker compose --env-file .env -f docker/compose.yml up -d --build
```

访问 `http://localhost`，第一个注册账号会成为管理员（`BOOTSTRAP_FIRST_ADMIN=true`）。

也可以在 `.env` 设置 `BOOTSTRAP_ADMIN_USERNAME` / `BOOTSTRAP_ADMIN_PASSWORD`，启动时自动创建管理员；密码请在生产环境及时更换。

检查：

```bash
curl http://localhost/api/health
docker compose --env-file .env -f docker/compose.yml ps
docker logs kbqa-app --tail 50
```

## 3. 日常升级

```bash
git pull
docker compose --env-file .env -f docker/compose.yml build app worker parser
docker compose --env-file .env -f docker/compose.yml up -d
```

- 应用启动时自动执行前向迁移，`schema_migrations` 记录名称和 hash。
- 已应用的迁移文件内容变化会直接失败，禁止修改历史迁移。
- 前端静态资源已经打进 `kbqa/app:local`。

## 4. 迁移回滚

```bash
# 预览
pnpm migrate:rollback --steps 1 --dry-run

# 回滚最近一次
pnpm migrate:rollback --steps 1

# 全部回滚（001 没有 down 文件，会停在那里）
pnpm migrate:rollback --all
```

每个迁移必须有同名 `.down.sql` 才能回滚。`001_init.sql` 没有 down，避免误删整个库。

## 5. 备份

```bash
pnpm backup
# 只备份数据库
pnpm backup -- --db-only
```

产物默认在 `backups/`：

- `kbqa-<timestamp>.dump`：`pg_dump -Fc`
- `artifacts-<timestamp>.tar.gz`：`kbqa_artifacts` 卷
- `manifest-<timestamp>.json`：大小与时间

可用环境变量覆盖：`PG_CONTAINER`、`PG_USER`、`PG_DB`、`ARTIFACTS_VOLUME`、`BACKUP_DIR`。

## 6. 恢复

```bash
docker compose --env-file .env -f docker/compose.yml stop app worker
pnpm restore -- backups/kbqa-xxxx.dump --yes
# 如包含 artifacts
pnpm restore -- backups/kbqa-xxxx.dump --yes --artifacts=backups/artifacts-xxxx.tar.gz
docker compose --env-file .env -f docker/compose.yml up -d
```

恢复会使用 `pg_restore --clean --if-exists` 覆盖现有对象。恢复完成后确认迁移状态：

```bash
pnpm migrate
```

## 7. 密钥轮换

```bash
# 轮换 JWT / SESSION / MCP_TOKEN，保留登录状态
pnpm rotate:keys --file=.env

# 同时轮换 STATE_ENC_KEY，并清理已保存的站点登录态
pnpm rotate:keys --file=.env --rotate-state --yes

docker compose --env-file .env -f docker/compose.yml up -d --force-recreate app worker
```

注意：

- 轮换 `JWT_SECRET` / `SESSION_SECRET` 会让所有用户重新登录。
- 轮换 `STATE_ENC_KEY` 后旧 `crawl_states` 无法解密，必须清理。
- 脚本会先生成 `.env.bak.<timestamp>` 备份。

## 8. 资源与限制

Compose 已设置内存、CPU 和 pids 限制：

| 服务 | 内存 | CPU |
|---|---|---|
| app | 2 GB | 2 |
| worker | 2 GB | 2 |
| parser | 1.5 GB | 1.5 |
| models | 6 GB | 4 |
| postgres | 1 GB | 2 |
| redis | 256 MB | 0.5 |
| nginx | 128 MB | 0.5 |

在 `docker/compose.yml` / `compose.infra.yml` 中调整。models 是内存大头，可用 `PRELOAD_RERANKER=0` 降低常驻占用。

## 9. 日志与指标

- 应用日志：`docker logs kbqa-app`，HTTP 请求为 JSON 行，带 `requestId`、`status`、`ms`。
- Prometheus：`GET /api/metrics`，建议设置 `METRICS_TOKEN` 并使用 Bearer。
- 趋势：管理端“指标趋势”，数据来自 `metric_samples`。
- 告警：`GET /api/admin/alerts`，可选 Webhook 通知。

示例采集配置：

```yaml
scrape_configs:
  - job_name: kbqa
    authorization:
      credentials: <METRICS_TOKEN>
    static_configs:
      - targets: ['host.docker.internal:80']
```

## 10. 安全检查清单

- `.env` 不被提交，权限限制为当前用户可读
- 生产设置 `COOKIE_SECURE=true` 并启用 HTTPS 终止
- `METRICS_TOKEN`、`MCP_TOKEN`、数据库密码使用随机值
- 定期运行 `pnpm backup` 并验证恢复流程
- 关注 `/api/admin/alerts` 与趋势图
- 爬虫默认禁止内网地址，只有本地 fixture 才显式 `allowPrivateNetwork=true`

## 11. 常见问题

**80 端口启动失败**：检查 `Steam++`、IIS、其他 Nginx 是否占用 80。

**app 健康检查失败**：`docker logs kbqa-app` 查看是否缺少 `JWT_SECRET`、`STATE_ENC_KEY`、`MCP_TOKEN` 或数据库密码。

**模型服务未就绪**：首次启动需要下载/加载模型，健康检查 `start_period` 为 120 秒。

**恢复后权限异常**：确认执行过 `pnpm migrate`，并检查 KB schema 与 `kbqa_app` 角色授权。

**迁移 hash 不匹配**：不要修改已应用迁移；新增迁移文件并在 down 文件中提供回滚。
