# Crawler worker

Phase 1 只放进程骨架和依赖清单。Phase 2 在这里接：

- Redis Streams `kbqa:crawl:jobs` 消费与 ACK
- Playwright 导航、截图、链接发现
- 登录/图形验证码通过 WS 回传，等待用户输入
- PDF/Word 文档发现、下载、入解析队列
- 增量更新：页面 hash / section hash

启动：`pnpm --filter @kbqa/crawler dev`
