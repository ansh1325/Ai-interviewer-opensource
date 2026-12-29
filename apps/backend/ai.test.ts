import { describe, expect, test } from "bun:test";
import { buildRepoAwareFallbackFollowUp, buildRepoAwareFallbackOpening, generateInterviewTurn, type SessionContext } from "./ai";
import { calculateResult } from "./result";
import { extractGitHubUsername } from "./scrapers/github";

describe("AI Interviewer backend hardening", () => {
  test("extractGitHubUsername accepts handles and full URLs", () => {
    expect(extractGitHubUsername("ansh1325")).toBe("ansh1325");
    expect(extractGitHubUsername("@ansh1325")).toBe("ansh1325");
    expect(extractGitHubUsername("https://github.com/ansh1325/")).toBe("ansh1325");
    expect(extractGitHubUsername("https://github.com/ansh1325/RAG-AI-AGENT")).toBe("ansh1325");
    expect(extractGitHubUsername("not valid url/foo/bar")).toBeNull();
  });

  test("calculateResult returns honest 0 score when candidate sent 0 answers", async () => {
    const res = await calculateResult([
      { type: "Assistant", message: "Tell me about your architecture." },
    ]);
    expect(res.score).toBe(0);
    expect(res.feedback).toContain("No candidate");
  });

  test("buildRepoAwareFallbackOpening references scraped candidate repo instead of generic template", () => {
    const opening = buildRepoAwareFallbackOpening([
      {
        name: "OutboundOS",
        fullname: "ansh1325/OutboundOS",
        description: "Multi-inbox outreach engine with SQLite WAL mode",
        language: "Python",
        detectedStack: ["FastAPI", "SQLite", "asyncio"],
        starCount: 12,
      },
    ]);
    expect(opening).toContain("OutboundOS");
    expect(opening).toContain("FastAPI");
  });

  test("fallback follow-ups adapt cleanly to distinct user answers and never repeat themselves", () => {
    const repos = [
      {
        name: "RAG-AI-AGENT",
        fullname: "ansh1325/RAG-AI-AGENT",
        description: "Session-isolated RAG pipeline",
        language: "Python",
        detectedStack: ["FastAPI", "Qdrant"],
        starCount: 5,
      },
      {
        name: "stream",
        fullname: "ansh1325/stream",
        description: "WebRTC video platform",
        language: "JavaScript",
        detectedStack: ["React", "Express", "JWT"],
        starCount: 4,
      },
    ];

    const q1 = buildRepoAwareFallbackFollowUp(
      repos,
      "We implemented Redis caching with Lua scripts for rate limiting.",
      1,
      []
    );
    const q2 = buildRepoAwareFallbackFollowUp(
      repos,
      "For authentication we sign httpOnly JWT cookies across MongoDB sessions.",
      2,
      [q1]
    );
    expect(q1.toLowerCase()).toContain("redis");
    expect(q2.toLowerCase()).toContain("jwt");
    expect(q1).not.toEqual(q2);
  });

  test("generateInterviewTurn works deterministically even with zero API keys", async () => {
    const origGroq = process.env.GROQ_API_KEY;
    const origGem = process.env.GEMINI_API_KEY;
    const origOr = process.env.OPENROUTER_API_KEY;
    const origGh = process.env.GITHUB_TOKEN;
    delete process.env.GROQ_API_KEY;
    delete process.env.GEMINI_API_KEY;
    delete process.env.OPENROUTER_API_KEY;
    delete process.env.GITHUB_TOKEN;

    try {
      const ctx: SessionContext = {
        username: "ansh1325",
        track: "ai-ml",
        difficulty: "senior",
        customContext: "RAG Engineer role",
        repos: [
          {
            name: "RAG-AI-AGENT",
            fullname: "ansh1325/RAG-AI-AGENT",
            description: "Session-isolated RAG pipeline",
            language: "Python",
            detectedStack: ["Qdrant", "pypdf"],
            starCount: 5,
          },
        ],
      };
      const turn = await generateInterviewTurn({
        ctx,
        history: [{ type: "Assistant", message: "Walk me through RAG-AI-AGENT." }],
        latestAnswer: "We enforce per-session Qdrant payload filtering so documents never leak across users.",
        answerCount: 1,
      });
      expect(turn.text.length).toBeGreaterThan(30);
      expect(turn.text).toContain("?");
    } finally {
      if (origGroq) process.env.GROQ_API_KEY = origGroq;
      if (origGem) process.env.GEMINI_API_KEY = origGem;
      if (origOr) process.env.OPENROUTER_API_KEY = origOr;
      if (origGh) process.env.GITHUB_TOKEN = origGh;
    }
  });
});
