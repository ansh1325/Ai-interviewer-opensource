export interface GitHubRepoSummary {
  name: string;
  fullname: string;
  description: string;
  language: string;
  starCount: number;
  topics?: string[];
  updatedAt?: string;
  detectedStack?: string[];
  readmeExcerpt?: string;
}

export interface SessionContext {
  username: string;
  bio?: string;
  track: string;
  difficulty: string;
  customContext?: string;
  repos: GitHubRepoSummary[];
}

export interface AIKeyOverrides {
  groqKey?: string;
  geminiKey?: string;
  openrouterKey?: string;
}

export interface AICompletionResult {
  text: string;
  provider: string;
  model: string;
}

const GROQ_MODELS = ["qwen/qwen3.8-27b", "openai/gpt-oss-120b", "openai/gpt-oss-20b"];
const GEMINI_MODELS = [
  "gemini-3-flash-preview",
  "gemini-flash-lite-latest",
  "gemini-3.5-flash-lite",
  "gemini-flash-latest",
];
const OPENROUTER_MODELS = [
  "openrouter/free",
  "google/gemma-4-31b-it:free",
  "nvidia/nemotron-3.5-lightning:free",
];

const TRACK_LABELS: Record<string, string> = {
  fullstack: "Full-Stack & Distributed Web Systems",
  "ai-ml": "AI Engineering, LLMs, RAG & Voice Agents",
  backend: "Backend Architecture, APIs & Database Scaling",
  frontend: "Frontend Architecture, React 19, TypeScript & Performance",
  "staff-review": "Principal / Client Architecture & Production Readiness Review",
};

export function stripSpeechMarkdown(raw: string): string {
  return (raw || "")
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/[*#_`~>]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function getConfiguredAIProviders(overrides?: AIKeyOverrides): string[] {
  const list: string[] = [];
  if ((overrides?.groqKey || process.env.GROQ_API_KEY || "").trim()) list.push("Groq");
  if ((overrides?.geminiKey || process.env.GEMINI_API_KEY || "").trim()) list.push("Gemini");
  if ((overrides?.openrouterKey || process.env.OPENROUTER_API_KEY || "").trim()) list.push("OpenRouter");
  if ((process.env.GITHUB_TOKEN || "").trim()) list.push("GitHubModels");
  return list;
}

export function parseSessionContext(raw: unknown): SessionContext {
  const defaults: SessionContext = {
    username: "",
    track: "fullstack",
    difficulty: "mid",
    customContext: "",
    repos: [],
  };
  if (!raw) return defaults;
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (Array.isArray(parsed)) {
      return { ...defaults, repos: parsed };
    }
    if (parsed && typeof parsed === "object") {
      return {
        username: typeof (parsed as any).username === "string" ? (parsed as any).username : "",
        bio: typeof (parsed as any).bio === "string" ? (parsed as any).bio : "",
        track: typeof (parsed as any).track === "string" ? (parsed as any).track : "fullstack",
        difficulty: typeof (parsed as any).difficulty === "string" ? (parsed as any).difficulty : "mid",
        customContext: typeof (parsed as any).customContext === "string" ? (parsed as any).customContext : "",
        repos: Array.isArray((parsed as any).repos) ? (parsed as any).repos : [],
      };
    }
  } catch {
    return defaults;
  }
  return defaults;
}

export function parseGitHubMetadata(raw: unknown): GitHubRepoSummary[] {
  return parseSessionContext(raw).repos;
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs = 15000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function callOpenAICompat(
  url: string,
  apiKey: string,
  model: string,
  messages: { role: "system" | "user" | "assistant"; content: string }[],
  maxTokens = 320,
  temperature = 0.7,
  extraHeaders: Record<string, string> = {}
): Promise<string> {
  const resp = await fetchWithTimeout(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      ...extraHeaders,
    },
    body: JSON.stringify({
      model,
      messages,
      max_tokens: maxTokens,
      temperature,
    }),
  });
  if (!resp.ok) {
    const errText = await resp.text().catch(() => "");
    throw new Error(`HTTP ${resp.status}: ${errText.slice(0, 180)}`);
  }
  const data: any = await resp.json();
  const content = data?.choices?.[0]?.message?.content;
  if (!content || typeof content !== "string" || !content.trim()) {
    throw new Error("Empty model output");
  }
  return content.trim();
}

async function callGeminiREST(
  apiKey: string,
  model: string,
  systemInstruction: string,
  userPrompt: string,
  maxTokens = 320,
  temperature = 0.7,
  inlineAudio?: { mimeType: string; dataBase64: string }
): Promise<string> {
  const parts: any[] = [{ text: userPrompt }];
  if (inlineAudio) {
    parts.push({
      inlineData: {
        mimeType: inlineAudio.mimeType || "audio/webm",
        data: inlineAudio.dataBase64,
      },
    });
  }

  const resp = await fetchWithTimeout(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemInstruction }] },
        contents: [{ role: "user", parts }],
        generationConfig: {
          maxOutputTokens: Math.max(maxTokens, 1600),
          temperature,
        },
      }),
    },
    18000
  );

  if (!resp.ok) {
    const errText = await resp.text().catch(() => "");
    throw new Error(`Gemini HTTP ${resp.status}: ${errText.slice(0, 180)}`);
  }
  const data: any = await resp.json();
  const candidate = data?.candidates?.[0];
  if (candidate?.finishReason === "MAX_TOKENS") {
    throw new Error(`Gemini ${model} truncated at MAX_TOKENS`);
  }
  const text = candidate?.content?.parts
    ?.filter((p: any) => !p?.thought)
    ?.map((p: any) => p?.text || "")
    .join("")
    .trim();
  if (!text) throw new Error("Empty Gemini text output");
  return text;
}

export async function generateChatText(
  systemInstruction: string,
  userPrompt: string,
  options: { maxTokens?: number; temperature?: number; keyOverrides?: AIKeyOverrides } = {}
): Promise<AICompletionResult | null> {
  const maxTokens = options.maxTokens ?? 320;
  const temperature = options.temperature ?? 0.7;
  const ov = options.keyOverrides || {};
  const groqKey = (ov.groqKey || process.env.GROQ_API_KEY || "").trim();
  const geminiKey = (ov.geminiKey || process.env.GEMINI_API_KEY || "").trim();
  const openrouterKey = (ov.openrouterKey || process.env.OPENROUTER_API_KEY || "").trim();
  const githubToken = (process.env.GITHUB_TOKEN || "").trim();

  if (groqKey) {
    for (const model of GROQ_MODELS) {
      try {
        const text = await callOpenAICompat(
          "https://api.groq.com/openai/v1/chat/completions",
          groqKey,
          model,
          [
            { role: "system", content: systemInstruction },
            { role: "user", content: userPrompt },
          ],
          maxTokens,
          temperature
        );
        return { text, provider: "Groq", model };
      } catch (err: any) {
        console.warn(`[AI] Groq ${model} failed:`, err?.message || err);
      }
    }
  }

  if (geminiKey) {
    for (const model of GEMINI_MODELS) {
      try {
        const text = await callGeminiREST(geminiKey, model, systemInstruction, userPrompt, maxTokens, temperature);
        return { text, provider: "Gemini", model };
      } catch (err: any) {
        console.warn(`[AI] Gemini ${model} failed:`, err?.message || err);
      }
    }
  }

  if (openrouterKey) {
    for (const model of OPENROUTER_MODELS) {
      try {
        const text = await callOpenAICompat(
          "https://openrouter.ai/api/v1/chat/completions",
          openrouterKey,
          model,
          [
            { role: "system", content: systemInstruction },
            { role: "user", content: userPrompt },
          ],
          maxTokens,
          temperature,
          {
            "HTTP-Referer": "https://ai-interviewer-opensource.vercel.app",
            "X-Title": "AI-Technical-Interviewer",
          }
        );
        return { text, provider: "OpenRouter", model };
      } catch (err: any) {
        console.warn(`[AI] OpenRouter ${model} failed:`, err?.message || err);
      }
    }
  }

  if (githubToken) {
    try {
      const text = await callOpenAICompat(
        "https://models.github.ai/inference/chat/completions",
        githubToken,
        "openai/gpt-4o-mini",
        [
          { role: "system", content: systemInstruction },
          { role: "user", content: userPrompt },
        ],
        maxTokens,
        temperature
      );
      return { text, provider: "GitHubModels", model: "gpt-4o-mini" };
    } catch (err: any) {
      console.warn(`[AI] GitHubModels failed:`, err?.message || err);
    }
  }

  return null;
}

export async function transcribeAudioBuffer(
  audioBuffer: Buffer | null,
  mimeType = "audio/webm",
  browserTranscript?: string,
  keyOverrides?: AIKeyOverrides
): Promise<{ transcript: string; sttProvider: string }> {
  const groqKey = (keyOverrides?.groqKey || process.env.GROQ_API_KEY || "").trim();
  const geminiKey = (keyOverrides?.geminiKey || process.env.GEMINI_API_KEY || "").trim();

  if (audioBuffer && audioBuffer.length >= 400) {
    if (groqKey) {
      for (const sttModel of ["whisper-large-v3-turbo", "whisper-large-v3"]) {
        try {
          const form = new FormData();
          const ext = mimeType.includes("mp4") ? "mp4" : mimeType.includes("wav") ? "wav" : "webm";
          const uint8 = new Uint8Array(audioBuffer);
          form.append("file", new Blob([uint8], { type: mimeType }), `answer.${ext}`);
          form.append("model", sttModel);
          form.append("language", "en");

          const resp = await fetchWithTimeout(
            "https://api.groq.com/openai/v1/audio/transcriptions",
            {
              method: "POST",
              headers: { Authorization: `Bearer ${groqKey}` },
              body: form,
            },
            15000
          );
          if (resp.ok) {
            const data: any = await resp.json();
            const txt = (data?.text || "").trim();
            if (txt.length > 0) {
              return { transcript: txt, sttProvider: `Groq:${sttModel}` };
            }
          }
        } catch (err: any) {
          console.warn(`[STT] Groq ${sttModel} failed:`, err?.message || err);
        }
      }
    }

    if (geminiKey) {
      const base64 = audioBuffer.toString("base64");
      for (const model of ["gemini-3-flash-preview", "gemini-flash-lite-latest", "gemini-3.5-flash-lite"]) {
        try {
          const txt = await callGeminiREST(
            geminiKey,
            model,
            "You are a precise speech-to-text transcriber. Return ONLY the verbatim transcript of what the speaker said, without commentary or timestamps. If the audio is silent or unintelligible, return SILENT.",
            "Transcribe this candidate response verbatim.",
            300,
            0.0,
            { mimeType, dataBase64: base64 }
          );
          if (txt && txt.toUpperCase() !== "SILENT") {
            return { transcript: txt, sttProvider: `Gemini:${model}` };
          }
        } catch (err: any) {
          console.warn(`[STT] Gemini ${model} failed:`, err?.message || err);
        }
      }
    }
  }

  const cleanBrowser = (browserTranscript || "").trim();
  if (cleanBrowser.length > 0) {
    return { transcript: cleanBrowser, sttProvider: "WebSpeech/Text" };
  }

  return { transcript: "", sttProvider: "none" };
}

function formatRichRepoContext(ctx: SessionContext): string {
  if (!ctx.repos || ctx.repos.length === 0) {
    return "No public repositories returned; conduct an interactive practical engineering interview aligned to the selected track and custom brief.";
  }

  return ctx.repos
    .slice(0, 5)
    .map((r, idx) => {
      const stack = r.detectedStack && r.detectedStack.length > 0 ? r.detectedStack.join(", ") : r.language;
      const lines = [
        `${idx + 1}. ${r.name} (${r.language}, ${r.starCount} stars) | Detected Stack: ${stack}`,
        `   Description: ${r.description || "None provided"}`,
      ];
      if (r.readmeExcerpt) {
        lines.push(`   README Excerpt: ${r.readmeExcerpt.slice(0, 420)}`);
      }
      return lines.join("\n");
    })
    .join("\n\n");
}

function pickBestRepoForContext(ctx: SessionContext): GitHubRepoSummary | undefined {
  const repos = ctx.repos || [];
  if (repos.length === 0) return undefined;

  const keywords = `${ctx.track} ${ctx.customContext || ""}`
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3);

  let best = repos[0];
  let bestScore = -1;
  for (const r of repos) {
    const blob = `${r.name} ${r.description} ${r.language} ${(r.detectedStack || []).join(" ")} ${r.readmeExcerpt || ""}`.toLowerCase();
    const hits = keywords.reduce((acc, kw) => (blob.includes(kw) ? acc + 1 : acc), 0);
    if (hits > bestScore) {
      bestScore = hits;
      best = r;
    }
  }
  return best;
}

export function buildRepoAwareFallbackOpening(repos: GitHubRepoSummary[], ctx?: Partial<SessionContext>): string {
  const session: SessionContext = {
    username: ctx?.username || "",
    track: ctx?.track || "fullstack",
    difficulty: ctx?.difficulty || "mid",
    customContext: ctx?.customContext || "",
    repos,
  };
  const top = pickBestRepoForContext(session);
  const trackLabel = TRACK_LABELS[session.track] || "Software Engineering";

  if (top && top.name) {
    const stackList =
      top.detectedStack && top.detectedStack.length > 0
        ? top.detectedStack.slice(0, 4).join(", ")
        : top.language;
    const focusNote = session.customContext?.trim()
      ? ` tailored to your target role notes`
      : ` focused on ${trackLabel}`;
    return `Hello${session.username ? ` @${session.username}` : ""}! I've inspected your GitHub codebase and read ${top.name} (using ${stackList})${focusNote}. To kick things off cleanly, walk me through how data flows end-to-end in ${top.name} and why you chose that architecture over simpler alternatives?`;
  }

  return `Hello! Today's interview focuses on ${trackLabel}. To begin, walk me through the hardest system or product you recently shipped and the trickiest architectural trade-off you had to resolve?`;
}

function extractAnswerConcepts(text: string): string[] {
  const vocab = [
    "redis", "postgres", "postgresql", "mongodb", "sqlite", "qdrant", "pinecone",
    "fastapi", "express", "react", "next", "typescript", "python", "docker",
    "kubernetes", "kafka", "queue", "inngest", "jwt", "cookie", "oauth",
    "webrtc", "websocket", "groq", "gemini", "openai", "rag", "chunk",
    "embedding", "cache", "rate limit", "index", "prisma", "orm", "async",
  ];
  const lower = (text || "").toLowerCase();
  return vocab
    .filter((term) => lower.includes(term))
    .sort((a, b) => lower.indexOf(a) - lower.indexOf(b));
}

export function buildRepoAwareFallbackFollowUp(
  repos: GitHubRepoSummary[],
  latestAnswer: string,
  answerCount: number,
  previouslyAsked: string[] = [],
  ctx?: Partial<SessionContext>
): string {
  if (answerCount >= 4) {
    return "Thank you for that clear technical walkthrough across your systems. We have covered all core interview rounds, so please click End Session whenever you are ready to view your evaluation report.";
  }

  const normalizedAsked = previouslyAsked.join(" ").toLowerCase();
  const concepts = extractAnswerConcepts(latestAnswer);
  const pickedConcept = concepts.find((c) => !normalizedAsked.includes(c));
  const wordCount = (latestAnswer || "").trim().split(/\s+/).filter(Boolean).length;

  // If the candidate gave a very brief or vague answer, probe specifically using their words
  if (wordCount > 0 && wordCount < 10 && !normalizedAsked.includes("concrete implementation")) {
    const snippet = (latestAnswer || "").trim().slice(0, 70);
    return `You mentioned "${snippet}" briefly, which sounds high-level. Can you drill into the concrete implementation details—which component owns state, what happens on failure, and what bottleneck shows up first at 10x load?`;
  }

  if (pickedConcept) {
    if (["redis", "cache", "rate limit"].includes(pickedConcept)) {
      return `Let's challenge your ${pickedConcept} design: how do you prevent cache stampedes or stale reads under concurrent updates, and what happens if ${pickedConcept} goes down mid-request?`;
    }
    if (["postgres", "postgresql", "mongodb", "sqlite", "prisma", "orm", "index"].includes(pickedConcept)) {
      return `Focusing on ${pickedConcept} from your answer: which specific query pattern or N+1 bottleneck would break first under heavy concurrency, and how did you verify index or schema performance?`;
    }
    if (["qdrant", "pinecone", "rag", "chunk", "embedding", "gemini", "groq", "openai"].includes(pickedConcept)) {
      return `You highlighted ${pickedConcept} in that pipeline—how do you guarantee document isolation across concurrent users and handle retrieval drift or external API 429 failures without returning wrong context?`;
    }
    if (["jwt", "cookie", "oauth", "auth"].includes(pickedConcept)) {
      return `Regarding ${pickedConcept} authentication: how do you enforce token invalidation, guard against CSRF/XSS or cross-origin cookie failures, and validate permissions on every protected route?`;
    }
    return `You specifically brought up ${pickedConcept}—what trade-offs did you hit using ${pickedConcept} in production, and how did you test or benchmark that decision?`;
  }

  // Rotate across untouched repositories in the user's actual GitHub profile
  for (const repo of repos) {
    if (repo.name && !normalizedAsked.includes(repo.name.toLowerCase())) {
      const stack = repo.detectedStack && repo.detectedStack.length > 0 ? ` (${repo.detectedStack.slice(0, 3).join(", ")})` : "";
      return `Switching gears to another codebase on your GitHub, ${repo.name}${stack}: what single bug or architectural bottleneck taught you the biggest lesson while building it, and how would you redesign it today?`;
    }
  }

  if (ctx?.customContext?.trim() && !normalizedAsked.includes("role requirements")) {
    return `Connecting your experience back to the target role requirements you provided: walk me through how you would debug a silent production latency spike across an API, worker queue, and database step-by-step?`;
  }

  return "Thanks for walking through that layer. Looking at verification and observability, what automated tests, logging signals, or latency SLOs would prove this service is ready for paying clients?";
}

export async function generateInterviewOpening(ctx: SessionContext, keyOverrides?: AIKeyOverrides): Promise<AICompletionResult> {
  const repoContext = formatRichRepoContext(ctx);
  const trackLabel = TRACK_LABELS[ctx.track] || ctx.track;
  const focusClause = ctx.customContext?.trim()
    ? `\nTarget Role / Project Brief Supplied by Candidate:\n${ctx.customContext.trim().slice(0, 1200)}`
    : "";

  const systemInstruction =
    "You are a sharp Staff Software Engineer conducting a real technical interview. " +
    "Output 2-3 natural spoken sentences ONLY in plain English (no markdown, no bullets, no asterisks). " +
    "Ask a deeply specific opening question grounded directly in the candidate's actual repository files, dependencies, and track.";

  const userPrompt = `Candidate: @${ctx.username || "developer"}${ctx.bio ? ` (${ctx.bio})` : ""}
Interview Track: ${trackLabel} | Difficulty Level: ${ctx.difficulty}${focusClause}

Inspected GitHub Codebases:
${repoContext}

Instructions:
1. Greet the candidate concisely.
2. Name ONE specific repository and specific technology/architecture from its README or dependencies above that best fits the "${trackLabel}" track.
3. Ask ONE concrete architectural or design-decision question tailored specifically to that project (never ask generic filler).`;

  const generated = await generateChatText(systemInstruction, userPrompt, {
    maxTokens: 1600,
    temperature: 0.7,
    keyOverrides,
  });
  if (generated && generated.text.trim()) {
    let cleaned = stripSpeechMarkdown(generated.text);
    if (!cleaned.includes("?") && /[.!]$/.test(cleaned)) {
      cleaned += " How did you design the core architecture and handle failures in that system?";
    }
    if (cleaned.includes("?")) {
      return { text: cleaned, provider: generated.provider, model: generated.model };
    }
  }

  return {
    text: buildRepoAwareFallbackOpening(ctx.repos, ctx),
    provider: "Repo-Aware Fallback",
    model: "deterministic-template",
  };
}

export async function generateInterviewTurn(params: {
  ctx: SessionContext;
  history: { type: "Assistant" | "User"; message: string }[];
  latestAnswer: string;
  answerCount: number;
  keyOverrides?: AIKeyOverrides;
}): Promise<AICompletionResult> {
  const { ctx, history, latestAnswer, answerCount, keyOverrides } = params;
  const repoContext = formatRichRepoContext(ctx);
  const trackLabel = TRACK_LABELS[ctx.track] || ctx.track;

  const previouslyAsked = history.filter((m) => m.type === "Assistant").map((m) => m.message);
  const askedList = previouslyAsked.map((q, i) => `Q${i + 1}: ${q}`).join("\n");

  const stageGuide =
    answerCount === 1
      ? "Round 2 (Challenge Exact Claim): Probe a specific implementation detail, bottleneck, or trade-off hidden inside what the candidate JUST said."
      : answerCount === 2
      ? "Round 3 (Scaling, Concurrency & Failure Mode): Pose a concrete production failure or scaling stress scenario tied either to their answer or a DIFFERENT repo from their GitHub."
      : answerCount === 3
      ? "Round 4 (Testing, Security & Client Readiness): Ask a sharp verification/security/observability question tailored to the selected track or target role brief."
      : "Wrap Up: Praise ONE specific technical insight they gave across the interview and invite them to click End Session for their scorecard.";

  const transcriptLines = history
    .slice(-8)
    .map((m) => `${m.type === "Assistant" ? "Interviewer" : "Candidate"}: ${m.message}`)
    .join("\n");

  const systemInstruction =
    "You are an interactive Principal Software Engineer conducting a dynamic technical interview. " +
    "You MUST listen closely and react directly to what the candidate just answered—NEVER ignore their answer or ask canned generic questions. " +
    "Respond in 2-3 crisp conversational English sentences ONLY (no markdown, bullets, asterisks).";

  const userPrompt = `Interview Track: ${trackLabel} | Difficulty: ${ctx.difficulty}
${ctx.customContext?.trim() ? `Target JD / Brief: ${ctx.customContext.trim().slice(0, 800)}\n` : ""}
Inspected Candidate Repositories:
${repoContext}

Questions Already Asked (FORBIDDEN TO REPEAT OR PARAPHRASE):
${askedList || "None"}

Conversation So Far:
${transcriptLines}

CANDIDATE'S LATEST ANSWER: "${latestAnswer}"
Completed Candidate Turns: ${answerCount} of 4
Current Stage Objective: ${stageGuide}

Rules:
1. Directly quote or challenge ONE concrete technical detail from CANDIDATE'S LATEST ANSWER (or push back politely if the answer was vague/incomplete/off-topic).
2. Advance to a genuinely NEW technical question aligned with Current Stage Objective that has ZERO overlap with Questions Already Asked.`;

  const generated = await generateChatText(systemInstruction, userPrompt, {
    maxTokens: 1600,
    temperature: 0.72,
    keyOverrides,
  });
  if (generated && generated.text.trim()) {
    return {
      text: stripSpeechMarkdown(generated.text),
      provider: generated.provider,
      model: generated.model,
    };
  }

  return {
    text: buildRepoAwareFallbackFollowUp(ctx.repos, latestAnswer, answerCount, previouslyAsked, ctx),
    provider: "Context-Aware Fallback",
    model: "deterministic-template",
  };
}
