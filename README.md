# KBQA

面向网站/文档的知识库问答系统。目标形态是：自动爬取网站与文档，按章节构建知识库，pgvector + BM25 混合召回，Qwen3 重排，前端对话 + 后台管理。

当前已完成 **Phase 1（项目初始化 + 基础镜像）** 和 **Phase 2（爬取、WS 登录/验证码、文档发现、Nginx）**；内容分析与对话在 Phase 3 接入。

## 目录

```text
KBQA/
  Backend/                 Nuxt 4 API（认证、知识库、后续 RAG/爬取 API）
    migrations/            public schema 迁移
    server/api/            REST 路由
    server/utils/          DB / Redis / 认证 / KB schema 生命周期
  Frontend/web/            Vue 3 + Vite + Pinia（/chat 与 /admin 单应用）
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

## 当前已完成

- pnpm monorepo、`@kbqa/shared` 类型与 Zod 契约。
- Nuxt API：注册/登录/图形验证码、JWT + 刷新令牌、健康检查。
- 知识库：每个 KB 独立 schema + NOLOGIN owner 角色；运行时 `kbqa_app` 通过 `SET LOCAL ROLE` 访问；删除时 schema/角色/成员关系一起清理。
- 前端：登录/注册（含图形验证码）、知识库列表、管理端知识库增删。
- 基础镜像：
  - `kbqa/models:cpu`：Python + Qwen3 Embedding/Reranker，ModelScope 构建时下载模型。
  - `kbqa/parser:local`：pdfplumber + pypdf，返回 PDF 页面/文字块/表格/书签。
  - `kbqa/node-playwright:local`：Node 22 + pnpm + Chromium（Docker Hub + npmmirror 下载浏览器）。
- 应用镜像：`kbqa/app:local` 一个镜像，同一镜像用不同 command 起 api / ws / mcp / worker；Vue 静态产物由 API 的 Nitro 托管。
- Phase 2：爬取配方 API、Playwright Worker、Redis Streams、WS 实时截图/登录/验证码回传、文档发现与勾选、孤儿角色对账、内部 MCP。
- Nginx 统一入口：`/` 与 `/api` → API，`/ws` → WS。
- compose：ParadeDB（pgvector + pg_search）、Redis、models、parser、app、nginx。

## 快速开始（本机）

前置：Node 22、pnpm 10、Docker Desktop；建议 Docker 内存 ≥ 12GB，Docker 数据目录放 D 盘（模型镜像较大）。

```bash
# 1. 安装依赖。避免 pnpm 再次下载 Chromium；浏览器由基础镜像提供。
PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 pnpm install

# 2. 配置环境变量
cp .env.example .env
# 编辑 .env：填 COMPLETIONS_*，本地 JWT_SECRET 可先用默认值
# 本机 5432 若被占用，保持默认的 5433（compose 已把 Postgres 映射到 5433）

# 3. 起基础设施（首次会构建 models/parser，models 约 2.5GB 模型权重）
docker compose -f docker/compose.infra.yml up -d --build

# 4. 建表 + 基础角色
pnpm migrate

# 5. 起 API 与前端
pnpm dev:api
pnpm dev:web
```

打开 http://localhost:5173。第一个注册账号会成为管理员。

### 只起数据库/Redis

```bash
docker compose -f docker/compose.infra.yml up -d postgres redis
```

### 全部容器

```bash
docker compose -f docker/compose.yml up -d --build
# Nginx 统一入口: http://localhost:8080
# 直连调试: http://localhost:3000 / ws://localhost:3001
```

Nginx 反代：`/` 和 `/api` → API，`/ws` → WS 网关。

## 基础镜像构建

```bash
# Windows
./scripts/build-base-images.ps1
./scripts/build-base-images.ps1 -SkipModels   # 先快速验证 node/parser

# Linux / macOS
./scripts/build-base-images.sh
./scripts/build-base-images.sh --skip-models
```

完整栈 5 个镜像：

| 镜像 | 内容 | 说明 |
|---|---|---|
| `kbqa/node-playwright:local` | Node 22 + pnpm + Chromium | 应用镜像的基座 |
| `kbqa/parser:local` | Python 3.11 + pdfplumber + pypdf | 不做 OCR |
| `kbqa/models:cpu` | Python + torch CPU + Qwen3 双模型 | 构建时下载模型，镜像较大 |
| `kbqa/app:local` | API + WS + MCP + Worker + Vue dist | 同一镜像，四个容器不同 command |
| `paradedb` + `redis` | 官方镜像 | 数据库与队列 |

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
- 删除 KB 走 API 事务：`DROP SCHEMA ... CASCADE` → `DROP OWNED BY` → `REVOKE` → `DROP ROLE`。直接 SQL 删 schema 的孤儿角色由后续对账任务清理（Phase 2）。

## 环境变量

见 `.env.example`。关键项：

- `COMPLETIONS_*`：OpenAI 兼容生成模型。
- `DATABASE_URL`：迁移/建库用高权限连接。
- `APP_DATABASE_URL`：API/Worker 运行时连接。
- `JWT_SECRET` / `SESSION_SECRET`：生产必须替换。
- `EMBEDDING_BASE_URL` / `RERANK_BASE_URL`：默认指向 models 容器 `/v1`。
- `PARSER_URL`：默认 `http://parser:8001`。
- `ANALYSIS_*`：章节内容分析开关与并发。
- `MCP_TOKEN`：内部 MCP Bearer 令牌。

## 后续路线

- **Phase 3**：HTML/PDF/DOCX 章节树、pdfplumber 表格、LLM 内容分析、章节切块、pgvector + pg_search BM25 + RRF + 重排、对话 SSE。
- **Phase 4**：文档/召回调试、任务监控、storageState 加密复用、更多管理端能力。

Phase 2 详细范围与验证见 [docs/PHASE2.md](docs/PHASE2.md)。

## 许可

MIT，见 [LICENSE](LICENSE)。
