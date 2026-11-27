# GitHub Repository & Ecosystem Intelligence Extractor (`vektor-github-repo-intel`)

Ultra-fast, **100% browserless** Apify Actor for Developer Intelligence, Venture Capital OSS Sourcing, Technical Recruiting, and DevTools GTM Enrichment. Built purely on native Node.js 20 `fetch` + Apify SDK v3 — zero headless Chromium overhead, minimal compute unit cost, and 100% live GitHub Public API + README data.

## Why Use This Actor?

- **100% Browserless Speed & Ultra-Low Cost:** Uses native Node.js 20 `fetch` against GitHub REST API and `raw.githubusercontent.com` (no Puppeteer/Playwright). Runs comfortably in 128 MB RAM.
- **Full Repository Telemetry & Ecosystem Signals:** Extracts `stars`, `forks`, `openIssues`, `watchers` (subscribers), `primaryLanguage`, percentage `languagesBreakdown`, SPDX `license`, `topics[]`, `defaultBranch`, `createdAt`, `updatedAt`, `pushedAt`, `daysSinceLastPush`, `isArchived`, `latestReleaseTag`, and `latestReleaseDate`.
- **Transparent 0–100 Health Score:** Deterministic scoring algorithm based on active (non-archived) status (20 pts), push recency (35 pts), open-source license (15 pts), documentation/metadata completeness (20 pts), and release/community traction (10 pts).
- **Maintainer & Project Email Discovery:** Scans repository descriptions, READMEs, and linked project homepages with strict spam, image-asset, and `noreply.github.com` filtering to return clean `extractedEmails[]`.
- **Optional GitHub Token Scaling:** Works out-of-the-box with zero configuration (60 req/hr unauthenticated) or accepts a secret `githubToken` (`isSecret: true`) to scale up to 5,000 req/hr.

## Input Schema Example

```json
{
  "repositories": [
    "macmac08082002/vektorscan-mcp",
    "https://github.com/honojs/hono",
    "apify/crawlee"
  ],
  "includeLatestRelease": true,
  "includeLanguages": true,
  "githubToken": "",
  "timeoutMs": 15000,
  "concurrency": 3
}
```

### Input Parameters

| Field | Type | Default | Description |
| --- | --- | --- | --- |
| `repositories` | `string[]` | *(required, max 50)* | List of GitHub `owner/repo` slugs or full GitHub URLs to analyze. |
| `includeLatestRelease` | `boolean` | `true` | Fetch the latest published release tag and publication date for each repo. |
| `includeLanguages` | `boolean` | `true` | Fetch language byte counts and compute percentage breakdown (`languagesBreakdown`). |
| `githubToken` | `string` (secret) | `""` | Optional GitHub Personal Access Token (`isSecret: true`) for up to 5,000 req/hr rate limit. |
| `timeoutMs` | `integer` | `15000` | Per-request HTTP timeout in milliseconds (`1000`–`60000`). |
| `concurrency` | `integer` | `3` | Maximum repositories processed concurrently (`1`–`10`). |

## Output Dataset Example

```json
{
  "fullName": "honojs/hono",
  "htmlUrl": "https://github.com/honojs/hono",
  "description": "Web framework built on Web Standards",
  "homepage": "https://hono.dev",
  "owner": "honojs",
  "ownerType": "Organization",
  "stars": 33120,
  "forks": 1507,
  "openIssues": 375,
  "watchers": 90,
  "primaryLanguage": "TypeScript",
  "languagesBreakdown": {
    "TypeScript": 99.91,
    "JavaScript": 0.05,
    "Shell": 0.04,
    "HTML": 0
  },
  "license": "MIT",
  "topics": [
    "aws-lambda",
    "bun",
    "cloudflare",
    "cloudflare-workers",
    "deno",
    "npm",
    "router",
    "typescript",
    "web-framework"
  ],
  "defaultBranch": "main",
  "createdAt": "2021-12-14T20:05:30Z",
  "updatedAt": "2026-11-27T16:21:13Z",
  "pushedAt": "2026-11-26T21:18:38Z",
  "daysSinceLastPush": 0,
  "isArchived": false,
  "latestReleaseTag": "v4.13.23",
  "latestReleaseDate": "2026-11-26T21:24:03Z",
  "healthScore": 100,
  "extractedEmails": [],
  "httpStatus": 200,
  "responseTimeMs": 335,
  "error": null,
  "extractedAt": "2026-11-27T16:33:34.189Z"
}
```

## Common Use Cases

1. **VC & Open-Source Deal Sourcing:** Screen batches of up to 50 GitHub repositories for star velocity, release cadence, license hygiene, and maintainer contact info.
2. **DevTools & SaaS Go-To-Market (GTM):** Enrich open-source lead lists with tech stack percentages (`languagesBreakdown`), organization vs. individual ownership (`ownerType`), and public maintainer emails.
3. **Technical Recruiting & Dependency Due Diligence:** Evaluate open-source project maintenance risk (`daysSinceLastPush`, `isArchived`, `healthScore`, `openIssues`, `latestReleaseTag`) in milliseconds.

## Local Development & Verification

```bash
npm install
npm run validate:schemas
npm test
```

Run in standalone local mode without Apify Cloud:

```bash
node src/main.js --standalone --output test_output.json
```

## Pricing Model

Built for Apify Store **Pay-Per-Event (PPE)** (`repo-analyzed` event per processed repository via `Actor.charge({ eventName: "repo-analyzed", count: 1 })`) with minimal compute unit overhead thanks to its 100% browserless native `fetch` architecture.

## License

MIT — Built by **VektorZero Labs**.
