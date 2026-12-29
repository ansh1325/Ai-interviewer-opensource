import axios from "axios";
import type { GitHubRepoSummary } from "../ai";

export class GitHubUserNotFoundError extends Error {
  constructor(username: string) {
    super(`GitHub user '${username}' was not found. Please check the username and try again.`);
    this.name = "GitHubUserNotFoundError";
  }
}

export function extractGitHubUsername(input: string): string | null {
  const trimmed = (input || "").trim().replace(/\/+$/, "");
  if (!trimmed) return null;

  const cleanHandle = trimmed.replace(/^@/, "");
  if (/^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?$/.test(cleanHandle) && !trimmed.includes("/")) {
    return cleanHandle;
  }

  const match = trimmed.match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([a-zA-Z0-9-]+)(?:\/.*)?$/i);
  return match && match[1] ? match[1] : null;
}

function cleanReadmeExcerpt(raw: string): string {
  const noBadges = (raw || "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[!\[[^\]]*\]\([^)]*\)\]\([^)]*\)/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[#>*`_~|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return noBadges.slice(0, 750);
}

async function fetchRawFile(fullName: string, branch: string, filePath: string): Promise<string | null> {
  try {
    const url = `https://raw.githubusercontent.com/${fullName}/${encodeURIComponent(branch || "main")}/${filePath}`;
    const res = await axios.get<string>(url, {
      timeout: 2500,
      responseType: "text",
      transformResponse: [(data) => data],
    });
    if (res.status === 200 && typeof res.data === "string" && res.data.trim()) {
      return res.data;
    }
  } catch {
    // Missing file or non-default branch; skip cleanly
  }
  return null;
}

async function inspectRepoInternals(repo: any): Promise<{ readmeExcerpt: string; detectedStack: string[] }> {
  const fullName: string = repo.full_name;
  const branch: string = repo.default_branch || "main";
  const detectedStack = new Set<string>();
  if (repo.language) detectedStack.add(String(repo.language));
  if (Array.isArray(repo.topics)) {
    for (const t of repo.topics.slice(0, 4)) detectedStack.add(String(t));
  }

  const [readmeRaw, pkgRaw, reqRaw, pyprojRaw] = await Promise.all([
    fetchRawFile(fullName, branch, "README.md"),
    fetchRawFile(fullName, branch, "package.json"),
    fetchRawFile(fullName, branch, "requirements.txt"),
    fetchRawFile(fullName, branch, "pyproject.toml"),
  ]);

  if (pkgRaw) {
    try {
      const pkg = JSON.parse(pkgRaw);
      const deps = Object.keys({ ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) });
      for (const dep of deps.slice(0, 14)) {
        if (!dep.startsWith("@types/")) detectedStack.add(dep);
      }
    } catch {}
  }

  const pyText = `${reqRaw || ""}\n${pyprojRaw || ""}`;
  if (pyText.trim()) {
    const pyMatches = pyText.matchAll(/["']?([a-zA-Z0-9_-]{2,32})(?:\[[^\]]+\])?(?:[=<>!~]=|["',])/g);
    for (const m of pyMatches) {
      const pkgName = (m[1] || "").toLowerCase();
      if (["python", "requires", "name", "version", "description", "readme"].includes(pkgName)) continue;
      if (detectedStack.size < 14) detectedStack.add(pkgName);
    }
  }

  return {
    readmeExcerpt: readmeRaw ? cleanReadmeExcerpt(readmeRaw) : "",
    detectedStack: Array.from(detectedStack).slice(0, 10),
  };
}

export async function scrapegithub(username: string): Promise<{ repos: GitHubRepoSummary[]; bio: string }> {
  const headers: Record<string, string> = {
    "User-Agent": "AI-Technical-Interviewer",
    Accept: "application/vnd.github+json",
  };
  if (process.env.GITHUB_TOKEN?.trim()) {
    headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN.trim()}`;
  }

  let userBio = "";
  try {
    const [profileRes, reposRes] = await Promise.all([
      axios.get(`https://api.github.com/users/${encodeURIComponent(username)}`, { headers, timeout: 4500 }),
      axios.get(`https://api.github.com/users/${encodeURIComponent(username)}/repos?sort=pushed&per_page=15`, {
        headers,
        timeout: 5500,
      }),
    ]);

    userBio = (profileRes.data?.bio || "").trim();

    if (Array.isArray(reposRes.data)) {
      const nonForks = reposRes.data.filter((r: any) => !r.fork);
      const source = nonForks.length > 0 ? nonForks : reposRes.data;
      const ranked = [...source].sort((a: any, b: any) => (b.stargazers_count || 0) - (a.stargazers_count || 0));
      const topSix = ranked.slice(0, 6);

      // Deeply inspect top 3 repositories (README + manifest dependencies) without burning extra API quota
      const enriched = await Promise.all(
        topSix.map(async (x: any, idx: number): Promise<GitHubRepoSummary> => {
          const internals = idx < 3 ? await inspectRepoInternals(x) : { readmeExcerpt: "", detectedStack: [] };
          return {
            description: x.description || "",
            name: x.name,
            fullname: x.full_name,
            starCount: x.stargazers_count || 0,
            language: x.language || "TypeScript",
            topics: Array.isArray(x.topics) ? x.topics.slice(0, 5) : [],
            updatedAt: x.pushed_at || x.updated_at || "",
            detectedStack: internals.detectedStack,
            readmeExcerpt: internals.readmeExcerpt,
          };
        })
      );

      return { repos: enriched, bio: userBio };
    }
  } catch (err: any) {
    if (err?.response?.status === 404) {
      throw new GitHubUserNotFoundError(username);
    }
    console.warn("GitHub API fetch warning (continuing gracefully):", err?.message || err);
  }

  return { repos: [], bio: userBio };
}
