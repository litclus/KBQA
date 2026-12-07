# Phase 13：跨知识库检索与前端路由拆分

## 跨知识库检索

新增：

```http
POST /api/search
Content-Type: application/json

{ "query": "安装步骤", "kbIds": ["..."], "limit": 10 }
```

- 只检索当前用户可访问的 KB；管理员可访问全部活跃 KB。
- `kbIds` 可选，用于限定范围；不传则检索全部可访问 KB。
- API Key 需要 `kb:read` / `kb:write` / `kb:admin` / `*` 之一。
- 单次查询只做一次 embedding。
- 各 KB 并行执行 `searchKb`，保留各自的章节、URL、页码和分数。
- 合并后按分数排序、去重，再做一次全局 rerank。
- 全局 rerank 候选数由 `GLOBAL_RERANK_CANDIDATES` 控制（默认 40）。
- 返回结果带 `kbId`、`kbName`，便于前端标识来源。

响应：

```json
{
  "query": "安装步骤",
  "elapsedMs": 120,
  "candidates": 42,
  "kbs": [{ "id": "...", "name": "产品文档" }],
  "hits": [
    {
      "chunkId": "...",
      "kbId": "...",
      "kbName": "产品文档",
      "title": "...",
      "path": "...",
      "content": "...",
      "score": 0.82
    }
  ]
}
```

前端“召回调试”新增“跨全部知识库”开关，开启后调用 `/api/search`，结果中显示来源 KB。

## 前端路由级拆分

`Frontend/web/src/router.ts` 从静态导入改为按路由懒加载：

- `Login.vue`
- `Register.vue`
- `Chat.vue`
- `Admin.vue`

构建产物自动拆分为独立 chunk：

| chunk | 大小 |
|---|---|
| `Login-*.js` | ~1.6 KB |
| `Register-*.js` | ~2.8 KB |
| `Chat-*.js` | ~7.3 KB |
| `Admin-*.js` | ~56 KB |
| `index-*.js` | ~106 KB |

首屏只加载入口、登录或聊天所需代码，管理端大组件在进入 `/admin` 时再加载。

## 验证

- `pnpm -r typecheck` 通过
- `pnpm test`：28 tests passed
- `pnpm e2e`：14/14（新增全局检索检查）
- `pnpm e2e:ui`：11/11（新增跨库开关检查）
- 实测 `/api/search` 返回带 `kbId` / `kbName` 的命中结果
- 构建产物确认 Login / Register / Chat / Admin 独立 chunk
