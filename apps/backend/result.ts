import { generateChatText, type AIKeyOverrides, type SessionContext } from "./ai";

export interface EvaluationMessage {
  type: "Assistant" | "User";
  message: string;
  createdAt?: Date;
}

export interface EvaluationResult {
  feedback: string;
  score: number;
  provider?: string;
}

const TECHNICAL_TERMS = [
  "api", "database", "sql", "postgres", "redis", "cache", "async", "queue",
  "latency", "scale", "auth", "jwt", "docker", "test", "index", "timeout",
  "retry", "schema", "microservice", "websocket", "webrtc", "vector", "llm",
  "sharding", "transaction", "acid", "consistency", "rate limit", "throughput",
];

function deterministicFallbackEvaluation(userMessages: EvaluationMessage[]): EvaluationResult {
  if (userMessages.length === 0) {
    return {
      score: 0,
      feedback:
        "No candidate responses were recorded in this session. Record a voice response or submit a typed answer before ending the session to generate a technical evaluation.",
      provider: "Deterministic Guard",
    };
  }

  const combined = userMessages.map((m) => m.message.trim()).join(" ");
  const words = combined.split(/\s+/).filter(Boolean);
  const matchedTerms = TECHNICAL_TERMS.filter((term) => combined.toLowerCase().includes(term));

  const turnBonus = Math.min(3, userMessages.length * 1.1);
  const depthBonus = Math.min(4, words.length / 24);
  const conceptBonus = Math.min(3, matchedTerms.length * 0.75);
  const computedScore = Math.max(2, Math.min(9, Math.round(turnBonus + depthBonus + conceptBonus)));

  const topicNote =
    matchedTerms.length > 0
      ? `Concrete technical areas addressed: ${matchedTerms.slice(0, 7).join(", ")}.`
      : "Answers remained fairly high-level; strengthen future responses with concrete database, caching, and failure-recovery details.";

  return {
    score: computedScore,
    feedback: `Completed ${userMessages.length} technical response(s) totaling ${words.length} words. ${topicNote} Next step: practice walking step-by-step through edge-case failures, quantitative latency/cost metrics, and alternative designs you rejected.`,
    provider: "Deterministic Rubric",
  };
}

export async function calculateResult(
  messages: EvaluationMessage[],
  ctx?: SessionContext,
  keyOverrides?: AIKeyOverrides
): Promise<EvaluationResult> {
  const userMessages = messages.filter(
    (m) => m.type === "User" && m.message.trim() && m.message.trim() !== "(Candidate Voice Response)"
  );

  if (userMessages.length === 0) {
    return {
      score: 0,
      feedback:
        "No candidate answers were captured in this session yet (0 completed turns). Answer at least one technical question via voice or text to receive an evaluation score.",
      provider: "Validation",
    };
  }

  const formattedTranscript = messages
    .map((m) => `${m.type === "Assistant" ? "Interviewer" : "Candidate"}: ${m.message}`)
    .join("\n\n");

  const systemInstruction =
    "You are an objective Principal Software Engineer grading a technical interview transcript. " +
    "Grade strictly on evidence in the Candidate's actual answers: architectural depth, correctness, trade-off reasoning, and honesty. Do NOT flatter weak or terse answers. " +
    'Return ONLY valid JSON: {"score": <integer 1-10>, "feedback": "<3-4 sentence concrete evaluation citing specific strengths from the candidate answers and concrete technical gaps to fix>"}.';

  const contextBanner = ctx
    ? `Track: ${ctx.track} | Difficulty: ${ctx.difficulty}\n${ctx.customContext ? `Role Brief: ${ctx.customContext.slice(0, 500)}\n` : ""}`
    : "";

  const aiReply = await generateChatText(
    systemInstruction,
    `${contextBanner}Interview Transcript:\n${formattedTranscript}`,
    {
      maxTokens: 1600,
      temperature: 0.2,
      keyOverrides,
    }
  );

  if (aiReply) {
    try {
      const cleaned = aiReply.text.replace(/```json/gi, "").replace(/```/g, "").trim();
      const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
      const parsed = JSON.parse(jsonMatch ? jsonMatch[0] : cleaned);
      const numericScore = Number(parsed.score);
      const score = Number.isFinite(numericScore)
        ? Math.max(1, Math.min(10, Math.round(numericScore)))
        : 6;
      const feedback =
        typeof parsed.feedback === "string" && parsed.feedback.trim().length > 10
          ? parsed.feedback.trim()
          : deterministicFallbackEvaluation(userMessages).feedback;
      return { score, feedback, provider: `${aiReply.provider} (${aiReply.model})` };
    } catch (err: any) {
      console.warn("Result JSON parse failed, using deterministic rubric:", err?.message || err);
    }
  }

  return deterministicFallbackEvaluation(userMessages);
}
