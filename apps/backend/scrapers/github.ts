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

export async function scrapegithub(username: string): Promise<GitHubRepoSummary[]> {
  const headers: Record<string, string> = {
    "User-Agent": "AI-Technical-Interviewer",
    Accept: "application/vnd.github+json",
  };
  if (process.env.GITHUB_TOKEN?.trim()) {
    headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN.trim()}`;
  }

  try {
    const userRepos = await axios.get(
      `https://api.github.com/users/${encodeURIComponent(username)}/repos?sort=pushed&per_page=15`,
      { headers, timeout: 5500 }
    );

    if (Array.isArray(userRepos.data)) {
      const nonForks = userRepos.data.filter((r: any) => !r.fork);
      const source = nonForks.length > 0 ? nonForks : userRepos.data;
      const ranked = [...source].sort((a: any, b: any) => (b.stargazers_count || 0) - (a.stargazers_count || 0));

      return ranked.slice(0, 6).map((x: any) => ({
        description: x.description || "",
        name: x.name,
        fullname: x.full_name,
        starCount: x.stargazers_count || 0,
        language: x.language || "TypeScript",
        topics: Array.isArray(x.topics) ? x.topics.slice(0, 5) : [],
        updatedAt: x.pushed_at || x.updated_at || "",
      }));
    }
  } catch (err: any) {
    if (err?.response?.status === 404) {
      throw new GitHubUserNotFoundError(username);
    }
    console.warn("GitHub API fetch warning (continuing gracefully):", err?.message || err);
  }

  return [];
}
