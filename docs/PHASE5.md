# Phase 5：成员、API Key、审计、评测与 KB 配置

## 范围

Phase 5 补齐管理端协作和评估能力：

- KB 成员管理（owner/editor/viewer）
- 用户 API Key（Bearer 认证）
- 审计日志
- 评测集与 Hit@K
- 按 KB 覆盖重排 / 缓存 / 内容分析 / TopK

## 成员

接口：

```text
GET    /api/kbs/:id/members
POST   /api/kbs/:id/members            { username, role }
PATCH  /api/kbs/:id/members/:userId    { role }
DELETE /api/kbs/:id/members/:userId
```

- 只有 owner 能管理成员。
- 至少保留一个 owner，降级/移除最后一个 owner 会返回 409。
- 管理端「成员」卡片支持添加、改角色、移除。

## API Key

接口：

```text
GET    /api/api-keys
POST   /api/api-keys      { name, kbId?, scopes?, expiresInDays? }
DELETE /api/api-keys/:id
```

- Key 只返回一次，数据库存 SHA-256 hash。
- 支持 `Authorization: Bearer kbqa_...`。
- 校验 `revoked_at` / `expires_at`，并更新 `last_used_at`。
- 可绑定单个 KB，也可全局。

实测：创建 Key 后用 Bearer 调 `/api/kbs` 成功。

## 审计

`GET /api/admin/audit?limit=50&offset=0`

已记录：

- `kb.member.upsert`
- `kb.member.role`
- `kb.member.remove`
- `api_key.create` / `api_key.revoke`
- `kb.settings.update`
- `eval.case.create` / `eval.run`

日志包含用户、KB、detail、IP、时间。

## 评测

接口：

```text
GET    /api/kbs/:id/eval-cases
POST   /api/kbs/:id/eval-cases  { question, expectedUrl?, expectedTitle? }
DELETE /api/kbs/:id/eval-cases/:caseId
GET    /api/kbs/:id/eval-runs
POST   /api/kbs/:id/eval-runs   { k? }
```

`eval-runs` 对每个用例执行：

```text
embedding -> 向量 + BM25 -> RRF -> rerank -> topK
```

命中条件：topK 中出现预期 URL 或标题片段。  
结果保存 `eval_runs.detail`，管理端显示 Hit@K 和每条用例结果。

实测：1 条用例，Hit@5 = 1/1。

## 按 KB 配置

`PATCH /api/kbs/:id/settings`

支持：

```json
{
  "rerankEnabled": true,
  "cacheEnabled": true,
  "analysisEnabled": true,
  "topK": 6,
  "candidateLimit": 50
}
```

- 检索/对话读取 KB 设置覆盖全局 env。
- ingest 读取 `analysisEnabled` 决定是否调用 LLM 内容分析。
- 修改设置会 bump KB 版本，旧缓存失效。
- 管理端「知识库配置」卡片可编辑。

## 验证结果

1. 新用户注册并加入 KB 为 editor。
2. API Key 创建成功，Bearer 调 `/api/kbs` 通过。
3. KB 设置 PATCH 返回 `topK/cacheEnabled/rerankEnabled`。
4. 评测用例创建并运行，Hit@5=1/1。
5. 审计日志包含 `eval.run`、`eval.case.create`、`kb.settings.update`、`api_key.create`、`kb.member.upsert`。
6. 管理端新增成员、API Key、评测、审计、KB 配置卡片。
7. 全量 typecheck 和前端构建通过。
