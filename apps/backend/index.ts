import "dotenv/config";
import express from "express";
import cors from "cors";
import { PreInterviewBody } from "./types";
import { extractGitHubUsername, GitHubUserNotFoundError, scrapegithub } from "./scrapers/github";
import { prisma } from "./db";
import { calculateResult } from "./result";
import {
  generateInterviewOpening,
  generateInterviewTurn,
  getConfiguredAIProviders,
  parseSessionContext,
  transcribeAudioBuffer,
  type AIKeyOverrides,
} from "./ai";

const TOTAL_QUESTIONS = 4;

const app = express();
app.use(cors());
app.use(express.json({ limit: "50mb" }));
app.use(express.raw({ type: "multipart/form-data", limit: "50mb" }));

const inFlightEvaluations = new Map<string, Promise<void>>();

function readKeyOverrides(req: express.Request): AIKeyOverrides {
  return {
    groqKey: typeof req.headers["x-groq-key"] === "string" ? req.headers["x-groq-key"] : undefined,
    geminiKey: typeof req.headers["x-gemini-key"] === "string" ? req.headers["x-gemini-key"] : undefined,
    openrouterKey: typeof req.headers["x-openrouter-key"] === "string" ? req.headers["x-openrouter-key"] : undefined,
  };
}

export function parseMultipartFormData(
  buffer: Buffer,
  contentType: string
): { fields: Record<string, string>; files: Record<string, { filename?: string; mimeType?: string; data: Buffer }> } {
  const fields: Record<string, string> = {};
  const files: Record<string, { filename?: string; mimeType?: string; data: Buffer }> = {};

  const match = contentType.match(/boundary=([^;]+)/i);
  if (!match || !match[1]) return { fields, files };

  let boundary = match[1].trim();
  if (boundary.startsWith('"') && boundary.endsWith('"')) {
    boundary = boundary.slice(1, -1);
  }

  const delimiter = Buffer.from(`--${boundary}`);
  let start = 0;
  while (start < buffer.length) {
    const boundaryIndex = buffer.indexOf(delimiter, start);
    if (boundaryIndex === -1) break;

    start = boundaryIndex + delimiter.length;
    if (buffer.subarray(start, start + 2).toString() === "--") break;
    if (buffer.subarray(start, start + 2).toString() === "\r\n") start += 2;

    const nextBoundaryIndex = buffer.indexOf(delimiter, start);
    if (nextBoundaryIndex === -1) break;

    const partBuffer = buffer.subarray(start, nextBoundaryIndex);
    const headerEndIndex = partBuffer.indexOf("\r\n\r\n");
    if (headerEndIndex === -1) continue;

    const headerStr = partBuffer.subarray(0, headerEndIndex).toString("utf-8");
    let bodyBuffer = partBuffer.subarray(headerEndIndex + 4);

    if (bodyBuffer.length >= 2 && bodyBuffer[bodyBuffer.length - 2] === 0x0d && bodyBuffer[bodyBuffer.length - 1] === 0x0a) {
      bodyBuffer = bodyBuffer.subarray(0, bodyBuffer.length - 2);
    } else if (bodyBuffer.length >= 1 && bodyBuffer[bodyBuffer.length - 1] === 0x0a) {
      bodyBuffer = bodyBuffer.subarray(0, bodyBuffer.length - 1);
    }

    const nameMatch = headerStr.match(/name="([^"]+)"/);
    const filenameMatch = headerStr.match(/filename="([^"]+)"/);
    const partContentTypeMatch = headerStr.match(/Content-Type:\s*([^\r\n]+)/i);

    if (nameMatch && nameMatch[1]) {
      const fieldName = nameMatch[1];
      if (filenameMatch && filenameMatch[1]) {
        files[fieldName] = {
          filename: filenameMatch[1],
          mimeType: partContentTypeMatch && partContentTypeMatch[1] ? partContentTypeMatch[1].trim() : "audio/webm",
          data: bodyBuffer,
        };
      } else {
        fields[fieldName] = bodyBuffer.toString("utf-8");
      }
    }
  }

  return { fields, files };
}

async function runSingleFlightEvaluation(interviewId: string, keyOverrides?: AIKeyOverrides): Promise<void> {
  const existing = inFlightEvaluations.get(interviewId);
  if (existing) return existing;

  const task = (async () => {
    try {
      const interview = await prisma.interview.findFirst({
        where: { id: interviewId },
        include: { conversations: { orderBy: { createdAt: "asc" } } },
      });
      if (!interview || interview.status === "Done") return;

      const ctx = parseSessionContext(interview.githubMetadata);
      const result = await calculateResult(interview.conversations, ctx, keyOverrides);
      await prisma.interview.update({
        where: { id: interviewId },
        data: {
          status: "Done",
          feedback: result.feedback,
          score: result.score,
        },
      });
    } finally {
      inFlightEvaluations.delete(interviewId);
    }
  })();

  inFlightEvaluations.set(interviewId, task);
  return task;
}

app.get("/health", (req, res) => {
  const overrides = readKeyOverrides(req);
  res.json({
    status: "ok",
    version: "2.1.0",
    providers: getConfiguredAIProviders(overrides),
    sttReady: Boolean((overrides.groqKey || process.env.GROQ_API_KEY || overrides.geminiKey || process.env.GEMINI_API_KEY || "").trim()),
    timestamp: new Date().toISOString(),
  });
});

app.get("/api/v1/health", (req, res) => {
  const overrides = readKeyOverrides(req);
  res.json({
    status: "ok",
    version: "2.1.0",
    providers: getConfiguredAIProviders(overrides),
    sttReady: Boolean((overrides.groqKey || process.env.GROQ_API_KEY || overrides.geminiKey || process.env.GEMINI_API_KEY || "").trim()),
  });
});

app.post("/api/v1/pre-interview", async (req, res) => {
  const parsed = PreInterviewBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: "Please provide a valid GitHub username or profile URL." });
    return;
  }

  const githubUsername = extractGitHubUsername(parsed.data.github);
  if (!githubUsername) {
    res.status(400).json({ message: "Invalid GitHub username or URL. Example: ansh1325 or https://github.com/ansh1325" });
    return;
  }

  try {
    const { repos, bio } = await scrapegithub(githubUsername);
    const metadataPayload = {
      username: githubUsername,
      bio,
      track: parsed.data.track,
      difficulty: parsed.data.difficulty,
      customContext: parsed.data.customContext,
      repos,
    };

    const interview = await prisma.interview.create({
      data: {
        githubMetadata: JSON.stringify(metadataPayload),
        status: "Pre",
      },
    });

    res.json({
      id: interview.id,
      username: githubUsername,
      track: parsed.data.track,
      difficulty: parsed.data.difficulty,
      repos,
    });
  } catch (err: any) {
    if (err instanceof GitHubUserNotFoundError) {
      res.status(404).json({ message: err.message });
      return;
    }
    console.error("Pre-interview error:", err);
    res.status(500).json({ message: "Failed to initialize interview session." });
  }
});

app.post("/api/v1/session/:interviewId", async (req, res) => {
  const keyOverrides = readKeyOverrides(req);
  try {
    let audioBuffer: Buffer | null = null;
    let audioMimeType = "audio/webm";
    let isInitialRequest = false;
    let browserTranscript = "";

    const contentType = req.headers["content-type"] || "";

    if (contentType.includes("multipart/form-data") && Buffer.isBuffer(req.body)) {
      const parsed = parseMultipartFormData(req.body, contentType);
      if (parsed.files.audio) {
        audioBuffer = parsed.files.audio.data;
        audioMimeType = parsed.files.audio.mimeType || "audio/webm";
      }
      if (parsed.fields.isInitial === "true") isInitialRequest = true;
      if (parsed.fields.transcript || parsed.fields.text) {
        browserTranscript = (parsed.fields.transcript || parsed.fields.text || "").trim();
      }
    } else if (req.body && typeof req.body === "object") {
      if (req.body.audio) {
        audioBuffer = Buffer.from(req.body.audio, "base64");
        audioMimeType = req.body.mimeType || "audio/webm";
      }
      if (req.body.isInitial) isInitialRequest = true;
      if (typeof req.body.transcript === "string" && req.body.transcript.trim()) {
        browserTranscript = req.body.transcript.trim();
      } else if (typeof req.body.text === "string" && req.body.text.trim()) {
        browserTranscript = req.body.text.trim();
      }
    }

    const interview = await prisma.interview.findFirst({
      where: { id: req.params.interviewId },
      include: { conversations: { orderBy: { createdAt: "asc" } } },
    });

    if (!interview) {
      res.status(404).json({ error: "Interview session not found" });
      return;
    }

    const ctx = parseSessionContext(interview.githubMetadata);

    if (isInitialRequest && interview.conversations.length > 0) {
      const firstAssistant = interview.conversations.find((m: any) => m.type === "Assistant");
      const userCount = interview.conversations.filter((m: any) => m.type === "User").length;
      res.json({
        text: firstAssistant?.message || "Welcome back to your interview.",
        repos: ctx.repos,
        username: ctx.username,
        track: ctx.track,
        difficulty: ctx.difficulty,
        turnCount: userCount,
        totalQuestions: TOTAL_QUESTIONS,
        isComplete: interview.status === "Done" || userCount >= TOTAL_QUESTIONS,
      });
      return;
    }

    if (isInitialRequest || (!audioBuffer && !browserTranscript && interview.conversations.length === 0)) {
      const opening = await generateInterviewOpening(ctx, keyOverrides);

      await prisma.message.create({
        data: {
          interviewId: req.params.interviewId,
          type: "Assistant",
          message: opening.text,
        },
      });

      if (interview.status === "Pre") {
        await prisma.interview.update({
          where: { id: interview.id },
          data: { status: "InProgress" },
        });
      }

      res.json({
        text: opening.text,
        provider: opening.provider,
        model: opening.model,
        repos: ctx.repos,
        username: ctx.username,
        track: ctx.track,
        difficulty: ctx.difficulty,
        turnCount: 0,
        totalQuestions: TOTAL_QUESTIONS,
        isComplete: false,
      });
      return;
    }

    if ((!audioBuffer || audioBuffer.length === 0) && !browserTranscript) {
      res.status(400).json({ error: "Please speak or type your technical answer before submitting." });
      return;
    }

    if (interview.status === "Pre") {
      await prisma.interview.update({
        where: { id: interview.id },
        data: { status: "InProgress" },
      });
    }

    const { transcript, sttProvider } = await transcribeAudioBuffer(
      audioBuffer,
      audioMimeType,
      browserTranscript,
      keyOverrides
    );

    if (!transcript) {
      res.status(422).json({
        error: "Could not detect clear speech in your recording. Speak closer to the mic or type your answer directly.",
      });
      return;
    }

    const previousUserCount = interview.conversations.filter((m: any) => m.type === "User").length;
    const answerCount = previousUserCount + 1;

    const turnResult = await generateInterviewTurn({
      ctx,
      history: interview.conversations.map((m: any) => ({
        type: m.type,
        message: m.message,
      })),
      latestAnswer: transcript,
      answerCount,
      keyOverrides,
    });

    await prisma.message.create({
      data: {
        interviewId: req.params.interviewId,
        type: "User",
        message: transcript,
      },
    });

    await prisma.message.create({
      data: {
        interviewId: req.params.interviewId,
        type: "Assistant",
        message: turnResult.text,
      },
    });

    res.json({
      text: turnResult.text,
      userTranscript: transcript,
      sttProvider,
      provider: turnResult.provider,
      model: turnResult.model,
      turnCount: answerCount,
      totalQuestions: TOTAL_QUESTIONS,
      isComplete: answerCount >= TOTAL_QUESTIONS,
    });
  } catch (error) {
    console.error("Session error:", error);
    res.status(500).json({ error: "Failed to process interview response" });
  }
});

app.post("/api/v1/session/user/response/:interviewId", async (req, res) => {
  const { message } = req.body || {};
  if (!message || typeof message !== "string" || !message.trim()) {
    res.status(400).json({ error: "Missing message" });
    return;
  }
  await prisma.message.create({
    data: {
      interviewId: req.params.interviewId!,
      type: "User",
      message: message.trim(),
    },
  });
  res.json({ success: true });
});

app.post("/api/v1/result/:interviewId/evaluate", async (req, res) => {
  try {
    await runSingleFlightEvaluation(req.params.interviewId, readKeyOverrides(req));
    const updated = await prisma.interview.findFirst({
      where: { id: req.params.interviewId },
      include: { conversations: { orderBy: { createdAt: "asc" } } },
    });
    if (!updated) {
      res.status(404).json({ message: "Interview not found" });
      return;
    }
    const ctx = parseSessionContext(updated.githubMetadata);
    res.json({
      score: updated.score,
      feedback: updated.feedback,
      repos: ctx.repos,
      track: ctx.track,
      difficulty: ctx.difficulty,
      transcript: updated.conversations.map((c: any) => ({
        type: c.type,
        content: c.message,
        createdAt: c.createdAt,
      })),
      status: updated.status,
    });
  } catch (err) {
    console.error("Evaluation trigger error:", err);
    res.status(500).json({ message: "Failed to evaluate interview" });
  }
});

app.get("/api/v1/result/:interviewId", async (req, res) => {
  try {
    let interview = await prisma.interview.findFirst({
      where: { id: req.params.interviewId },
      include: { conversations: { orderBy: { createdAt: "asc" } } },
    });

    if (!interview) {
      res.status(404).json({ message: "Interview not found" });
      return;
    }

    if (interview.status !== "Done") {
      await runSingleFlightEvaluation(req.params.interviewId, readKeyOverrides(req));
      interview = await prisma.interview.findFirst({
        where: { id: req.params.interviewId },
        include: { conversations: { orderBy: { createdAt: "asc" } } },
      });
    }

    const ctx = parseSessionContext(interview?.githubMetadata);
    res.json({
      score: interview?.score ?? 0,
      feedback: interview?.feedback ?? "",
      repos: ctx.repos,
      track: ctx.track,
      difficulty: ctx.difficulty,
      transcript:
        interview?.conversations.map((c: any) => ({
          type: c.type,
          content: c.message,
          createdAt: c.createdAt,
        })) ?? [],
      status: interview?.status ?? "Done",
    });
  } catch (err) {
    console.error("Result fetch error:", err);
    res.status(500).json({ message: "Failed to fetch interview results" });
  }
});

const PORT = process.env.PORT || 3001;
if (import.meta.main) {
  app.listen(PORT, () => {
    console.log(`Server listening on port ${PORT}`);
  });
}

export { app };
