import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runGitHubRepoIntel } from "../src/main.js";
import {
  computeHealthScore,
  computeLanguagesBreakdown,
  extractEmailsFromText,
  isValidCleanEmail,
  parseRepoInput,
} from "../src/extractor.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");

function assert(cond, msg) {
  if (!cond) throw new Error(`Assertion failed: ${msg}`);
}

async function main() {
  // 1. Unit sanity checks on parsing, language math, health score, and email hygiene
  assert(parseRepoInput("honojs/hono")?.fullName === "honojs/hono", "slug parse failed");
  assert(
    parseRepoInput("https://github.com/apify/crawlee.git")?.fullName === "apify/crawlee",
    "HTTPS URL parse failed",
  );
  assert(
    parseRepoInput("https://github.com/macmac08082002/vektorscan-mcp/tree/main")?.fullName ===
      "macmac08082002/vektorscan-mcp",
    "Deep GitHub URL parse failed",
  );
  assert(parseRepoInput("not-a-repo") === null, "Invalid repo accepted");

  const langs = computeLanguagesBreakdown({ TypeScript: 750, JavaScript: 250 });
  assert(langs.TypeScript === 75 && langs.JavaScript === 25, "Language breakdown math failed");

  assert(isValidCleanEmail("founders@acme-dev.io") === true, "Valid email rejected");
  assert(isValidCleanEmail("badge@2x.png") === false, "Image asset accepted as email");
  assert(isValidCleanEmail("12345+user@users.noreply.github.com") === false, "GitHub noreply accepted");
  assert(extractEmailsFromText("Contact team@hono.dev or ignore img@2x.webp").includes("team@hono.dev"), "Email extraction failed");

  const healthy = computeHealthScore({
    isArchived: false,
    daysSinceLastPush: 2,
    license: "MIT",
    description: "Fast web framework",
    homepage: "https://hono.dev",
    hasReadme: true,
    topicsCount: 4,
    latestReleaseTag: "v4.0.0",
    stars: 20000,
  });
  assert(healthy === 100, `Expected max healthScore=100, got ${healthy}`);

  const archived = computeHealthScore({
    isArchived: true,
    daysSinceLastPush: 5,
    license: "MIT",
    description: "Legacy",
    homepage: "https://legacy.dev",
    hasReadme: true,
    topicsCount: 2,
    latestReleaseTag: "v1.0.0",
    stars: 500,
  });
  assert(archived <= 35, `Expected archived healthScore <= 35, got ${archived}`);

  // 2. Live HTTP extraction test against 3 real public GitHub repositories
  const targetRepos = [
    "macmac08082002/vektorscan-mcp",
    "https://github.com/honojs/hono",
    "apify/crawlee",
  ];

  const { summary, records } = await runGitHubRepoIntel({
    repositories: targetRepos,
    includeLatestRelease: true,
    includeLanguages: true,
    timeoutMs: 20000,
    concurrency: 3,
  });

  assert(records.length === 3, `Expected 3 repo records, got ${records.length}`);
  assert(summary.succeeded === 3, `Expected all 3 repos succeeded, got ${summary.succeeded}`);

  for (const rec of records) {
    assert(rec.httpStatus === 200, `Expected HTTP 200 for ${rec.fullName}, got ${rec.httpStatus} (error=${rec.error})`);
    assert(rec.error === null, `Unexpected error for ${rec.fullName}: ${rec.error}`);
    assert(typeof rec.fullName === "string" && rec.fullName.includes("/"), "Invalid fullName");
    assert(typeof rec.htmlUrl === "string" && rec.htmlUrl.startsWith("https://github.com/"), "Invalid htmlUrl");
    assert(typeof rec.owner === "string" && rec.owner.length > 0, "Missing owner");
    assert(rec.ownerType === "User" || rec.ownerType === "Organization", `Unexpected ownerType=${rec.ownerType}`);
    assert(Number.isInteger(rec.stars) && rec.stars >= 0, "Invalid stars");
    assert(Number.isInteger(rec.forks) && rec.forks >= 0, "Invalid forks");
    assert(Number.isInteger(rec.openIssues) && rec.openIssues >= 0, "Invalid openIssues");
    assert(Number.isInteger(rec.watchers) && rec.watchers >= 0, "Invalid watchers");
    assert(rec.languagesBreakdown && typeof rec.languagesBreakdown === "object", "Invalid languagesBreakdown");
    assert(Array.isArray(rec.topics), "topics must be array");
    assert(typeof rec.defaultBranch === "string" && rec.defaultBranch.length > 0, "Missing defaultBranch");
    assert(typeof rec.createdAt === "string" && rec.createdAt.length > 0, "Missing createdAt");
    assert(typeof rec.updatedAt === "string" && rec.updatedAt.length > 0, "Missing updatedAt");
    assert(typeof rec.pushedAt === "string" && rec.pushedAt.length > 0, "Missing pushedAt");
    assert(Number.isInteger(rec.daysSinceLastPush) && rec.daysSinceLastPush >= 0, "Invalid daysSinceLastPush");
    assert(typeof rec.isArchived === "boolean", "isArchived must be boolean");
    assert(Number.isInteger(rec.healthScore) && rec.healthScore >= 0 && rec.healthScore <= 100, "Invalid healthScore");
    assert(Array.isArray(rec.extractedEmails), "extractedEmails must be array");
  }

  // Verify live high-star repos return genuine non-zero metrics and releases
  const hono = records.find((r) => r.fullName.toLowerCase() === "honojs/hono");
  const crawlee = records.find((r) => r.fullName.toLowerCase() === "apify/crawlee");
  assert(hono && hono.stars > 1000 && hono.latestReleaseTag, "honojs/hono live metrics check failed");
  assert(crawlee && crawlee.stars > 1000 && crawlee.latestReleaseTag, "apify/crawlee live metrics check failed");

  const outPath = path.join(root, "test_output.json");
  await fs.writeFile(
    outPath,
    JSON.stringify({ summary, items: records }, null, 2),
    "utf8",
  );

  console.log(`PASS: Live GitHub extraction verified on ${records.length} repositories. Saved output to ${outPath}`);
  for (const rec of records) {
    console.log(
      ` - ${rec.fullName} | HTTP ${rec.httpStatus} | ${rec.responseTimeMs}ms | stars=${rec.stars} | forks=${rec.forks} | lang=${rec.primaryLanguage} | license=${rec.license} | release=${rec.latestReleaseTag} | health=${rec.healthScore}/100 | emails=${JSON.stringify(rec.extractedEmails)}`,
    );
  }
}

main().catch((err) => {
  console.error("LIVE TEST FAILED:", err);
  process.exit(1);
});
