# Phase 2：爬取、WS 登录/验证码、文档发现

## 范围

Phase 2 打通“从管理端发起爬取 → Worker 实时抓取 → WS 展示 → 用户处理登录/验证码 → 选择文档 → 进入 ingest 队列”的链路。

## 后端 API

| 方法 | 路径 | 作用 |
|---|---|---|
| GET/POST | `/api/kbs/:id/crawl-targets` | 爬取目标与配方 |
| GET/POST | `/api/kbs/:id/crawl-jobs` | 任务列表 / 入队 |
| GET | `/api/crawl/jobs/:id` | 任务详情 |
| POST | `/api/crawl/jobs/:id/ws-ticket` | 120 秒 WS 票据 |
| POST | `/api/crawl/jobs/:id/input` | HTTP 兜底输入 |
| POST | `/api/crawl/jobs/:id/cancel` | 取消任务 |
| GET | `/api/crawl/artifacts/*` | 鉴权访问截图/文档 |
| POST | `/api/admin/reconcile` | 清理孤儿 KB 角色 |

## Redis Streams

- `kbqa:crawl:jobs`：任务队列，consumer group `crawl-workers`
- `kbqa:crawl:events:<jobId>`：事件 Stream，同时 PUBLISH 给 WS
- `kbqa:crawl:input:<jobId>`：登录/点击/文档选择/取消
- `kbqa:ingest:jobs`：页面和文档进入后续入库队列
- `kbqa:crawl:dlq`：Worker 失败任务

## Worker

- Playwright Chromium，单并发（本机 4 线程）
- robots.txt、allowedHosts、include/exclude、maxPages/maxDepth、delay
- 每页截图 + HTML + Markdown 快照，写入 `ARTIFACTS_DIR`
- Readability + Turndown 提取正文
- 登录检测：密码框、用户名/密码/验证码字段、验证码元素截图
- WS/HTTP 输入：`auth.submit`、`auth.click`、`docs.select`、`job.cancel`
- 文档发现：扩展名过滤、HEAD 大小/类型检查、用户勾选后下载
- 文档与页面都写 `crawl_pages` 并入 `kbqa:ingest:jobs`
- 文档链接不再作为普通页面二次抓取

## WS 网关

- `ws://host:3001/ws?ticket=...`
- Redis 校验短期票据
- 订阅 job 事件；晚连接默认重放最近 100 条事件
- 客户端消息经 Zod 校验后写入 input Stream

## Nginx

`docker/nginx/default.conf`：

- `/` → API（Nitro 托管 SPA）
- `/api/` → API
- `/ws` → WS 网关
- 入口 `http://localhost:8080`

## 验证结果

使用 `fixtures/` 静态站点：

1. 主页抓取：2 个页面、1 个文档（`guide.txt`），任务 `done`
2. 文档链接不再被当页面抓取
3. WS 晚连接重放事件，收到 `job.started`、`page.navigated`、`docs.found`、`job.finished`
4. 文档下载成功，`crawl_pages` 有 `document` 记录，`kbqa:ingest:jobs` 增加
5. 登录 fixture：WS 收到 `auth.required`，字段 `username/password/captcha`；回传后 `auth.result true`，任务完成
6. 截图经 Nginx `/api/crawl/artifacts/*` 鉴权访问，返回 `image/jpeg`
7. MCP `initialize` / `tools/list` / `crawl_status` 通过
8. `POST /api/admin/reconcile` 返回空孤儿角色/ schema

## 尚未做

- `storageState` 加密保存与定时复用（Phase 3）
- 滑块/点选验证码（只做图片 + 文本输入 + 点击坐标）
- ingest worker 的章节解析、内容分析与嵌入（Phase 3）
- OCR（明确不支持扫描件）
