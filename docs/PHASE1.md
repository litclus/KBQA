# Phase 1：项目初始化与基础镜像

## 范围

Phase 1 只做“能安装、能构建、能启动、能验证”的基座，不实现爬取与 RAG 业务。

已完成：

- pnpm monorepo：`Shared`、`Backend`、`Frontend/web`、`Crawler/*`
- `@kbqa/shared`：认证、KB、爬取事件/配方、Document AST、对话的 Zod/TS 契约
- Nuxt API 基座：健康检查、注册/登录/刷新/退出、图形验证码、JWT + refresh token
- 知识库生命周期：独立 schema、NOLOGIN owner 角色、运行时 `SET LOCAL ROLE`、删除时 schema/角色/成员清理
- Vue 3 前端：登录/注册、知识库列表、管理端知识库增删
- 单应用镜像：同一 `kbqa/app:local` 起 api / ws / mcp / worker，Vue 静态产物由 Nitro 托管
- 基础镜像：`node-playwright`、`parser`、`models`
- 基础设施：ParadeDB（pgvector + pg_search）、Redis

## 镜像清单

| 镜像 | 作用 | 状态 |
|---|---|---|
| `kbqa/node-playwright:local` | Node 22.23 + pnpm + Chromium 136 | 已验证 Chromium 启动 |
| `kbqa/parser:local` | Python 3.11 + pdfplumber + pypdf | `/healthz` 通过 |
| `kbqa/models:cpu` | Qwen3-Embedding-0.6B + Qwen3-Reranker-0.6B | 已加载并验证 embedding/rerank |
| `kbqa/app:local` | API + WS + MCP + Worker + Vue dist | SPA 与 `/api/health` 通过 |
| `paradedb/paradedb:latest-pg17` | pgvector + pg_search | 扩展已创建 |
| `redis:7.4-alpine` | 队列与缓存 | 健康 |

完整栈 5 类镜像（ParadeDB + Redis 算官方镜像）。

## 国内镜像源

- Debian apt：`mirrors.aliyun.com`
- PyPI：`mirrors.tuna.tsinghua.edu.cn`
- torch CPU wheel：`mirrors.aliyun.com/pytorch-wheels/cpu`
- npm/pnpm：`registry.npmmirror.com`
- Playwright Chromium：`npmmirror.com/mirrors/playwright`
- Qwen3 权重：ModelScope（`modelscope download`）

## 已验证

1. `pnpm --filter @kbqa/backend typecheck`
2. `pnpm --filter @kbqa/backend build`
3. `pnpm --filter @kbqa/web build`
4. `pnpm migrate`：`vector`、`pg_search`、public 表、`kb` / `kbqa_app` 角色
5. API 冒烟：注册（首个账号 admin）→ 创建 KB → 校验 schema/角色 → 删除 → 校验 schema/角色为 0
6. `kbqa/app:local` 容器：`/api/health` 返回 db/redis ok，`/` 返回 Vue SPA HTML
7. `kbqa/app:local` 内 Playwright：启动 Chromium 并读取测试页面，返回 `playwright-ok`
8. `kbqa/parser:local`：`/healthz` 返回 `{"ok":true}`
9. `kbqa/models:cpu`：`/healthz` 显示 embedding 已加载；中文 query 返回 **1024 维**，耗时 **1.25s**；rerank 对相关文档打分 0.817、不相关 0.026，耗时 **4.31s**（CPU）

模型验证命令参考：

```bash
docker run -d --name kbqa-models-smoke -p 18000:8000 kbqa/models:cpu
curl http://localhost:18000/healthz
curl -X POST http://localhost:18000/v1/embeddings \
  -H 'content-type: application/json' \
  -d '{"input":"知识库问答测试","input_type":"query"}'
curl -X POST http://localhost:18000/v1/rerank \
  -H 'content-type: application/json' \
  -d '{"query":"Redis 消费者组","documents":["Redis Streams 使用消费者组处理消息","今天天气很好"]}'
```

## 本机注意事项

- 本项目 Postgres 映射到 **127.0.0.1:5432**（仅本机回环）；容器内仍是 5432。
- Docker Desktop 数据目录已迁移到 D 盘（junction），避免 C 盘被模型/构建缓存撑满。
- Docker Desktop 建议内存 ≥ 12GB；本机目前 8GB 时 models 容器需要限制并发。
- 扫描版 PDF 明确不支持 OCR，解析器返回 `unsupported_scanned`。

## 下一阶段

Phase 2：爬取配方、Playwright Worker、Redis Streams、WS 登录/验证码回传、文档发现与勾选、孤儿角色对账。
