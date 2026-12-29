import { useEffect, useState } from "react";
import { Input } from "../components/ui/input";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import axios from "axios";
import { BACKEND_URL } from "@/lib/config";
import { buildKeyHeaders, loadCustomKeys, saveCustomKeys, type CustomKeyConfig } from "@/lib/keys";
import { useNavigate } from "react-router";
import { Code2, KeyRound, Sparkles, Wifi, WifiOff, ChevronDown, ChevronUp } from "lucide-react";

const USERNAME_OR_URL_REGEX =
  /^(?:@?[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?|https?:\/\/(?:www\.)?github\.com\/[a-zA-Z0-9-]+\/?(?:.*)?)$/i;

const TRACKS = [
  { id: "fullstack", label: "Full-Stack Systems" },
  { id: "ai-ml", label: "AI / ML & RAG" },
  { id: "backend", label: "Backend & DBs" },
  { id: "frontend", label: "Frontend React / TS" },
  { id: "staff-review", label: "Client / Staff Review" },
] as const;

const DIFFICULTIES = [
  { id: "junior", label: "Intern / Junior" },
  { id: "mid", label: "Mid-Level" },
  { id: "senior", label: "Senior / Staff" },
] as const;

function normalizeGithubInput(raw: string): string {
  const cleaned = raw.trim().replace(/\/+$/, "");
  if (!cleaned) return "";
  if (cleaned.startsWith("http://") || cleaned.startsWith("https://")) return cleaned;
  const handle = cleaned.replace(/^@/, "").replace(/^github\.com\//i, "");
  return `https://github.com/${handle}`;
}

export function Form() {
  const [github, setGithub] = useState("");
  const [track, setTrack] = useState<string>("fullstack");
  const [difficulty, setDifficulty] = useState<string>("mid");
  const [customContext, setCustomContext] = useState("");
  const [showBrief, setShowBrief] = useState(false);
  const [showKeys, setShowKeys] = useState(false);
  const [keyConfig, setKeyConfig] = useState<CustomKeyConfig>(() => loadCustomKeys());
  const [loading, setLoading] = useState(false);
  const [statusMessage, setStatusMessage] = useState("Waking backend server...");
  const [backendReady, setBackendReady] = useState<"checking" | "online" | "legacy" | "offline">("checking");
  const [providers, setProviders] = useState<string[]>([]);
  const navigate = useNavigate();

  const checkHealth = async (keysOverride?: CustomKeyConfig) => {
    try {
      const res = await axios.get(`${BACKEND_URL}/health`, {
        timeout: 55000,
        headers: buildKeyHeaders(keysOverride),
      });
      setBackendReady("online");
      const activeList = Array.isArray(res.data?.providers) ? res.data.providers : [];
      setProviders(activeList);
      setStatusMessage(
        activeList.length > 0 ? "Engine Online" : "Online (No LLM keys on server — add free key or fallback runs)"
      );
    } catch (err: any) {
      if (err?.response?.status === 404) {
        setBackendReady("legacy");
        setStatusMessage("Backend awaiting redeploy on Render (legacy API active)");
      } else {
        setBackendReady("offline");
        setStatusMessage("Server sleeping or unreachable — submit to wake");
      }
    }
  };

  useEffect(() => {
    checkHealth();
  }, []);

  async function startInterview(rawInput: string) {
    const cleaned = rawInput.trim();
    if (!cleaned || !USERNAME_OR_URL_REGEX.test(cleaned)) {
      toast.error("Enter a valid GitHub username (e.g. ansh1325) or URL (https://github.com/ansh1325).");
      return;
    }

    const normalizedUrl = normalizeGithubInput(cleaned);
    setLoading(true);
    const slowTimer = setTimeout(() => {
      toast.info("Waking Render free instance & analyzing GitHub READMEs/dependencies (~20-45s on cold start)...", {
        id: "wake-render-toast",
      });
    }, 4500);

    try {
      const response = await axios.post(
        `${BACKEND_URL}/api/v1/pre-interview`,
        {
          github: normalizedUrl,
          track,
          difficulty,
          customContext: customContext.trim(),
        },
        {
          timeout: 65000,
          headers: buildKeyHeaders(keyConfig),
        }
      );
      toast.dismiss("wake-render-toast");
      navigate(`/interview/${response.data.id}`, {
        state: {
          repos: response.data.repos || [],
          username: response.data.username || cleaned.replace(/^@/, ""),
          track,
          difficulty,
        },
      });
    } catch (e: any) {
      toast.dismiss("wake-render-toast");
      const msg =
        e?.response?.data?.message ||
        "Could not start interview. Please verify your GitHub username or wait a moment for the backend to wake up.";
      toast.error(msg);
    } finally {
      clearTimeout(slowTimer);
      toast.dismiss("wake-render-toast");
      setLoading(false);
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    startInterview(github);
  }

  function handleSaveKeys() {
    saveCustomKeys(keyConfig);
    setShowKeys(false);
    toast.success("Custom session API keys saved in this browser tab.");
    checkHealth(keyConfig);
  }

  return (
    <div className="min-h-screen w-screen overflow-x-hidden flex flex-col items-center justify-center bg-background relative font-sans px-4 py-8">
      <div className="absolute inset-0 bg-[linear-gradient(to_right,rgba(255,255,255,0.02)_1px,transparent_1px),linear-gradient(to_bottom,rgba(255,255,255,0.02)_1px,transparent_1px)] bg-[size:4rem_4rem] [mask-image:radial-gradient(ellipse_60%_50%_at_50%_50%,#000_70%,transparent_100%)] pointer-events-none" />
      <div className="absolute top-1/4 left-1/4 w-[500px] h-[500px] bg-primary/10 rounded-full blur-[140px] pointer-events-none" />
      <div className="absolute bottom-1/4 right-1/4 w-[400px] h-[400px] bg-accent/10 rounded-full blur-[120px] pointer-events-none" />

      <div className="z-10 w-full max-w-xl p-7 md:p-9 rounded-3xl bg-card border border-border shadow-[0_0_80px_-15px_rgba(99,102,241,0.15)] backdrop-blur-2xl flex flex-col items-center">
        <div className="mb-4 flex flex-wrap items-center justify-center gap-2">
          <div className="px-3 py-1 rounded-full bg-primary/10 border border-primary/20 text-[11px] font-semibold tracking-widest text-primary font-display uppercase">
            Voice + Text AI Interviewer
          </div>
          <div
            className={`px-3 py-1 rounded-full text-[11px] font-mono border flex items-center gap-1.5 ${
              backendReady === "online"
                ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-400"
                : backendReady === "legacy" || backendReady === "checking"
                ? "bg-yellow-500/10 border-yellow-500/30 text-yellow-400"
                : "bg-red-500/10 border-red-500/30 text-red-400"
            }`}
          >
            {backendReady === "offline" ? <WifiOff className="w-3 h-3" /> : <Wifi className="w-3 h-3" />}
            <span>{statusMessage}</span>
          </div>
        </div>

        <div className="mb-6 text-center space-y-2">
          <h2 className="text-3xl md:text-5xl font-extrabold tracking-tight font-display bg-gradient-to-r from-foreground via-foreground/90 to-muted-foreground bg-clip-text text-transparent">
            AI Technical Interviewer
          </h2>
          <p className="text-sm text-muted-foreground max-w-md mx-auto leading-relaxed">
            Reads real GitHub repositories, READMEs, and dependency manifests to conduct an adaptive voice or text technical interview tailored to your target role.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="w-full space-y-4">
          <div className="relative group">
            <div className="absolute -inset-0.5 bg-gradient-to-r from-primary to-accent rounded-2xl blur opacity-30 group-focus-within:opacity-70 group-hover:opacity-50 transition duration-500" />
            <div className="relative flex items-center">
              <Code2 className="w-5 h-5 text-muted-foreground absolute left-4 pointer-events-none" />
              <Input
                id="github-input"
                name="github"
                aria-label="GitHub username or URL"
                className="bg-background/80 border-border text-foreground placeholder:text-muted-foreground/50 h-13 pl-12 pr-4 rounded-2xl focus-visible:ring-primary/40 focus-visible:ring-[3px] focus-visible:border-primary transition-all text-base font-medium shadow-inner"
                placeholder="ansh1325 or https://github.com/ansh1325"
                value={github}
                onChange={(e) => setGithub(e.target.value)}
                disabled={loading}
              />
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-wider text-muted-foreground">
              <span>Interview Track</span>
              <span>Level: {DIFFICULTIES.find((d) => d.id === difficulty)?.label}</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {TRACKS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTrack(t.id)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition-colors cursor-pointer ${
                    track === t.id
                      ? "bg-primary/20 border-primary text-primary"
                      : "bg-white/[0.03] border-white/10 text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <div className="flex gap-1.5 pt-1">
              {DIFFICULTIES.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => setDifficulty(d.id)}
                  className={`flex-1 py-1.5 rounded-xl text-[11px] font-mono border transition-colors cursor-pointer ${
                    difficulty === d.id
                      ? "bg-accent/20 border-accent text-accent"
                      : "bg-white/[0.02] border-white/10 text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {d.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <button
              type="button"
              onClick={() => setShowBrief((v) => !v)}
              className="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1 cursor-pointer"
            >
              {showBrief ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              <span>Optional: Paste Target Job Description or Client Project Brief</span>
            </button>
            {showBrief && (
              <textarea
                id="custom-context"
                name="customContext"
                rows={3}
                value={customContext}
                onChange={(e) => setCustomContext(e.target.value)}
                placeholder="e.g., Building multi-tenant RAG backend with FastAPI, Qdrant, PostgreSQL, or React 19 dashboard..."
                className="mt-2 w-full rounded-xl bg-background/80 border border-border px-3.5 py-2.5 text-xs text-foreground placeholder:text-muted-foreground/50 focus:outline-none focus:border-primary"
              />
            )}
          </div>

          <Button
            type="submit"
            className="w-full h-13 text-base font-bold rounded-2xl bg-primary hover:bg-primary/90 text-primary-foreground shadow-[0_4px_30px_rgba(99,102,241,0.3)] hover:shadow-[0_4px_40px_rgba(99,102,241,0.55)] transition-all duration-300 cursor-pointer font-display tracking-wide uppercase"
            disabled={loading}
          >
            {loading ? (
              <div className="flex items-center gap-3">
                <div className="w-5 h-5 rounded-full border-2 border-primary-foreground/30 border-t-primary-foreground animate-spin" />
                Inspecting Codebases & Starting...
              </div>
            ) : (
              "Initialize Session"
            )}
          </Button>
        </form>

        <div className="w-full mt-4 pt-4 border-t border-border/60 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            disabled={loading}
            onClick={() => {
              setGithub("https://github.com/ansh1325");
              startInterview("https://github.com/ansh1325");
            }}
            className="text-xs font-medium text-primary hover:text-primary/80 flex items-center gap-1.5 cursor-pointer py-1 px-2 rounded-lg hover:bg-primary/10 transition-colors"
          >
            <Sparkles className="w-3.5 h-3.5" />
            Quick Demo with @ansh1325
          </button>

          <div className="flex items-center gap-3">
            {providers.length > 0 && (
              <span className="text-[11px] font-mono text-muted-foreground">
                AI: {providers.join(" → ")}
              </span>
            )}
            <button
              type="button"
              onClick={() => setShowKeys((v) => !v)}
              className="text-[11px] font-mono text-muted-foreground hover:text-foreground flex items-center gap-1 py-1 px-2 rounded-lg bg-white/[0.04] border border-white/10 cursor-pointer"
            >
              <KeyRound className="w-3 h-3" />
              API Keys
            </button>
          </div>
        </div>

        {showKeys && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSaveKeys();
            }}
            className="w-full mt-3 p-4 rounded-2xl bg-background/90 border border-border space-y-2.5 text-xs"
          >
            <p className="text-muted-foreground">
              Optional free-tier keys stored only in this browser tab (
              <code className="px-1 py-0.5 rounded bg-white/10 font-mono text-[11px] text-foreground">sessionStorage</code>
              ) for zero-rate-limit demos:
            </p>
            <Input
              id="groq-key"
              type="password"
              autoComplete="off"
              placeholder="Groq API Key (gsk_...) — console.groq.com"
              value={keyConfig.groqKey}
              onChange={(e) => setKeyConfig({ ...keyConfig, groqKey: e.target.value })}
              className="h-9 text-xs"
            />
            <Input
              id="gemini-key"
              type="password"
              autoComplete="off"
              placeholder="Gemini API Key (AIza...) — aistudio.google.com"
              value={keyConfig.geminiKey}
              onChange={(e) => setKeyConfig({ ...keyConfig, geminiKey: e.target.value })}
              className="h-9 text-xs"
            />
            <Input
              id="openrouter-key"
              type="password"
              autoComplete="off"
              placeholder="OpenRouter Key (sk-or-...) — openrouter.ai"
              value={keyConfig.openrouterKey}
              onChange={(e) => setKeyConfig({ ...keyConfig, openrouterKey: e.target.value })}
              className="h-9 text-xs"
            />
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="outline" size="sm" onClick={() => setShowKeys(false)}>
                Close
              </Button>
              <Button type="submit" size="sm">
                Save Session Keys
              </Button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
