import { describe, expect, test } from "bun:test";
import { buildRepoAwareFallbackOpening, generateInterviewTurn } from "./ai";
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
        starCount: 12,
      },
    ]);
    expect(opening).toContain("OutboundOS");
    expect(opening).toContain("Python");
  });

  test("generateInterviewTurn works deterministically even with zero API keys", async () => {
    const origGroq = process.env.GROQ_API_KEY;
    const origGem = process.env.GEMINI_API_KEY;
    const origOr = process.env.OPENROUTER_API_KEY;
    delete process.env.GROQ_API_KEY;
    delete process.env.GEMINI_API_KEY;
    delete process.env.OPENROUTER_API_KEY;

    try {
      const turn = await generateInterviewTurn({
        repos: [
          {
            name: "RAG-AI-AGENT",
            fullname: "ansh1325/RAG-AI-AGENT",
            description: "Session-isolated RAG pipeline",
            language: "Python",
            starCount: 5,
          },
        ],
        history: [{ type: "Assistant", message: "Walk me through RAG-AI-AGENT." }],
        latestAnswer: "We used Qdrant filters and Redis caching to keep API latency low.",
        answerCount: 1,
      });
      expect(turn.text.length).toBeGreaterThan(30);
      expect(turn.text).toContain("?");
    } finally {
      if (origGroq) process.env.GROQ_API_KEY = origGroq;
      if (origGem) process.env.GEMINI_API_KEY = origGem;
      if (origOr) process.env.OPENROUTER_API_KEY = origOr;
    }
  });
});
