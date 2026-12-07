# KBQA Admin

KBQA 的独立管理后台，React + Vite，与聊天前端共用 chat-demo 的设计语言。

## 路由

- `/admin/kbs` 知识库
- `/admin/settings` 知识库配置
- `/admin/crawl` 爬取任务
- `/admin/docs` 文档与召回
- `/admin/eval` 评测
- `/admin/access` 成员与 API Key
- `/admin/system` 系统与告警
- `/admin/audit` 审计日志

## 开发

```bash
pnpm --filter @kbqa/admin dev
```

访问 `http://localhost:5174/admin/`，`/api` 代理到 `http://localhost:3000`。

## 构建

```bash
pnpm --filter @kbqa/admin build
```

产物在 `Frontend/admin/dist`，应用容器会复制到 `Backend/public/admin`，由后端按 `/admin/*` 路径提供。

## 权限

- 需要同源登录 Cookie。
- 非管理员会被重定向回聊天页。
- 所有写入操作仍由后端权限和 API Key scope 校验。
