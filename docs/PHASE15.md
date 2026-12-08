# Phase 15：NestJS、附件与 LangGraph

## 后端

- 用 NestJS 替换 Nuxt/Nitro。`Backend/src/main.ts` 启动 Nest，`AppModule` 负责模块装配。
- 所有 API 都是原生 Nest Controller，按领域放在 `src/modules/{auth,public,kbs,chat,anthropic,speech,crawl,eval,admin,api-keys}`。
- 不再保留 H3 路由兼容层，`h3` 依赖、`server/api` 和 `src/legacy` 已删除。
- H3 的 `createError` 映射为 `{ data: { code, message, details } }`，兼容原有前端和 E2E。
- SPA 由 Nest 内置 Express 静态中间件托管：`/`、`/login`、`/register` 使用聊天前端，`/admin/*` 使用管理后台。
- `docker/app-entrypoint.mjs` 改为 `pnpm --filter @kbqa/backend start`，不再依赖 `.output/server/index.mjs`。

## 附件

- 迁移 `007_attachments.sql`：`attachments` 表，原文件存 `bytea`，同时保存 `sha256`、MIME、大小和解析文本。
- `POST /api/anthropic/v1/files` 接收 multipart，使用 `officeparser` 解析 PDF、DOCX、PPTX、XLSX、ODF、RTF、CSV、Markdown、HTML、EPUB、TeX。
- 纯文本和源码直接按 UTF-8 读取；图片上传时调用 DeepSeek 多模态模型识别文字/描述图片，结果写入 `text_content`。
- 聊天适配层读取 Anthropic `document` / `image` block 的 `file_id`，通过 `attachmentContext` 注入本轮上下文。
- 附件内容不参与检索 query，避免附件里的特殊字符破坏全文检索语法。

## LangGraph

`Backend/server/utils/knowledge/graph.ts`：

1. `lookup`：无历史时才查答案缓存。
2. `emitCached`：缓存命中时直接流式回放。
3. `retrieve`：embedding + 混合检索。
4. `rerank`：重排并发送 sources。
5. `generate`：调用 ChatOpenAI 流式生成；有附件上下文时即使检索为空也允许回答。

缓存键包含 KB 版本、查询和附件上下文，KB 设置变更或重新 ingest 会自然失效。

## 知识图谱

- `GET /api/kbs/:id/graph` 返回 `nodes` / `edges` / `stats`。
- 节点：文档、章节、实体；实体来自 `sections.entities`，为空时回退到 `keywords`。
- 边：文档包含章节、章节提及实体、同章节实体共现。
- 管理后台 `/admin/graph` 使用 `d3-force` 力导向图，支持缩放、平移、拖拽节点、搜索高亮、章节/实体筛选和关联详情。
- 聊天侧栏增加“知识图谱”入口，带上当前 KB 打开后台图谱页。

## 验证

- `pnpm -r typecheck` 通过。
- `pnpm test`：28 个单测通过。
- API E2E：`pnpm verify` 覆盖认证、KB、会话、聊天 SSE、附件、TTS、爬取、评测、API Key、管理端、图谱和真实模型回复。
- UI E2E：14/14（聊天、附件按钮、KB 选择、管理后台、创建/删除 KB、系统页、知识图谱）。
- 浏览器模拟：登录、上传 DOCX、提问、按附件回答、朗读按钮触发 TTS 200。
- 图片：上传 PNG 后由 DeepSeek 多模态模型返回文字并写入 `attachments.text_content`。
- 附件答案缓存命中约 146ms；原文件确认存在 PostgreSQL `bytea`。
