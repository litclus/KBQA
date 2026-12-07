# Phase 10：依赖图、推荐策略、告警恢复与多渠道、趋势范围

## 目标

- 任务详情增加页面 → 文档 → 章节 → 切块的可视化链路。
- 基于最近 7 天带策略覆盖的评测运行，自动推荐最佳策略并可一键应用。
- 告警通知支持恢复通知和多个 Webhook 渠道。
- 指标趋势支持 1 小时到 7 天的时间范围切换。

## 任务依赖图

任务详情接口：

```http
GET /api/crawl/jobs/{jobId}/detail
```

前端详情面板新增流程节点：

```text
任务 → 页面 → 文档 → 章节 → 切块
```

每个节点显示数量或任务状态，下面继续列出文档和页面状态分布。

## 策略自动推荐

```http
GET /api/kbs/{id}/eval-runs/recommendation
```

规则：

- 只看最近 7 天、状态 `done`、有策略覆盖的评测运行
- 按 `hitRate = hit_at_k / total` 从高到低
- 命中率相同时偏好更小的 `topK` 和 `candidateLimit`
- 返回最佳运行的 `settings`、Hit@K、样本数和时间

前端评测面板显示推荐策略，并可“应用到 KB”，直接 PATCH 知识库设置。策略扫描完成后会自动刷新推荐。

## 告警恢复与多渠道

通知器现在维护 Redis 哈希 `kbqa:alert:state`：

- 新告警：按 `ALERT_COOLDOWN_SECONDS` 冷却后通知
- 恢复告警：上一次存在、本次消失的告警发送 `[recovered]` 消息
- 首次运行或状态为空时，所有告警视为新告警

渠道：

- `ALERT_WEBHOOK_URL`
- `ALERT_WEBHOOK_URLS`（逗号分隔，可多个）

所有渠道收到同一份 payload：

```json
{
  "text": "[warning] ...\n[recovered] ...",
  "status": "warning",
  "alerts": [],
  "recovered": ["crawl-queue"],
  "checkedAt": "..."
}
```

只要至少一个渠道成功就更新状态；全部失败会释放新告警的冷却键并下轮重试。

## 指标趋势范围

`MetricsTrend` 支持：

- 1 小时
- 6 小时
- 24 小时
- 3 天
- 7 天

切换后重新请求 `GET /api/admin/metrics/history?hours=N`，后端按最多 240 个点降采样。

## 验证

```bash
pnpm -r typecheck
pnpm test
pnpm e2e
```

运行态：

1. 打开任务详情，确认流程节点数量与文档表一致。
2. 跑一次策略扫描，确认推荐接口返回最佳策略并可应用。
3. 配置两个 Webhook，制造并恢复一个告警，确认两个渠道各收到新告警和恢复消息。
4. 切换趋势时间范围，确认图表刷新。
