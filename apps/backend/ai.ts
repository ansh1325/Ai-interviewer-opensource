export interface GitHubRepoSummary {
  name: string;
  fullname: string;
  description: string;
  language: string;
  starCount: number;
  topics?: string[];
  updatedAt?: string;
}

export interface AICompletionResult {
  text: string;
  provider: string;
  model: string;
}

const GROQ_MODELS = ["llama-3.3-70b-versatile", "llama-3.1-8b-instant"];
const GEMINI_MODELS = [
  "gemini-2.5-flash",
  "gemini-2.5-flash-lite",
  "gemini-2.0-flash",
  "gemini-3-flash-preview",
];
const OPENROUTER_MODELS = [
  "openrouter/free",
  "meta-llama/llama-3.3-70b-instruct:free",
  "google/gemma-3-27b-it:free",
];

export function stripSpeechMarkdown(raw: string): string {
  return (raw || "").replace(/[*#_`~>]/g, "").replace(/\s+/g, " ").trim();
}

export function getConfiguredAIProviders(): string[] {
  const list: string[] = [];
  if (process.env.GROQ_API_KEY?.trim()) list.push("Groq");
  if (process.env.GEMINI_API_KEY?.trim()) list.push("Gemini");
  if (process.env.OPENROUTER_API_KEY?.trim()) list.push("OpenRouter");
  return list;
}

export function parseGitHubMetadata(raw: unknown): GitHubRepoSummary[] {
  if (!raw) return [];
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (Array.isArray(parsed)) return parsed;
    if (parsed && typeof parsed === "object" && Array.isArray((parsed as any).repos)) {
      return (parsed as any).repos;
    }
  } catch {
    return [];
  }
  return [];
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
  temperature = 0.6,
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
  temperature = 0.6,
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
          maxOutputTokens: maxTokens,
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
  const text = data?.candidates?.[0]?.content?.parts
    ?.map((p: any) => p?.text || "")
    .join("")
    .trim();
  if (!text) throw new Error("Empty Gemini text output");
  return text;
}

export async function generateChatText(
  systemInstruction: string,
  userPrompt: string,
  options: { maxTokens?: number; temperature?: number } = {}
): Promise<AICompletionResult | null> {
  const maxTokens = options.maxTokens ?? 320;
  const temperature = options.temperature ?? 0.6;
  const groqKey = process.env.GROQ_API_KEY?.trim();
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  const openrouterKey = process.env.OPENROUTER_API_KEY?.trim();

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
        const text = await callGeminiREST(apiKeyOrThrow(geminiKey), model, systemInstruction, userPrompt, maxTokens, temperature);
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

  return null;
}

function apiKeyOrThrow(k: string | undefined): string {
  if (!k) throw new Error("Missing API key");
  return k;
}

export async function transcribeAudioBuffer(
  audioBuffer: Buffer | null,
  mimeType = "audio/webm",
  browserTranscript?: string
): Promise<{ transcript: string; sttProvider: string }> {
  const groqKey = process.env.GROQ_API_KEY?.trim();
  const geminiKey = process.env.GEMINI_API_KEY?.trim();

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
      for (const model of ["gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.0-flash"]) {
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

export function buildRepoAwareFallbackOpening(repos: GitHubRepoSummary[]): string {
  const top = repos[0];
  if (top && top.name) {
    const descPart = top.description ? ` (${top.description.slice(0, 90)})` : "";
    const langPart = top.language ? ` built with ${top.language}` : "";
    return `Hello! Welcome to your technical interview. I reviewed your GitHub repository ${top.name}${langPart}${descPart}. To start, could you walk me through its core architecture, data flow, and the hardest technical trade-off you had to make?`;
  }
  return "Hello! Welcome to your technical interview. To start, could you walk me through the architecture of the software project you are most proud of, including how you designed its API and data layer?";
}

export function buildRepoAwareFallbackFollowUp(
  repos: GitHubRepoSummary[],
  latestAnswer: string,
  answerCount: number
): string {
  if (answerCount >= 3) {
    return "Thank you for walking through your engineering approach and trade-offs. We have covered all core technical areas now, so feel free to click End Session whenever you are ready to view your evaluation report.";
  }

  const secondary = repos[answerCount] || repos[0];
  const lower = (latestAnswer || "").toLowerCase();
  if (lower.includes("database") || lower.includes("sql") || lower.includes("mongo") || lower.includes("postgres")) {
    return "That makes sense on the storage side. How would you handle schema migrations, indexing bottlenecks, or sudden 10x write concurrency spikes on that database layer without downtime?";
  }
  if (lower.includes("cache") || lower.includes("redis") || lower.includes("latency") || lower.includes("api")) {
    return "Good breakdown of your service layer. When external dependencies fail or rate-limit under heavy load, what retry, circuit-breaker, or fallback strategy keeps user requests resilient?";
  }
  if (secondary && secondary.name) {
    return `Thanks for explaining that. Looking at ${secondary.name}${secondary.language ? ` (${secondary.language})` : ""}, how did you test edge cases, isolate failures, and verify correctness before deploying it?`;
  }
  return "Thanks for sharing that context. Looking deeper into reliability, how did you test failure modes, monitor errors, and prevent bottlenecks in that system?";
}

export async function generateInterviewOpening(repos: GitHubRepoSummary[]): Promise<AICompletionResult> {
  const repoContext =
    repos.length > 0
      ? repos
          .slice(0, 5)
          .map((r) => `- ${r.name} (${r.language}, ${r.starCount} stars): ${r.description || "No description"}`)
          .join("\n")
      : "No public repositories returned; focus on general backend/full-stack software engineering.";

  const systemInstruction =
    "You are a sharp, friendly Staff Software Engineer conducting a live voice technical interview. " +
    "Output 2-3 natural spoken sentences ONLY in plain English. Do NOT use markdown, asterisks, bullet points, headers, or quotes.";

  const userPrompt = `Candidate GitHub Repositories:\n${repoContext}\n\n` +
    "Greet the candidate warmly as their AI Technical Interviewer, reference one specific project from their GitHub list above, and ask ONE crisp, concrete technical architecture question about it.";

  const generated = await generateChatText(systemInstruction, userPrompt, { maxTokens: 220, temperature: 0.65 });
  if (generated && generated.text.trim()) {
    let cleaned = stripSpeechMarkdown(generated.text);
    if (!cleaned.includes("?")) {
      cleaned += " How did you design the core architecture and handle failures in production?";
    }
    return { text: cleaned, provider: generated.provider, model: generated.model };
  }

  return {
    text: buildRepoAwareFallbackOpening(repos),
    provider: "Repo-Aware Fallback",
    model: "deterministic-template",
  };
}

export async function generateInterviewTurn(params: {
  repos: GitHubRepoSummary[];
  history: { type: "Assistant" | "User"; message: string }[];
  latestAnswer: string;
  answerCount: number;
}): Promise<AICompletionResult> {
  const { repos, history, latestAnswer, answerCount } = params;
  const repoSummary =
    repos
      .slice(0, 4)
      .map((r) => `${r.name} (${r.language}): ${r.description || "project"}`)
      .join(" | ") || "General full-stack projects";

  const transcriptLines = history
    .slice(-6)
    .map((m) => `${m.type === "Assistant" ? "Interviewer" : "Candidate"}: ${m.message}`)
    .join("\n");

  const systemInstruction =
    "You are an experienced Staff Engineer conducting a technical interview. " +
    "Respond in 2-3 concise spoken sentences using plain conversational English. NO markdown, bullets, asterisks, or emojis.";

  const shouldWrapUp = answerCount >= 3;
  const userPrompt = `Candidate GitHub Context: ${repoSummary}

Recent Transcript:
${transcriptLines}
Candidate's Latest Answer: "${latestAnswer}"
Completed Candidate Answers So Far: ${answerCount}

Instructions:
1. Briefly acknowledge ONE specific detail the candidate mentioned in their latest answer (prove you actually understood it).
${
  shouldWrapUp
    ? "2. Since 3+ answers are complete, thank them warmly and invite them to click End Session to view their evaluation report."
    : "2. Ask ONE targeted technical follow-up question probing scalability, edge cases, database design, error handling, or trade-offs."
}`;

  const generated = await generateChatText(systemInstruction, userPrompt, { maxTokens: 220, temperature: 0.65 });
  if (generated && generated.text.trim()) {
    return {
      text: stripSpeechMarkdown(generated.text),
      provider: generated.provider,
      model: generated.model,
    };
  }

  return {
    text: buildRepoAwareFallbackFollowUp(repos, latestAnswer, answerCount),
    provider: "Context-Aware Fallback",
    model: "deterministic-template",
  };
}
