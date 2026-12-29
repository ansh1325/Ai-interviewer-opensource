import { z } from "zod";

export const PreInterviewBody = z.object({
  github: z.string().trim().min(1, "GitHub username or URL is required"),
});
