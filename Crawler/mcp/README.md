# Internal MCP

Phase 1 提供带 Bearer 认证的 JSON-RPC 骨架，只绑定内网，不暴露公网。

Phase 2 接入：

- `crawl_start` / `crawl_status` / `crawl_cancel`
- Redis Streams 任务投递
- 审计与 service token 轮换

启动：`pnpm --filter @kbqa/mcp dev`（默认端口 3002）
