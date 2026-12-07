# Phase 7：调度、重放、评测对比、按 KB 生成配置、指标导出

## 目标

- 爬取目标支持定时间隔，由内置调度器自动创建任务。
- 历史任务可以一键重放。
- 评测运行可以两两对比，看到命中率变化和逐题提升/回退。
- 每个 KB 可覆盖生成模型、temperature、maxTokens 和附加系统提示词。
- 暴露 Prometheus 文本指标，并保留 JSON 管理状态。

## 定时爬取与调度器

`003_schedules.sql` 为 `crawl_targets` 增加：

- `schedule_minutes`：定时间隔（分钟），为空表示不定时
- `next_run_at`：下一次执行时间
- `last_run_at`：最近一次自动执行时间

调度器 `Backend/scripts/scheduler.ts` 在 `kbqa-app` 内运行：

- 每 `SCHEDULER_INTERVAL_SECONDS`（默认 15 秒）轮询一次。
- 用 `FOR UPDATE SKIP LOCKED` 抢占到期目标，多实例也不会重复入队。
- 目标已有 `queued/running/waiting_input` 任务时跳过本次，只推进下次时间。
- 创建 `crawl_jobs` 后写入 `kbqa:crawl:jobs`，由原有 worker 消费。

API：

```http
PATCH /api/kbs/{id}/crawl-targets/{targetId}
Content-Type: application/json

{ "scheduleMinutes": 60, "enabled": true }
```

`scheduleMinutes: null` 关闭定时。创建目标时也可以直接带 `scheduleMinutes`。

## 任务重放

```http
POST /api/crawl/jobs/{jobId}/replay
```

要求任务带 `target_id`，且目标当前没有进行中的任务；否则返回 `409 CONFLICT`。

## 评测对比

```http
GET /api/kbs/{id}/eval-runs/compare?base={runId}&target={runId}
```

返回：

- 两组 `hits / total / hitRate`
- `delta`：目标命中率减基线命中率
- `improved / regressed / unchanged`
- 逐题 `rows`，`change` 为 `improved | regressed | same`

前端评测面板选择两个已完成运行即可对比。

## 按 KB 生成配置

`kb_settings` 新增：

| 字段 | 范围 | 说明 |
|---|---|---|
| `model` | 1–80 字符 | 留空使用 `COMPLETIONS_MODEL` |
| `temperature` | 0–1 | 默认 0.2 |
| `maxTokens` | 256–8192 | 默认 `CHAT_MAX_TOKENS` |
| `systemPrompt` | ≤ 4000 字符 | 附加到系统提示词末尾 |

修改设置会递增 KB 版本，检索与答案缓存随之下一次请求失效。

## 指标

```http
GET /api/metrics
Authorization: Bearer <METRICS_TOKEN>
```

- 配置 `METRICS_TOKEN` 时使用 Bearer。
- 未配置时要求管理员会话。

主要指标：

- `kbqa_up` / `kbqa_uptime_seconds`
- `kbqa_http_requests_total` / `kbqa_http_request_duration_seconds_total`
- `kbqa_http_requests_total{status="2xx"}`
- `kbqa_crawl_jobs{status="..."}` / `kbqa_eval_runs{status="..."}`
- `kbqa_queue_pending{queue="crawl|ingest"}`
- `kbqa_queue_dlq_length{queue="crawl|ingest"}`

`GET /api/admin/system` 同时返回 `metrics` 快照，管理端系统状态直接展示。

## 验证

```bash
pnpm -r typecheck
pnpm test
docker compose --env-file .env -f docker/compose.yml config --quiet
```

运行态：

1. 给目标设置 `scheduleMinutes`，等待调度器创建任务。
2. 对历史任务调用 `/replay`，确认新任务入队。
3. 创建两次评测后调用 `compare`，确认 `delta` 和逐题变化。
4. 修改 KB 的模型/提示词后对话，确认使用新配置。
5. `curl -H "Authorization: Bearer $METRICS_TOKEN" http://localhost/api/metrics`。
