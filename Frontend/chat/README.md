# KBQA Chat

KBQA 的聊天前端，基于 React + Rspack。

## 功能

- 会话侧栏：按今天 / 昨天 / 更早分组，支持新建、删除、重命名
- 流式对话、停止生成、分支切换
- Markdown 渲染：标题、列表、表格、代码块高亮、数学公式、Mermaid
- 来源引用与来源卡片
- 浅色 / 深色主题、桌面与移动端布局
- 本地会话持久化（IndexedDB）

## 开发

```bash
pnpm --filter @kbqa/chat dev
```

开发服务器默认 `http://localhost:8090`，`/api` 代理到 `http://localhost:3000`。

## 构建

```bash
pnpm --filter @kbqa/chat build
```

产物在 `Frontend/chat/dist`，由应用容器复制到 `Backend/public` 统一提供。

## API

前端通过 `__API_ORIGIN__`（默认 `/api`）访问后端：

- `POST /api/anthropic/v1/messages`：Anthropic 兼容流式接口，后端转换为 KBQA 检索问答
- `GET /api/models`：模型列表，用于兼容客户端探测
- 登录态使用同源 HttpOnly Cookie

## 目录

```text
src/
  app/           应用外壳、主题、视口
  components/    Sider、ChatInput、消息、Markdown、设置、来源卡片
  services/      API、会话存储、附件、主题、Markdown 渲染
  i18n/          中英文文案
```

## 许可

MIT，见仓库根目录 `LICENSE`。
