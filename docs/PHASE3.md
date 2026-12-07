# Phase 3：章节解析、内容分析、混合召回与对话

## 范围

Phase 3 打通：

```text
爬取页面/文档
  -> 章节树（HTML / PDF / DOCX / DOC / XLSX / TXT / MD）
  -> 内容分析（摘要 / 关键词 / 实体 / 问题）
  -> 章节切块
  -> Qwen3 Embedding
  -> pgvector + pg_search BM25
  -> RRF + Qwen3 Reranker
  -> 对话 SSE + 引用
```

## 容器与镜像

镜像拆分：

| 镜像 | 内容 |
|---|---|
| `kbqa/app:local` | Node API + WS + ingest + Vue dist |
| `kbqa/worker:local` | Playwright + Chromium 爬虫 |
| `kbqa/parser:local` | Python + pdfplumber + pypdf |
| `kbqa/models:cpu` | torch + Qwen3 Embedding/Reranker |

容器：

| 容器 | 镜像 | 作用 |
|---|---|---|
| `kbqa-app` | `kbqa/app:local` | api + ws + ingest |
| `kbqa-worker` | `kbqa/worker:local` | Playwright 爬虫 |
| `kbqa-parser` | `kbqa/parser:local` | PDF 解析 |
| `kbqa-mcp` | `kbqa/app:local` | 内部 MCP |
| `kbqa-nginx` | `nginx:1.27-alpine` | 统一入口 |

## 章节解析

- HTML：Readability + DOM 标题层级；导航/页脚等被剔除。
- PDF：parser 服务用 pdfplumber + pypdf，返回页、文字块、字号、表格、书签；扫描件标记 `unsupported_scanned`，不 OCR。
- DOCX：mammoth → HTML → 章节树。
- DOC：word-extractor 纯文本，低置信度。
- XLSX：按 sheet 建章节，表格转 Markdown。
- TXT/MD：按 Markdown 标题切章节。

## 内容分析

`Crawler/worker/src/analysis.ts`：

- 章节切好后才分析，不参与切块边界。
- 输出摘要、关键词、实体、问题、章节类型、answerable。
- JSON schema 校验；关键词/实体必须出现在原文；可选二次校验。
- 受 `ANALYSIS_ENABLED` / `ANALYSIS_REQUIRED` / `ANALYSIS_VERIFY` 控制，默认开启。
- 走 `COMPLETIONS_*`；OpenCode 网关需要 `x-opencode-session`，已通过 `COMPLETIONS_SESSION` 注入。
- 本机已用真实生成模型验证：首页章节生成摘要、关键词、实体，`analysis_status=done`。

## 切块与入库

- 以章节为单位，不按固定 512 token 硬切。
- 超长章节按段落/行边界拆，保留少量 overlap。
- `sections` 保存章节树、摘要、关键词、实体、问题、页码。
- `chunks` 保存检索单元、`search_text`、embedding；每 KB 独立 HNSW + BM25 索引。
- 相同 `source_url` / `file_path` 更新文档版本，删除旧 sections/chunks 后重建。
- 入库后 bump Redis `kbqa:kb-version:<kbId>`。

## 检索与对话

- 查询 embedding 使用 `input_type=query`。
- 向量 top 50 + BM25 top 50 → RRF。
- Qwen3-Reranker 重排；失败时回退 RRF。
- `POST /api/kbs/:id/search` 返回候选和耗时。
- `POST /api/kbs/:id/chat` 返回 SSE：meta、sources、token、done。
- 对话历史取最近 8 条；没有召回时明确拒答。
- 引用格式 `[1]`，来源包含标题、路径、页码、URL。

## 管理端

- 爬取控制台：目标、任务、实时截图、登录/验证码、文档勾选。
- 文档列表：标题、类型、状态、章节数、chunk 数。

## 验证结果

1. Phase 2 产生的 8 个 crawl page 全部 `ingested`。
2. 生成 4 个文档：首页、about、login、guide；每文档 1–2 sections、1–2 chunks。
3. `POST /api/kbs/:id/documents` 返回 4 个文档。
4. `POST /api/kbs/:id/search` 返回 6 个候选，Qwen3 rerank 排序正常（首次调用含模型加载约 14s）。
5. `POST /api/kbs/:id/chat` 返回 9 条 SSE 事件：meta、sources、token、done；约 18s。
6. 会话写入 `chat_sessions` / `chat_messages`，来源 JSON 保存。
7. 内容分析默认开启；首页章节生成摘要、关键词、实体，`analysis_status=done`。
8. parser 独立镜像，`/healthz` 通过；worker 独立镜像并已启动。
9. `docker compose config` 通过；所有服务在 `kbqa` Compose 项目下，容器名固定，不带 `-1`。

## 已知限制

- 内容分析默认开启，需要有效的生成模型配置；如果模型不可用，`ANALYSIS_REQUIRED=true` 会让该页入库失败，可临时改为 false。
- 扫描版 PDF 不做 OCR。
- PPT/旧版 PPT 暂不支持。
- 章节内容分析逐章节调用，成本与耗时随文档规模增长；后续可加缓存/批量策略。
- 8GB Docker 内存下 models + worker + app 同时运行较紧，建议 12GB。
