# Crawler worker layout

| Directory | Responsibility |
| --- | --- |
| `shared/` | Process-wide primitives: environment, Postgres pools, Redis events, crawl state, shared types |
| `crawl/` | Browser crawl loop, page input handling, crawl rules |
| `ingest/` | Document parsing, sectionization, chunking, embeddings and section analysis |
| `index.ts` | Crawl queue consumer (Redis Streams) |
| `ingest.ts` | Ingest queue consumer (Redis Streams) |

Dependency direction: entries -> `crawl` / `ingest` -> `shared`. `shared` never imports the consumers.
