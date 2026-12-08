# KBQA

面向网站/文档的知识库问答系统。目标形态是：自动爬取网站与文档，按章节构建知识库，pgvector + BM25 混合召回，Qwen3 重排，前端对话 + 后台管理。

当前已完成 **Phase 1–15**，覆盖爬取、章节解析、混合检索、对话、异步评测、跨库检索、运维加固，以及 React 聊天前端、独立管理后台和 NestJS API。

## 目录

```text
KBQA/
  Backend/                 NestJS API（认证、知识库、RAG/爬取 API）
    migrations/            public schema 迁移（含 attachments bytea）
    src/main.ts            NestJS 启动入口
    src/modules/           auth / public / kbs / chat / anthropic / speech / crawl / eval / admin / api-keys
    src/common/            守卫、当前用户、异常过滤器
    server/utils/          core / config / security / knowledge / ops
  Frontend/chat/            React + Rspack 聊天前端（Markdown、引用、会话侧栏）
  Frontend/admin/          React + Vite 独立管理后台（嵌套路由 + 固定侧栏）
  Shared/                  @kbqa/shared：Zod schema 与公共类型
  Crawler/
    worker/                Playwright Worker（Phase 2 接入）
    ws/                    爬取 WS 网关骨架
    mcp/                   内部 MCP 控制面骨架
  Services/
    models/                Qwen3-Embedding / Qwen3-Reranker（CPU 优先）
    parser/                pdfplumber PDF 布局解析（不做 OCR）
  docker/                  app 镜像、基础镜像、compose、Nginx、初始化 SQL
  fixtures/                Phase 2 爬取/登录/文档测试站点
  scripts/                 镜像构建 / 导出脚本
```

## 前端

- `Frontend/chat`：React 18 + Rspack，路径 `/`、`/login`。完整聊天 UI：Markdown、代码高亮、公式、Mermaid、引用、会话侧栏、深浅主题。
- `Frontend/admin`：React 18 + Vite，路径 `/admin/*`。独立后台，嵌套路由与固定侧栏。
- 聊天通过 `/api/anthropic/v1/messages` 适配层接入 KBQA 检索问答；管理端直接调用 `/api/*`。
- 两个前端都使用同源 HttpOnly Cookie 登录，不再使用 API Key 作为登录态。

## 当前已完成

- pnpm monorepo、`@kbqa/shared` 类型与 Zod 契约。
- NestJS API：注册/登录/图形验证码、JWT + 刷新令牌、健康检查。
- 附件：`POST /api/anthropic/v1/files`，原文件以 PostgreSQL `bytea` 保存，文本用 `officeparser` 解析后注入对话上下文。
- RAG 编排：LangGraph `lookup -> retrieve -> rerank -> generate`，保留流式输出、检索缓存和答案缓存。
- 知识图谱：`GET /api/kbs/:id/graph` 从文档、章节、实体和共现关系生成节点/边；管理后台 `/admin/graph` 提供力导向网络、搜索、筛选和关联详情。
- 知识库：每个 KB 独立 schema + NOLOGIN owner 角色；运行时 `kbqa_app` 通过 `SET LOCAL ROLE` 访问；删除时 schema/角色/成员关系一起清理。
- 前端：React 聊天（Markdown、代码高亮、引用、会话侧栏）与独立 React 管理后台（嵌套路由 + 侧栏），同源 Cookie 登录。
- 基础镜像：
  - `kbqa/models:cpu`：Python + Qwen3 Embedding/Reranker，ModelScope 构建时下载模型。
  - `kbqa/node-playwright:local`：Node 22 + pnpm + Chromium（Docker Hub + npmmirror 下载浏览器）。
- 应用镜像：
  - `kbqa/app:local`：API + WS + ingest + 内部 MCP + React chat/admin dist，不含 Chromium / Python。
  - `kbqa/worker:local`：Playwright + Chromium 爬虫。
  - `kbqa/parser:local`：pdfplumber + pypdf。
- Phase 2：爬取配方 API、Playwright Worker、Redis Streams、WS 实时截图/登录/验证码回传、文档发现与勾选、孤儿角色对账、内部 MCP。
- Phase 3：HTML/PDF/DOCX 章节树、pdfplumber 表格、LLM 内容分析、章节切块、Qwen3 embedding、pgvector + BM25 + RRF + rerank、对话 SSE、文档列表。
- Phase 4：检索/答案缓存、rerank 与 BM25 降级、召回调试、队列/健康监控、storageState AES-256-GCM 加密复用。
- Phase 5：KB 成员与角色、API Key、审计日志、评测集 Hit@K、按 KB 覆盖重排/缓存/分析/TopK。
- Phase 6：评测入队异步执行 + 进度轮询、统一错误码、列表分页、路径参数校验。
- Phase 7：爬取目标定时调度、任务重放、评测运行对比、按 KB 覆盖生成参数/提示词、Prometheus 指标。
- Phase 8：爬取任务页面级对比、评测检索策略覆盖、告警看板、API E2E 冒烟脚本。
- Phase 9：任务页面/文档/章节依赖详情、指标样本与趋势图、Webhook 告警通知、评测策略扫描。
- Phase 10：任务依赖图、策略自动推荐与应用、告警恢复通知与多渠道、趋势时间范围切换。
- Phase 11：数据库备份恢复、迁移回滚文件、密钥轮换脚本、容器资源限制、Nginx 安全头、运维手册。
- Phase 12：全局 Toast、API Key scope 选择、回答语言、告警渠道格式、Playwright UI E2E、SPA 路由修复。
- Phase 13：跨知识库检索 API 与前端开关、登录/注册/聊天/管理端路由懒加载。
- Phase 14：前端切换为 React chat-demo 架构；独立 `/admin` React 后台；Anthropic 兼容流式适配层；Cookie 登录与 KB 选择。
- Nginx 统一入口：`/` 与 `/api` → app，`/ws` → app 的 WS 进程。
- compose：ParadeDB（pgvector + pg_search）、Redis、models、app、parser、worker、nginx。

## 快速开始（本机）

前置：Node 22、pnpm 10、Docker Desktop；建议 Docker 内存 ≥ 12GB，Docker 数据目录放 D 盘（模型镜像较大）。

```bash
# 1. 安装依赖。避免 pnpm 再次下载 Chromium；浏览器由基础镜像提供。
PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 pnpm install

# 2. 配置环境变量
cp .env.example .env
# 编辑 .env：填 COMPLETIONS_*、JWT_SECRET 等
# Postgres 映射到 127.0.0.1:5432；如果本机 5432 被占用，先停占用进程

# 3. 构建并启动完整栈（首次构建 models，约 2.5GB 模型权重）
docker compose --env-file .env -f docker/compose.yml up -d --build
```

打开 http://localhost。第一个注册账号会成为管理员。

本机热更新开发时，可一键启动基础设施和三个服务：

```bash
pnpm dev
```

等价于：

```bash
pnpm dev:infra
pnpm --parallel --stream --filter @kbqa/backend --filter @kbqa/chat --filter @kbqa/admin run dev
```

- 后端 API：`http://localhost:8080`
- 聊天前端：`http://localhost:3000`
- 管理后台：`http://localhost:9090/admin/`

### 只起数据库/Redis

```bash
docker compose --env-file .env -f docker/compose.infra.yml up -d postgres redis
```

### 全部容器

```bash
docker compose --env-file .env -f docker/compose.yml up -d --build
# Nginx 统一入口: http://localhost (80)
# api/ws/parser/models/redis/mcp 默认不暴露宿主机端口
```

Nginx 反代：`/` 和 `/api` → API，`/ws` → WS 网关。

## 基础镜像构建

```bash
# Windows
./scripts/build-base-images.ps1
./scripts/build-base-images.ps1 -SkipModels

# Linux / macOS
./scripts/build-base-images.sh
./scripts/build-base-images.sh --skip-models
```

镜像：

| 镜像 | 内容 | 说明 |
|---|---|---|
| `kbqa/node-playwright:local` | Node 22 + pnpm + Chromium | 应用镜像的基座 |
| `kbqa/models:cpu` | Python + torch CPU + Qwen3 双模型 | 构建时下载模型，镜像较大 |
| `kbqa/app:local` | API + WS + ingest + 内部 MCP + React chat/admin dist | 不含 Chromium / Python |
| `kbqa/worker:local` | Playwright + Chromium | 爬虫 Worker |
| `kbqa/parser:local` | pdfplumber + pypdf | PDF 解析 |
| `paradedb` + `redis` | 官方镜像 | 数据库与队列 |

容器名固定为 `kbqa-app`、`kbqa-worker`、`kbqa-parser`、`kbqa-nginx`、`kbqa-models`、`kbqa-postgres`、`kbqa-redis`，不再带 `-1`；MCP 在 `kbqa-app` 内部监听 3002。

应用镜像：

```bash
./scripts/build-app-image.ps1
# 或 ./scripts/build-app-image.sh
```

导出离线镜像：

```bash
./scripts/export-images.ps1
# 或 ./scripts/export-images.sh
# 产物：dist/images/kbqa-images.tar
```

## 数据库与权限模型

- `public`：用户、刷新令牌、KB 元数据、成员、爬取任务、对话、审计。
- 每个 KB：`kb_<12位hex>` schema，owner 为同名 `NOLOGIN` 角色，角色继承 `kb`。
- 运行时角色 `kbqa_app` 为 `NOINHERIT`，只被授予各 KB 角色；请求内用 `SET LOCAL ROLE` + `SET LOCAL search_path`，连接池不残留权限。
- 删除 KB 走 API 事务：`DROP SCHEMA ... CASCADE` → `DROP OWNED BY` → `REVOKE` → `DROP ROLE`。直接 SQL 删 schema 的孤儿角色由对账任务清理。

## 环境变量

见 `.env.example`。关键项：

- `COMPLETIONS_*`：OpenAI 兼容生成模型。
- `DATABASE_URL`：迁移/建库用高权限连接。
- `APP_DATABASE_URL`：API/Worker 运行时连接。
- `JWT_SECRET` / `SESSION_SECRET`：生产必须替换。
- `BOOTSTRAP_ADMIN_USERNAME` / `BOOTSTRAP_ADMIN_PASSWORD`：启动时若账号不存在则创建管理员，留空关闭。
- `EMBEDDING_BASE_URL` / `RERANK_BASE_URL`：默认指向 models 容器 `/v1`。
- `GLOBAL_RERANK_CANDIDATES`：跨库检索合并后送入重排的候选数，默认 40。
- `PARSER_URL`：默认 `http://parser:8001`。
- `ANALYSIS_*`：章节内容分析开关与并发。
- `CACHE_ENABLED` / `RETRIEVAL_CACHE_TTL` / `ANSWER_CACHE_TTL`：检索与答案缓存。
- `STATE_ENC_KEY` / `STATE_TTL_DAYS`：Playwright 登录状态加密密钥与有效期。
- `MCP_TOKEN`：内部 MCP Bearer 令牌。
- `SCHEDULER_INTERVAL_SECONDS`：定时爬取调度轮询间隔，默认 15 秒。
- `METRICS_TOKEN`：`/api/metrics` 的 Bearer 令牌；留空则要求管理员会话。
- `ALERT_*`：告警阈值、Webhook、检查间隔与冷却时间，见 `.env.example` 和 `docs/PHASE9.md`。
- `METRICS_SAMPLE_SECONDS` / `METRICS_RETENTION_HOURS`：指标采样间隔与保留时长。

## 后续路线

Phase 1–14 已完成，没有强制阶段。后续按需维护，可优先考虑：

- SSO / OIDC 登录
- 扫描版 PDF OCR
- 跨知识库对话（不仅是检索）
- 前端更细粒度的组件级懒加载与移动端适配

Phase 2–14 详细范围与验证见 `docs/PHASE2.md` … `docs/PHASE14.md`，运维流程见 [docs/OPERATIONS.md](docs/OPERATIONS.md)。

## 许可

MIT，见 [LICENSE](LICENSE)。
