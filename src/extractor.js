const GITHUB_API_BASE = "https://api.github.com";
const USER_AGENT =
  "VektorZero-GitHubRepoIntel/0.1 (+https://github.com/macmac08082002/apify-github-repo-intel)";

const EMAIL_REGEX = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,24}\b/g;

const BLOCKED_EMAIL_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "svg",
  "webp",
  "ico",
  "bmp",
  "avif",
  "css",
  "js",
  "mjs",
  "cjs",
  "ts",
  "tsx",
  "jsx",
  "map",
  "woff",
  "woff2",
  "ttf",
  "eot",
  "mp4",
  "webm",
  "pdf",
  "zip",
  "tar",
  "gz",
]);

const BLOCKED_EMAIL_DOMAINS = new Set([
  "example.com",
  "example.org",
  "example.net",
  "test.com",
  "localhost",
  "domain.com",
  "yourdomain.com",
  "email.com",
  "users.noreply.github.com",
  "noreply.github.com",
  "sentry.io",
  "wixpress.com",
  "w3.org",
]);

const BLOCKED_LOCAL_PREFIXES = [
  "noreply",
  "no-reply",
  "donotreply",
  "do-not-reply",
  "mailer-daemon",
  "postmaster",
];

/**
 * Normalize an `owner/repo` slug or full GitHub URL into `{ owner, repo, fullName }`.
 */
export function parseRepoInput(raw) {
  if (typeof raw !== "string") return null;
  let cleaned = raw.trim();
  if (!cleaned) return null;

  // Strip surrounding angle brackets or quotes
  cleaned = cleaned.replace(/^[<"']+|[>"']+$/g, "").trim();

  // Handle git@github.com:owner/repo.git
  const sshMatch = cleaned.match(/^git@github\.com:([^/]+)\/([^/\s]+?)(?:\.git)?$/i);
  if (sshMatch) {
    const owner = sshMatch[1];
    const repo = sshMatch[2].replace(/\.git$/i, "");
    if (isValidGitHubSegment(owner) && isValidGitHubSegment(repo)) {
      return { owner, repo, fullName: `${owner}/${repo}` };
    }
    return null;
  }

  // Handle full or protocol-less GitHub URLs
  if (/^(?:https?:\/\/)?(?:www\.)?github\.com\//i.test(cleaned)) {
    const withProto = /^https?:\/\//i.test(cleaned) ? cleaned : `https://${cleaned}`;
    try {
      const parsed = new URL(withProto);
      const parts = parsed.pathname.split("/").filter(Boolean);
      if (parts.length >= 2) {
        const owner = parts[0];
        const repo = parts[1].replace(/\.git$/i, "");
        if (isValidGitHubSegment(owner) && isValidGitHubSegment(repo)) {
          return { owner, repo, fullName: `${owner}/${repo}` };
        }
      }
    } catch {
      return null;
    }
    return null;
  }

  // Handle bare `owner/repo`
  const slugParts = cleaned.replace(/^\/+|\/+$/g, "").split("/");
  if (slugParts.length === 2) {
    const owner = slugParts[0];
    const repo = slugParts[1].replace(/\.git$/i, "");
    if (isValidGitHubSegment(owner) && isValidGitHubSegment(repo)) {
      return { owner, repo, fullName: `${owner}/${repo}` };
    }
  }

  return null;
}

function isValidGitHubSegment(seg) {
  return typeof seg === "string" && seg.length > 0 && seg.length <= 100 && /^[A-Za-z0-9._-]+$/.test(seg);
}

/**
 * Filter out image/asset filenames, npm version specifiers, and placeholder/noreply addresses.
 */
export function isValidCleanEmail(candidate) {
  if (typeof candidate !== "string") return false;
  const email = candidate.trim().toLowerCase();
  if (email.length < 6 || email.length > 254) return false;

  const atIdx = email.indexOf("@");
  if (atIdx <= 0 || atIdx !== email.lastIndexOf("@")) return false;

  const local = email.slice(0, atIdx);
  const domain = email.slice(atIdx + 1);

  if (!local || !domain || !domain.includes(".")) return false;
  if (local.startsWith(".") || local.endsWith(".") || local.includes("..")) return false;
  if (domain.startsWith(".") || domain.endsWith(".") || domain.includes("..")) return false;

  // Reject image retina or semver artifacts like icon@2x.png or pkg@1.2.3
  if (/^\d+x\./.test(domain) || /^\d+\.\d+/.test(domain)) return false;

  const tld = domain.split(".").pop() || "";
  if (!/^[a-z]{2,24}$/.test(tld)) return false;
  if (BLOCKED_EMAIL_EXTENSIONS.has(tld)) return false;

  if (BLOCKED_EMAIL_DOMAINS.has(domain)) return false;
  for (const blocked of BLOCKED_EMAIL_DOMAINS) {
    if (domain.endsWith(`.${blocked}`)) return false;
  }

  for (const prefix of BLOCKED_LOCAL_PREFIXES) {
    if (local === prefix || local.startsWith(`${prefix}+`) || local.startsWith(`${prefix}.`)) {
      return false;
    }
  }

  // Reject hex-hash-looking local parts (e.g. sentry/tracking IDs)
  if (/^[a-f0-9]{24,}$/.test(local)) return false;

  return true;
}

/**
 * Extract deduplicated, clean emails from arbitrary text or HTML.
 */
export function extractEmailsFromText(text) {
  if (typeof text !== "string" || !text) return [];
  const matches = text.match(EMAIL_REGEX) || [];
  const unique = new Set();
  for (const raw of matches) {
    const cleaned = raw.trim().toLowerCase();
    if (isValidCleanEmail(cleaned)) {
      unique.add(cleaned);
    }
  }
  return Array.from(unique);
}

/**
 * Convert GitHub `/languages` byte counts into sorted percentage breakdown (0-100).
 */
export function computeLanguagesBreakdown(langBytes) {
  if (!langBytes || typeof langBytes !== "object") return {};
  const entries = Object.entries(langBytes).filter(
    ([, bytes]) => typeof bytes === "number" && Number.isFinite(bytes) && bytes > 0,
  );
  const totalBytes = entries.reduce((sum, [, b]) => sum + b, 0);
  if (totalBytes <= 0) return {};

  entries.sort((a, b) => b[1] - a[1]);
  const breakdown = {};
  for (const [lang, bytes] of entries) {
    breakdown[lang] = Math.round((bytes / totalBytes) * 10000) / 100;
  }
  return breakdown;
}

/**
 * Compute elapsed integer days since an ISO-8601 timestamp.
 */
export function computeDaysSince(isoTimestamp, nowMs = Date.now()) {
  if (!isoTimestamp || typeof isoTimestamp !== "string") return null;
  const ts = Date.parse(isoTimestamp);
  if (!Number.isFinite(ts)) return null;
  const diffMs = Math.max(0, nowMs - ts);
  return Math.floor(diffMs / 86_400_000);
}

/**
 * Transparent deterministic 0-100 repository health score.
 *
 * Breakdown:
 * - Active (non-archived): 20 pts
 * - Push recency (`daysSinceLastPush`): <=30d (35), <=90d (28), <=180d (20), <=365d (10), >365d (0)
 * - Open-source license: standard SPDX (15), NOASSERTION/custom (8), none (0)
 * - Docs & metadata completeness (20): description (+5), homepage (+5), README (+5), topics (+5)
 * - Release & traction signals (10): latestReleaseTag (+5), stars >= 10 (+5) or stars >= 1 (+3)
 * - Archived cap: max 35 pts if archived.
 */
export function computeHealthScore({
  isArchived = false,
  daysSinceLastPush = null,
  license = null,
  description = null,
  homepage = null,
  hasReadme = false,
  topicsCount = 0,
  latestReleaseTag = null,
  stars = 0,
} = {}) {
  let score = 0;

  if (!isArchived) {
    score += 20;
  }

  if (typeof daysSinceLastPush === "number" && Number.isFinite(daysSinceLastPush)) {
    if (daysSinceLastPush <= 30) score += 35;
    else if (daysSinceLastPush <= 90) score += 28;
    else if (daysSinceLastPush <= 180) score += 20;
    else if (daysSinceLastPush <= 365) score += 10;
  }

  if (typeof license === "string" && license.trim().length > 0) {
    score += license.trim().toUpperCase() === "NOASSERTION" ? 8 : 15;
  }

  if (typeof description === "string" && description.trim().length > 0) {
    score += 5;
  }
  if (typeof homepage === "string" && homepage.trim().length > 0) {
    score += 5;
  }
  if (hasReadme) {
    score += 5;
  }
  if (typeof topicsCount === "number" && topicsCount > 0) {
    score += 5;
  }

  if (typeof latestReleaseTag === "string" && latestReleaseTag.trim().length > 0) {
    score += 5;
  }
  if (typeof stars === "number" && stars >= 10) {
    score += 5;
  } else if (typeof stars === "number" && stars >= 1) {
    score += 3;
  }

  if (isArchived) {
    score = Math.min(score, 35);
  }

  return Math.max(0, Math.min(100, Math.round(score)));
}

function buildGitHubHeaders(githubToken) {
  const headers = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": USER_AGENT,
  };
  if (typeof githubToken === "string" && githubToken.trim().length > 0) {
    headers.Authorization = `Bearer ${githubToken.trim()}`;
  }
  return headers;
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal,
      redirect: "follow",
    });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchReadmeRaw(owner, repo, defaultBranch, timeoutMs) {
  const branch = defaultBranch || "main";
  const candidates = [
    `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(branch)}/README.md`,
    `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(branch)}/readme.md`,
  ];

  for (const url of candidates) {
    try {
      const resp = await fetchWithTimeout(
        url,
        { headers: { "User-Agent": USER_AGENT } },
        Math.min(timeoutMs, 8000),
      );
      if (resp.ok) {
        const text = await resp.text();
        return text.slice(0, 200_000);
      }
    } catch {
      // Non-fatal fallback
    }
  }
  return "";
}

async function fetchHomepageSnippet(homepageUrl, timeoutMs) {
  if (typeof homepageUrl !== "string" || !homepageUrl.trim()) return "";
  let target = homepageUrl.trim();
  if (!/^https?:\/\//i.test(target)) {
    target = `https://${target}`;
  }
  try {
    const parsed = new URL(target);
    if (!["http:", "https:"].includes(parsed.protocol)) return "";
    if (parsed.hostname.toLowerCase().endsWith("github.com")) return "";

    const resp = await fetchWithTimeout(
      parsed.toString(),
      {
        headers: {
          "User-Agent": USER_AGENT,
          Accept: "text/html,text/plain;q=0.9,*/*;q=0.1",
        },
      },
      Math.min(timeoutMs, 6000),
    );
    if (!resp.ok) return "";
    const contentType = (resp.headers.get("content-type") || "").toLowerCase();
    if (!contentType.includes("text/html") && !contentType.includes("text/plain")) return "";
    const text = await resp.text();
    return text.slice(0, 150_000);
  } catch {
    return "";
  }
}

function normalizeHomepage(rawHomepage) {
  if (typeof rawHomepage !== "string") return null;
  const trimmed = rawHomepage.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Extract full live repository intelligence for a single GitHub repo via native fetch.
 */
export async function extractGitHubRepoIntel(repoInput, options = {}) {
  const startedMs = Date.now();
  const {
    includeLatestRelease = true,
    includeLanguages = true,
    githubToken = "",
    timeoutMs = 15000,
  } = options;

  const parsed = parseRepoInput(repoInput);
  if (!parsed) {
    return {
      fullName: String(repoInput ?? "").trim(),
      htmlUrl: "",
      description: null,
      homepage: null,
      owner: "",
      ownerType: null,
      stars: 0,
      forks: 0,
      openIssues: 0,
      watchers: 0,
      primaryLanguage: null,
      languagesBreakdown: {},
      license: null,
      topics: [],
      defaultBranch: null,
      createdAt: null,
      updatedAt: null,
      pushedAt: null,
      daysSinceLastPush: null,
      isArchived: false,
      latestReleaseTag: null,
      latestReleaseDate: null,
      healthScore: 0,
      extractedEmails: [],
      httpStatus: null,
      responseTimeMs: Date.now() - startedMs,
      error: `Invalid GitHub repository identifier: "${String(repoInput ?? "")}"`,
      extractedAt: new Date().toISOString(),
    };
  }

  const { owner, repo, fullName } = parsed;
  const headers = buildGitHubHeaders(githubToken);
  const repoApiUrl = `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;

  try {
    const repoResp = await fetchWithTimeout(repoApiUrl, { headers }, timeoutMs);
    const httpStatus = repoResp.status;

    if (!repoResp.ok) {
      let apiMsg = `GitHub API returned HTTP ${httpStatus}`;
      try {
        const errBody = await repoResp.json();
        if (errBody && typeof errBody.message === "string") {
          apiMsg = `GitHub API HTTP ${httpStatus}: ${errBody.message}`;
        }
      } catch {
        // Ignore JSON parse errors on error response
      }
      return {
        fullName,
        htmlUrl: `https://github.com/${fullName}`,
        description: null,
        homepage: null,
        owner,
        ownerType: null,
        stars: 0,
        forks: 0,
        openIssues: 0,
        watchers: 0,
        primaryLanguage: null,
        languagesBreakdown: {},
        license: null,
        topics: [],
        defaultBranch: null,
        createdAt: null,
        updatedAt: null,
        pushedAt: null,
        daysSinceLastPush: null,
        isArchived: false,
        latestReleaseTag: null,
        latestReleaseDate: null,
        healthScore: 0,
        extractedEmails: [],
        httpStatus,
        responseTimeMs: Date.now() - startedMs,
        error: apiMsg,
        extractedAt: new Date().toISOString(),
      };
    }

    const repoData = await repoResp.json();
    const canonicalFullName = repoData.full_name || fullName;
    const canonicalOwner = repoData.owner?.login || owner;
    const canonicalRepo = repoData.name || repo;
    const defaultBranch = repoData.default_branch || "main";
    const homepage = normalizeHomepage(repoData.homepage);
    const description =
      typeof repoData.description === "string" && repoData.description.trim()
        ? repoData.description.trim()
        : null;

    // Fetch languages, latest release, README, and homepage snippet in parallel
    const [languagesBreakdown, latestRelease, readmeText, homepageText] = await Promise.all([
      includeLanguages
        ? (async () => {
            try {
              const langResp = await fetchWithTimeout(
                `${GITHUB_API_BASE}/repos/${encodeURIComponent(canonicalOwner)}/${encodeURIComponent(canonicalRepo)}/languages`,
                { headers },
                timeoutMs,
              );
              if (langResp.ok) {
                const rawLangs = await langResp.json();
                return computeLanguagesBreakdown(rawLangs);
              }
            } catch {
              // Non-fatal
            }
            return {};
          })()
        : Promise.resolve({}),

      includeLatestRelease
        ? (async () => {
            try {
              const relResp = await fetchWithTimeout(
                `${GITHUB_API_BASE}/repos/${encodeURIComponent(canonicalOwner)}/${encodeURIComponent(canonicalRepo)}/releases/latest`,
                { headers },
                timeoutMs,
              );
              if (relResp.ok) {
                const relData = await relResp.json();
                return {
                  tag: typeof relData.tag_name === "string" ? relData.tag_name : null,
                  date:
                    typeof relData.published_at === "string"
                      ? relData.published_at
                      : typeof relData.created_at === "string"
                        ? relData.created_at
                        : null,
                };
              }
            } catch {
              // 404 (no releases) or transient timeout is non-fatal
            }
            return { tag: null, date: null };
          })()
        : Promise.resolve({ tag: null, date: null }),

      fetchReadmeRaw(canonicalOwner, canonicalRepo, defaultBranch, timeoutMs),
      homepage ? fetchHomepageSnippet(homepage, timeoutMs) : Promise.resolve(""),
    ]);

    const licenseSpdx =
      repoData.license && typeof repoData.license === "object"
        ? repoData.license.spdx_id || repoData.license.name || null
        : null;
    const topics = Array.isArray(repoData.topics)
      ? repoData.topics.filter((t) => typeof t === "string" && t.trim().length > 0)
      : [];

    const stars = Number.isInteger(repoData.stargazers_count) ? repoData.stargazers_count : 0;
    const forks = Number.isInteger(repoData.forks_count) ? repoData.forks_count : 0;
    const openIssues = Number.isInteger(repoData.open_issues_count)
      ? repoData.open_issues_count
      : 0;
    const watchers = Number.isInteger(repoData.subscribers_count)
      ? repoData.subscribers_count
      : Number.isInteger(repoData.watchers_count)
        ? repoData.watchers_count
        : 0;

    const pushedAt = typeof repoData.pushed_at === "string" ? repoData.pushed_at : null;
    const daysSinceLastPush = computeDaysSince(pushedAt);
    const isArchived = Boolean(repoData.archived);
    const hasReadme = typeof readmeText === "string" && readmeText.trim().length >= 50;

    const healthScore = computeHealthScore({
      isArchived,
      daysSinceLastPush,
      license: licenseSpdx,
      description,
      homepage,
      hasReadme,
      topicsCount: topics.length,
      latestReleaseTag: latestRelease.tag,
      stars,
    });

    const combinedTextForEmails = [description || "", homepage || "", readmeText || "", homepageText || ""].join(
      "\n",
    );
    const extractedEmails = extractEmailsFromText(combinedTextForEmails);

    return {
      fullName: canonicalFullName,
      htmlUrl: repoData.html_url || `https://github.com/${canonicalFullName}`,
      description,
      homepage,
      owner: canonicalOwner,
      ownerType: typeof repoData.owner?.type === "string" ? repoData.owner.type : null,
      stars,
      forks,
      openIssues,
      watchers,
      primaryLanguage: typeof repoData.language === "string" ? repoData.language : null,
      languagesBreakdown,
      license: licenseSpdx,
      topics,
      defaultBranch,
      createdAt: typeof repoData.created_at === "string" ? repoData.created_at : null,
      updatedAt: typeof repoData.updated_at === "string" ? repoData.updated_at : null,
      pushedAt,
      daysSinceLastPush,
      isArchived,
      latestReleaseTag: latestRelease.tag,
      latestReleaseDate: latestRelease.date,
      healthScore,
      extractedEmails,
      httpStatus,
      responseTimeMs: Date.now() - startedMs,
      error: null,
      extractedAt: new Date().toISOString(),
    };
  } catch (err) {
    const message =
      err instanceof Error
        ? err.name === "AbortError"
          ? `Request timed out after ${timeoutMs}ms`
          : err.message
        : String(err);

    return {
      fullName,
      htmlUrl: `https://github.com/${fullName}`,
      description: null,
      homepage: null,
      owner,
      ownerType: null,
      stars: 0,
      forks: 0,
      openIssues: 0,
      watchers: 0,
      primaryLanguage: null,
      languagesBreakdown: {},
      license: null,
      topics: [],
      defaultBranch: null,
      createdAt: null,
      updatedAt: null,
      pushedAt: null,
      daysSinceLastPush: null,
      isArchived: false,
      latestReleaseTag: null,
      latestReleaseDate: null,
      healthScore: 0,
      extractedEmails: [],
      httpStatus: null,
      responseTimeMs: Date.now() - startedMs,
      error: message,
      extractedAt: new Date().toISOString(),
    };
  }
}
