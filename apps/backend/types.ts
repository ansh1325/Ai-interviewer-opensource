import { z } from "zod";

export const PreInterviewBody = z.object({
  github: z.string().trim().min(1, "GitHub username or URL is required"),
  track: z
    .enum(["fullstack", "ai-ml", "backend", "frontend", "staff-review"])
    .optional()
    .default("fullstack"),
  difficulty: z.enum(["junior", "mid", "senior"]).optional().default("mid"),
  customContext: z.string().max(2000).optional().default(""),
});
