# Phase 12：产品完善

## 目标

- 统一前端操作反馈，减少静默成功/失败。
- API Key 创建时可选 read / write / admin scope，并在列表中展示。
- KB 支持回答语言（自动 / 中文 / English）。
- 告警 Webhook 支持通用、Slack、钉钉、飞书格式。
- 提供真实浏览器 UI E2E。
- 修复 `/login` 等 SPA 路由被 Nuxt 渲染器接管的问题。

## 前端交互

新增全局 Toast：

- `notify(message, tone)`，支持 `info` / `success` / `error`
- 右下角固定浮层，点击可关闭
- 已接入知识库创建/删除、KB 配置保存、API Key 创建/撤销

## API Key 权限

创建 API Key 时可勾选：

- `kb:read`
- `kb:write`
- `kb:admin`

至少要选一个 scope。列表显示每个 Key 的 scopes、绑定 KB、最近使用和过期时间。

## 回答语言

`kbSettingsSchema` 新增 `answerLanguage`：

- `auto`：不额外约束
- `zh`：系统提示词追加“请使用中文回答”
- `en`：系统提示词追加“Answer in English”

管理端知识库配置可直接切换。

## 告警渠道格式

新增 `ALERT_WEBHOOK_FORMAT`：

| 值 | Payload |
|---|---|
| `generic` | `{ text, status, alerts, recovered, checkedAt }` |
| `slack` | `{ text }` |
| `dingtalk` | `{ msgtype: "text", text: { content } }` |
| `feishu` | `{ msg_type: "text", content: { text } }` |

`ALERT_WEBHOOK_URL` 与 `ALERT_WEBHOOK_URLS` 共用该格式。

## UI E2E

```bash
pnpm e2e:ui
```

脚本运行在 `kbqa-worker` 容器内，使用 Playwright + Chromium：

1. 打开 `/login`
2. 登录并跳转 `/chat`
3. 打开 `/admin`
4. 校验系统状态、告警、指标趋势、知识库配置、API Key 卡片
5. 通过 UI 创建知识库
6. 通过 UI 删除知识库（自动确认对话框）

失败时截图到容器 `/tmp/kbqa-ui-failure.png`。

凭据默认使用本地 smoke 账号，可用 `E2E_USERNAME` / `E2E_PASSWORD` 覆盖：

```bash
docker exec -e E2E_USERNAME=admin -e E2E_PASSWORD=*** kbqa-worker pnpm e2e:ui
```

## SPA 路由修复

之前 `/login`、`/admin` 等路径会被 Nuxt 渲染器接管，返回 API 占位页。

现在：

- `server/utils/spa.ts` 统一读取前端 `index.html`
- 显式增加 `/login`、`/register`、`/chat`、`/admin` 服务端路由
- catch-all 只处理未知无扩展名路径
- `/api`、`/_nuxt`、`/assets` 与静态资源扩展名仍正确 404

## 验证

- `pnpm -r typecheck` 通过
- `pnpm test`：28 tests passed
- `pnpm e2e`：13/13
- `pnpm e2e:ui`：10/10
- 页面登录、管理端、Toast、KB 创建/删除均通过真实浏览器验证
