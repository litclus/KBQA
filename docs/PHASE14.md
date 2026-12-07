# Phase 14：React 前端与独立管理后台

## 目标

- 聊天前端直接基于 chat-demo 的 React 实现，不再用 Vue 重写。
- 管理后台独立为 `/admin` React 应用，使用同一套设计语言和固定侧栏。
- 保留 KBQA 的登录、知识库选择、检索问答和来源引用。

## 目录

```text
Frontend/chat/    React 18 + Rspack 聊天前端
Frontend/admin/  React 18 + Vite 管理后台
```

## 路由

- `/login`：React 登录页
- `/`：聊天
- `/admin`：重定向到 `/admin/kbs`
- `/admin/kbs|settings|crawl|docs|eval|access|system|audit`：独立后台页面

两个前端都由 App 容器构建并通过 `Backend/public` / `Backend/public/admin` 提供。

## 聊天接口适配

聊天前端使用 Anthropic 兼容协议：

```http
POST /api/anthropic/v1/messages
```

后端适配层：

- 从 Cookie 恢复用户。
- 从 `x-kbqa-kb` 读取当前知识库，缺省用第一个可访问 KB。
- 取最后一条 user 消息，前 6 条对话拼成历史上下文。
- 调用内部 `/api/kbs/{id}/chat` SSE。
- 转换为 `message_start` / `content_block_delta` / `citations_delta` / `message_stop`。
- KBQA 来源映射为 citations，交给 chat-demo 的 Markdown/引用组件渲染。

`GET /api/models` 用于兼容客户端的模型探测。

## 前端能力

聊天：

- chat-demo 的完整输入框、自动增高、IME、深浅主题
- Markdown、表格、代码高亮、公式、Mermaid
- 用户气泡、助手正文、来源引用、复制/重试/朗读/分支
- 会话侧栏按今天/昨天/更早分组
- 知识库选择器
- 管理后台入口（仅管理员）

后台：

- 独立 React Router，嵌套路由，固定侧栏
- 知识库、配置、爬取、文档与召回、评测、成员/API Key、系统/告警、审计
- 与聊天前端共用 `theme.css` token 和交互风格

## 验证

- `pnpm --filter @kbqa/chat typecheck` / build
- `pnpm --filter @kbqa/admin typecheck` / build
- 登录后 `/` 显示 chat-demo 聊天界面
- `/admin/*` 各路由标题和侧栏正确，无浏览器错误
- 聊天发送后返回 Markdown 回答与 `[1]` 引用
- API E2E 14/14，UI E2E 11/11
