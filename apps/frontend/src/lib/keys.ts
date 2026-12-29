export interface CustomKeyConfig {
  groqKey: string;
  geminiKey: string;
  openrouterKey: string;
}

const STORAGE_KEY = "ai_interviewer_custom_keys_v1";

export function loadCustomKeys(): CustomKeyConfig {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return { groqKey: "", geminiKey: "", openrouterKey: "" };
    const parsed = JSON.parse(raw);
    return {
      groqKey: typeof parsed.groqKey === "string" ? parsed.groqKey : "",
      geminiKey: typeof parsed.geminiKey === "string" ? parsed.geminiKey : "",
      openrouterKey: typeof parsed.openrouterKey === "string" ? parsed.openrouterKey : "",
    };
  } catch {
    return { groqKey: "", geminiKey: "", openrouterKey: "" };
  }
}

export function saveCustomKeys(cfg: CustomKeyConfig): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
  } catch {}
}

export function buildKeyHeaders(cfg?: CustomKeyConfig): Record<string, string> {
  const keys = cfg || loadCustomKeys();
  const headers: Record<string, string> = {};
  if (keys.groqKey.trim()) headers["x-groq-key"] = keys.groqKey.trim();
  if (keys.geminiKey.trim()) headers["x-gemini-key"] = keys.geminiKey.trim();
  if (keys.openrouterKey.trim()) headers["x-openrouter-key"] = keys.openrouterKey.trim();
  return headers;
}
