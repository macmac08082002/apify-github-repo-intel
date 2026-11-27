import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { extractGitHubRepoIntel, parseRepoInput } from "./extractor.js";

export const MAX_REPOS_PER_RUN = 50;

const DEFAULT_PREFILL_REPOS = [
  "macmac08082002/vektorscan-mcp",
  "honojs/hono",
  "apify/crawlee",
];

/**
 * Bounded concurrency async mapper.
 */
async function mapWithConcurrency(items, concurrency, worker) {
  const results = new Array(items.length);
  let cursor = 0;

  async function runWorker() {
    while (true) {
      const idx = cursor++;
      if (idx >= items.length) return;
      results[idx] = await worker(items[idx], idx);
    }
  }

  const workers = Array.from(
    { length: Math.max(1, Math.min(concurrency, items.length)) },
    () => runWorker(),
  );
  await Promise.all(workers);
  return results;
}

/**
 * Core actor pipeline. Runs identically on Apify Cloud or standalone Node.js 20.
 */
export async function runGitHubRepoIntel(rawInput = {}, hooks = {}) {
  const log = hooks.log ?? console;
  const onRecord = hooks.onRecord ?? (async () => {});

  const input = rawInput && typeof rawInput === "object" ? rawInput : {};
  const includeLatestRelease = input.includeLatestRelease !== false;
  const includeLanguages = input.includeLanguages !== false;
  const githubToken =
    typeof input.githubToken === "string" && input.githubToken.trim().length > 0
      ? input.githubToken.trim()
      : (process.env.GITHUB_TOKEN || "").trim();
  const timeoutMs = Math.max(
    1000,
    Math.min(60000, Number.parseInt(String(input.timeoutMs ?? 15000), 10) || 15000),
  );
  const concurrency = Math.max(
    1,
    Math.min(10, Number.parseInt(String(input.concurrency ?? 3), 10) || 3),
  );

  const rawRepos = Array.isArray(input.repositories) ? input.repositories : [];
  const queue = [];
  const seenNormalized = new Set();

  const enqueue = (item) => {
    if (queue.length >= MAX_REPOS_PER_RUN) return;
    const parsed = parseRepoInput(item);
    if (parsed) {
      const dedupeKey = parsed.fullName.toLowerCase();
      if (seenNormalized.has(dedupeKey)) return;
      seenNormalized.add(dedupeKey);
      queue.push(parsed.fullName);
    } else if (typeof item === "string" && item.trim()) {
      queue.push(item.trim());
    }
  };

  for (const item of rawRepos) {
    enqueue(item);
  }

  if (queue.length === 0) {
    log.info(
      "[GitHubRepoIntel] No repositories provided in input; falling back to default public repositories.",
    );
    for (const defRepo of DEFAULT_PREFILL_REPOS) {
      enqueue(defRepo);
    }
  }

  log.info(
    `[GitHubRepoIntel] Analyzing ${queue.length} GitHub repository(ies) (includeLatestRelease=${includeLatestRelease}, includeLanguages=${includeLanguages}, auth=${githubToken ? "token" : "public"}, timeoutMs=${timeoutMs}, concurrency=${concurrency})...`,
  );

  const startedAt = new Date().toISOString();
  const records = await mapWithConcurrency(queue, concurrency, async (repoSlug) => {
    const record = await extractGitHubRepoIntel(repoSlug, {
      includeLatestRelease,
      includeLanguages,
      githubToken,
      timeoutMs,
    });
    await onRecord(record);
    return record;
  });

  const finishedAt = new Date().toISOString();
  const succeeded = records.filter((r) => r.httpStatus === 200 && !r.error).length;
  const totalStars = records.reduce((sum, r) => sum + (r.stars || 0), 0);
  const totalEmailsFound = records.reduce((sum, r) => sum + (r.extractedEmails?.length || 0), 0);
  const avgHealthScore =
    succeeded > 0
      ? Math.round(
          (records
            .filter((r) => r.httpStatus === 200 && !r.error)
            .reduce((sum, r) => sum + (r.healthScore || 0), 0) /
            succeeded) *
            10,
        ) / 10
      : 0;

  const summary = {
    actor: "vektor-github-repo-intel",
    startedAt,
    finishedAt,
    totalRepositories: records.length,
    succeeded,
    failed: records.length - succeeded,
    totalStars,
    avgHealthScore,
    totalEmailsFound,
    includeLatestRelease,
    includeLanguages,
    authenticated: Boolean(githubToken),
    timeoutMs,
  };

  return { summary, records };
}

function parseCliArgs(argv) {
  const args = { inputPath: null, outputPath: null, standalone: false };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "--input" && argv[i + 1]) {
      args.inputPath = argv[++i];
    } else if (token === "--output" && argv[i + 1]) {
      args.outputPath = argv[++i];
    } else if (token === "--standalone") {
      args.standalone = true;
    }
  }
  return args;
}

async function tryLoadApifySdk() {
  try {
    const mod = await import("apify");
    if (!mod.Actor) return null;
    return {
      Actor: mod.Actor,
      log: mod.log ?? console,
    };
  } catch {
    return null;
  }
}

async function main() {
  const cli = parseCliArgs(process.argv.slice(2));
  const sdk = cli.standalone ? null : await tryLoadApifySdk();

  if (sdk) {
    const { Actor, log } = sdk;
    await Actor.init();
    try {
      let input = await Actor.getInput();
      if (!input && cli.inputPath) {
        const raw = await fs.readFile(path.resolve(cli.inputPath), "utf8");
        input = JSON.parse(raw);
      } else if (!input && process.env.LOCAL_INPUT_JSON) {
        input = JSON.parse(process.env.LOCAL_INPUT_JSON);
      }

      const { summary, records } = await runGitHubRepoIntel(input ?? {}, {
        log,
        onRecord: async (record) => {
          await Actor.pushData(record);
          // Apify Store Pay-Per-Event (PPE) hook
          if (typeof Actor.charge === "function" && Actor.isAtHome()) {
            try {
              await Actor.charge({ eventName: "repo-analyzed", count: 1 });
            } catch (chargeErr) {
              log.debug(
                `PPE charge skipped: ${chargeErr instanceof Error ? chargeErr.message : String(chargeErr)}`,
              );
            }
          }
        },
      });

      await Actor.setValue("OUTPUT", summary);

      const outputPath = cli.outputPath ?? process.env.LOCAL_OUTPUT_PATH;
      if (outputPath) {
        await fs.writeFile(
          path.resolve(outputPath),
          JSON.stringify({ summary, items: records }, null, 2),
          "utf8",
        );
      }

      log.info(
        `[GitHubRepoIntel] Finished ${summary.totalRepositories} repo(s): succeeded=${summary.succeeded}, totalStars=${summary.totalStars}, avgHealthScore=${summary.avgHealthScore}, emails=${summary.totalEmailsFound}.`,
      );
      await Actor.exit();
    } catch (err) {
      log.error(
        `[GitHubRepoIntel] Fatal error: ${err instanceof Error ? err.message : String(err)}`,
      );
      await Actor.fail(err instanceof Error ? err.message : String(err));
    }
    return;
  }

  // Standalone local fallback when --standalone is passed or SDK is absent
  let input = {};
  if (cli.inputPath) {
    const raw = await fs.readFile(path.resolve(cli.inputPath), "utf8");
    input = JSON.parse(raw);
  } else if (process.env.LOCAL_INPUT_JSON) {
    input = JSON.parse(process.env.LOCAL_INPUT_JSON);
  }

  const { summary, records } = await runGitHubRepoIntel(input, { log: console });
  const payload = { summary, items: records };

  const outputPath = cli.outputPath ?? process.env.LOCAL_OUTPUT_PATH;
  if (outputPath) {
    await fs.writeFile(
      path.resolve(outputPath),
      JSON.stringify(payload, null, 2),
      "utf8",
    );
    console.log(`[GitHubRepoIntel] Wrote ${records.length} repo record(s) to ${outputPath}`);
  } else {
    console.log(JSON.stringify(payload, null, 2));
  }
}

const isDirectExecution =
  process.argv[1] &&
  path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1]);

if (isDirectExecution) {
  main().catch((err) => {
    console.error("[GitHubRepoIntel] Unhandled error:", err);
    process.exit(1);
  });
}
