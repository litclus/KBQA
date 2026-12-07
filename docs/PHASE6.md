# Phase 6：评测异步化 + API 错误码/分页

## 目标

- 评测不再占用 HTTP 请求：创建评测只入队，返回 `202` 和初始状态。
- 统一错误响应：所有业务错误带稳定 `code`，前端按 `code` 处理。
- 列表接口统一分页：`limit` / `offset` + `pagination` 元数据。
- 缺失路径参数返回 `400 VALIDATION_FAILED`，不再落到 `500`。

## 异步评测

创建评测：

```http
POST /api/kbs/{id}/eval-runs
Content-Type: application/json

{ "k": 5 }
```

响应 `202`：

```json
{
  "run": {
    "id": "...",
    "status": "queued",
    "progress": 0,
    "total": 12,
    "hitAtK": 0,
    "detail": []
  }
}
```

队列为 Redis Stream `kbqa:eval:jobs`，消费组 `eval-workers`。`kbqa-app` 内的 `eval` 子进程负责消费：

- 启动时等待 `002_eval_async.sql` 生效（避免与 API 自动迁移竞争）。
- 每个用例完成后更新 `progress` / `hit_at_k` / `detail`。
- 成功写 `status=done`，异常写 `status=failed` 与 `error`，并投递 `kbqa:eval:dlq`。
- 前端通过 `GET /api/kbs/{id}/eval-runs/{runId}` 轮询进度。

`eval_runs` 新增列：`status`、`progress`、`error`（`002_eval_async.sql`）。

## 错误码

统一响应体：

```json
{
  "statusCode": 400,
  "statusMessage": "...",
  "message": "...",
  "data": {
    "code": "VALIDATION_FAILED",
    "message": "...",
    "details": []
  }
}
```

`code` 取值：

| code | 典型 HTTP | 含义 |
|---|---|---|
| `AUTH_REQUIRED` | 401 | 未登录或凭证失效 |
| `FORBIDDEN` | 403 | 权限 / API Key scope 不足 |
| `NOT_FOUND` | 404 | 资源不存在 |
| `VALIDATION_FAILED` | 400 | 入参、路径参数或分页参数不合法 |
| `CONFLICT` | 409 | 唯一约束、最后 owner、空评测集 |
| `RATE_LIMITED` | 429 | 触发限流 |
| `INTERNAL` | 500 | 未预期错误 |

前端 `ApiError` 暴露 `status`、`code`、`details`。

## 分页

所有列表查询接受：

- `limit`：1–200，默认 50
- `offset`：≥ 0，默认 0

响应统一附带：

```json
{
  "pagination": { "total": 120, "limit": 50, "offset": 0, "hasMore": true }
}
```

已覆盖：审计日志、评测运行、评测用例、会话、文档、爬取任务、爬取目标、成员。

## 验证

```bash
pnpm -r typecheck
pnpm test
docker compose --env-file .env -f docker/compose.yml config --quiet
```

运行态：

1. 登录后创建评测，确认返回 `202` 且 `status=queued`。
2. 轮询 `GET /eval-runs/{runId}`，观察 `progress` 增长到 `total`。
3. 触发 404 / 403 / 限流，确认响应含 `code`。
4. 请求 `?limit=201`，确认返回 `400 VALIDATION_FAILED`。
