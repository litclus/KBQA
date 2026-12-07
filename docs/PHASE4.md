# Phase 4：缓存、降级、召回调试与系统监控

## 范围

Phase 4 在 Phase 3 的问答链路上增加运维和可观测能力：

- 召回调试面板
- 系统状态 / 队列监控
- 检索结果缓存、答案缓存
- 登录状态（storageState）加密保存与复用
- 多镜像拆分与固定容器名

## 召回调试

`POST /api/kbs/:id/search`

返回：

- query
- elapsedMs
- candidates
- hits（chunk、标题、路径、页码、内容、rerank score）
- cached

管理端「召回调试」面板可以直接输入 query，查看向量 + BM25 + RRF + rerank 的最终结果，不调用生成模型。

## 缓存

`CACHE_ENABLED=true` 时：

- 检索候选缓存：`kbqa:retrieval:<kb>:<version>:<queryHash>`，TTL `RETRIEVAL_CACHE_TTL`
- 最终重排结果缓存：`kbqa:search:<kb>:<version>:<queryHash>`
- 答案缓存：`kbqa:answer:<kb>:<version>:<queryHash>`，TTL `ANSWER_CACHE_TTL`

缓存 key 包含 KB 版本；ingest 完成会 bump 版本，旧缓存自然失效。

实测：

- search 第一次 12.74s，第二次 **0.01s**
- chat 第一次 13.29s，第二次 **0.02s**

## 降级

- `RERANK_ENABLED=false` 时跳过 Qwen3 rerank，直接使用 RRF 顺序。
- rerank 请求失败自动回退 RRF。
- BM25 查询异常自动回退向量检索。
- 缓存可整体关闭，关闭后行为与会话隔离。

## 登录状态复用

- 爬取目标配方 `auth.mode=storageState`。
- 首次仍需人工登录/验证码；成功后 worker 获取 Playwright `storageState`。
- 使用 AES-256-GCM 加密后写入 `crawl_states`，TTL `STATE_TTL_DAYS`（默认 7 天）。
- 后续任务创建 BrowserContext 时解密加载；过期/解密失败自动回到交互式登录。
- 删除 crawl target 时 `ON DELETE CASCADE` 清理。
- 管理端爬取表单有「复用登录状态」开关。

实测：

- WS 收到 `auth.required`，回传后 `auth.result true`
- 日志出现「登录状态已加密保存」
- `crawl_states` 有密文与 7 天过期时间

## 系统监控

`GET /api/admin/system`（admin）返回：

- models / parser 健康
- crawl / ingest 队列 pending 数（`XPENDING`，不是历史 `XLEN`）
- DLQ 长度
- 用户 / KB / 任务 / 运行中任务 / storageState 数量
- cache / rerank / analysis 开关

管理端「系统状态」卡片展示以上信息。

## 容器

固定 `container_name`，去掉 Compose 的 `-1` 副本序号：

```text
kbqa-app
kbqa-worker
kbqa-parser
kbqa-nginx
kbqa-models
kbqa-postgres
kbqa-redis
```

MCP 在 `kbqa-app` 内部监听 3002，不再单独建容器。

镜像：

| 镜像 | 内容 |
|---|---|
| `kbqa/app:local` | API + WS + ingest + Vue dist |
| `kbqa/worker:local` | Playwright + Chromium |
| `kbqa/parser:local` | pdfplumber + pypdf |
| `kbqa/models:cpu` | Qwen3 Embedding/Reranker |

## 验证结果

1. search 二次缓存 0.01s，`cached=true`。
2. chat 二次缓存 0.02s。
3. `/api/admin/system`：models/parser 健康，队列 pending 0，缓存/重排/分析 flags 正确。
4. storageState 加密保存成功，TTL 7 天。
5. app / worker / parser 分别使用独立镜像；容器名无 `-1`。
6. `pnpm -r typecheck` 通过。
