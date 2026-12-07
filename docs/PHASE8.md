# Phase 8：任务对比、检索策略实验、告警看板、E2E 冒烟

## 目标

- 对比两次爬取任务，看到新增/删除/变更页面和入库变化。
- 评测可以覆盖检索策略（候选池、重排、TopK），用于 A/B 实验。
- 管理端提供告警看板，并对慢任务、队列积压、死信、失败率和服务健康给出阈值告警。
- 提供一个可重复执行的 API E2E 冒烟脚本。

## 任务对比

```http
GET /api/crawl/jobs/{jobId}/compare?with={otherJobId}
```

- 两个任务必须属于同一知识库。
- 按页面 URL 对比：`added` / `removed` / `changed` / `same`。
- 变更依据 `crawl_pages.content_hash`。
- 同时返回两边的 `pages` 和 `ingested` 数量，以及页面元数据中的 `documentId`。

前端“最近任务”区域可选择两个任务直接对比。

## 检索策略实验

`004_eval_settings.sql` 为 `eval_runs` 增加 `settings jsonb`。

创建评测时可以带覆盖：

```json
{
  "k": 5,
  "settings": {
    "topK": 12,
    "candidateLimit": 60,
    "rerankEnabled": false
  }
}
```

- `topK`：检索保留条数
- `candidateLimit`：混合召回候选池
- `rerankEnabled`：本次是否重排

评测 worker 使用“KB 配置 + 本次覆盖”的合并结果；检索缓存 key 会加入策略指纹，避免不同实验互相污染。

评测列表、详情和对比接口都会返回 `settings`，前端会显示本次策略覆盖。

## 告警

```http
GET /api/admin/alerts
```

返回：

```json
{
  "status": "ok | warning | critical",
  "alerts": [
    {
      "id": "crawl-queue",
      "severity": "warning",
      "title": "爬取队列积压",
      "detail": "crawl 队列有 80 条待确认消息。",
      "value": 80,
      "threshold": 50
    }
  ],
  "thresholds": {},
  "checkedAt": "..."
}
```

规则：

| 告警 | 默认阈值 | 级别 |
|---|---|---|
| models 健康检查失败 | — | critical |
| parser 健康检查失败 | — | warning |
| crawl/ingest pending | 50（200 为 critical） | warning |
| crawl/ingest DLQ | > 0 | warning |
| 运行中任务超过 `ALERT_STALE_JOB_MINUTES` | 30 分钟 | warning |
| 过去 1 小时失败爬取任务 | 5 | warning |
| 过去 24 小时失败评测 | 3 | warning |

阈值通过环境变量调整：`ALERT_QUEUE_PENDING`、`ALERT_QUEUE_CRITICAL`、`ALERT_STALE_JOB_MINUTES`、`ALERT_FAILED_JOBS_1H`、`ALERT_FAILED_EVALS_24H`。

管理端新增“告警”卡片，可手动刷新。

## E2E 冒烟

```bash
E2E_USERNAME=admin E2E_PASSWORD=*** pnpm e2e
```

可选：

- `E2E_BASE_URL`：默认 `http://localhost`
- `E2E_EVAL=1`：额外创建评测并轮询到完成（需要 models 可用）

脚本覆盖：

1. `/api/health`
2. 登录与未登录错误码
3. KB 创建 / 查询 / 删除
4. 404 错误码
5. 分页参数校验
6. 评测用例创建与列表分页
7. 可选评测入队与异步完成
8. `/api/metrics`
9. `/api/admin/alerts`

脚本使用 `finally` 清理创建的 KB。
