# Phase 9：任务依赖详情、指标趋势、告警通知、策略扫描

## 目标

- 从爬取任务直接看到页面 → 文档 → 章节/切块的完整依赖与入库结果。
- 周期采样运行指标，提供趋势接口和管理端趋势图。
- 告警支持 Webhook 通知，并带冷却去重。
- 评测支持一次创建多组检索策略，跑完后给出最佳配置。

## 任务依赖详情

```http
GET /api/crawl/jobs/{jobId}/detail
```

返回：

- `job`：任务状态、时间、stats
- `summary`：页面数、页面状态分布、文档数、章节数、切块数
- `pages`：URL、标题、状态、`contentHash`、关联 `documentId`、章节/切块数、入库错误
- `documents`：标题、URL、状态、版本、章节/切块数

数据来源：

- `crawl_pages` 按 `job_id`
- KB schema 的 `documents.metadata->>'jobId'`
- `sections` / `chunks` 计数

前端“最近任务”每行新增“详情”，展示依赖与文档表。

## 指标趋势

`005_metric_samples.sql` 增加 `metric_samples`。

`Backend/scripts/metrics-sampler.ts` 在 `kbqa-app` 内运行：

- 每 `METRICS_SAMPLE_SECONDS`（默认 60 秒）采样
- 记录 crawl/ingest pending、DLQ、爬取任务状态分布、评测状态分布
- 按 `METRICS_RETENTION_HOURS`（默认 168 小时）清理

接口：

```http
GET /api/admin/metrics/history?hours=24&limit=240
```

返回按时间升序、自动降采样的样本。管理端“指标趋势”用 SVG 画 crawl pending、ingest pending、running jobs 三条线。

## 告警通知

告警计算抽到 `Backend/server/utils/alerts.ts`，`GET /api/admin/alerts` 和通知器共用同一套规则。

`Backend/scripts/notifier.ts`：

- 配置 `ALERT_WEBHOOK_URL` 后启用
- 每 `ALERT_CHECK_SECONDS`（默认 60 秒）检查一次
- 每个告警按 `kbqa:alert:notified:<id>` 做 `ALERT_COOLDOWN_SECONDS`（默认 1 小时）冷却
- Webhook 收到 `{ text, status, alerts, checkedAt }`，`text` 为 Slack 兼容摘要
- 发送失败会删除冷却键，下个周期重试

未配置 Webhook 时进程保持空闲并打印提示。

## 检索策略扫描

```http
POST /api/kbs/{id}/eval-runs/sweep
Content-Type: application/json

{ "k": 5 }
```

不传 `configs` 时使用默认四组：

1. 重排开启
2. 重排关闭
3. `topK=12`
4. `candidateLimit=80`

也可以传最多 8 组：

```json
{
  "k": 5,
  "configs": [
    { "label": "a", "settings": { "topK": 8, "rerankEnabled": true } },
    { "label": "b", "settings": { "topK": 8, "rerankEnabled": false } }
  ]
}
```

接口返回 `202` 和一组 `runs`，全部入队异步执行。前端“策略扫描”会轮询完成并显示最佳 Hit@K。

限流：每 KB 每 2 分钟一次。

## 环境变量

| 变量 | 默认 | 说明 |
|---|---|---|
| `ALERT_WEBHOOK_URL` | 空 | 告警 Webhook，空则关闭通知 |
| `ALERT_CHECK_SECONDS` | 60 | 告警检查间隔 |
| `ALERT_COOLDOWN_SECONDS` | 3600 | 同一告警冷却时间 |
| `METRICS_SAMPLE_SECONDS` | 60 | 指标采样间隔 |
| `METRICS_RETENTION_HOURS` | 168 | 指标保留时长 |

## 验证

```bash
pnpm -r typecheck
pnpm test
pnpm e2e
docker compose --env-file .env -f docker/compose.yml config --quiet
```

运行态：

1. 打开任务“详情”，确认页面状态、文档、章节/切块数。
2. 等待采样器写入 2 条以上样本，刷新指标趋势。
3. 配置 `ALERT_WEBHOOK_URL` 后制造一个告警，确认 Webhook 收到一次且冷却期内不重复。
4. 点击“策略扫描”，确认多组评测完成并给出最佳策略。
