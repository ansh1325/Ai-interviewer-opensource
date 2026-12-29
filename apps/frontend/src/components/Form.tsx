import { useEffect, useState } from "react";
import { Input } from "../components/ui/input";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import axios from "axios";
import { BACKEND_URL } from "@/lib/config";
import { useNavigate } from "react-router";
import { Code2, Sparkles, Wifi, WifiOff } from "lucide-react";

const USERNAME_OR_URL_REGEX =
  /^(?:@?[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?|https?:\/\/(?:www\.)?github\.com\/[a-zA-Z0-9-]+\/?(?:.*)?)$/i;

export function Form() {
  const [github, setGithub] = useState("");
  const [loading, setLoading] = useState(false);
  const [statusMessage, setStatusMessage] = useState("Waking backend server...");
  const [backendReady, setBackendReady] = useState<"checking" | "online" | "offline">("checking");
  const [providers, setProviders] = useState<string[]>([]);
  const navigate = useNavigate();

  // Warm up free Render backend immediately on mount to eliminate cold-start surprises
  useEffect(() => {
    let active = true;
    const warmUp = async () => {
      try {
        const res = await axios.get(`${BACKEND_URL}/health`, { timeout: 55000 });
        if (!active) return;
        setBackendReady("online");
        setProviders(Array.isArray(res.data?.providers) ? res.data.providers : []);
        setStatusMessage("Engine Ready");
      } catch {
        if (!active) return;
        setBackendReady("offline");
        setStatusMessage("Server unreachable or waking slowly — submit to retry");
      }
    };
    warmUp();
    return () => {
      active = false;
    };
  }, []);

  async function startInterview(rawInput: string) {
    const cleaned = rawInput.trim();
    if (!cleaned || !USERNAME_OR_URL_REGEX.test(cleaned)) {
      toast.error("Enter a valid GitHub username (e.g. ansh1325) or URL (https://github.com/ansh1325).");
      return;
    }

    setLoading(true);
    const slowTimer = setTimeout(() => {
      toast.info("Waking Render free instance & analyzing GitHub repositories (~20-45s on cold start)...");
    }, 4500);

    try {
      const response = await axios.post(
        `${BACKEND_URL}/api/v1/pre-interview`,
        { github: cleaned },
        { timeout: 65000 }
      );
      navigate(`/interview/${response.data.id}`, {
        state: {
          repos: response.data.repos || [],
          username: response.data.username || "",
        },
      });
    } catch (e: any) {
      const msg =
        e?.response?.data?.message ||
        "Could not start interview. Please verify your GitHub username or wait a moment for the backend to wake up.";
      toast.error(msg);
    } finally {
      clearTimeout(slowTimer);
      setLoading(false);
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    startInterview(github);
  }

  return (
    <div className="min-h-screen w-screen overflow-x-hidden flex flex-col items-center justify-center bg-background relative font-sans px-4 py-8">
      <div className="absolute inset-0 bg-[linear-gradient(to_right,rgba(255,255,255,0.02)_1px,transparent_1px),linear-gradient(to_bottom,rgba(255,255,255,0.02)_1px,transparent_1px)] bg-[size:4rem_4rem] [mask-image:radial-gradient(ellipse_60%_50%_at_50%_50%,#000_70%,transparent_100%)] pointer-events-none" />
      <div className="absolute top-1/4 left-1/4 w-[500px] h-[500px] bg-primary/10 rounded-full blur-[140px] pointer-events-none" />
      <div className="absolute bottom-1/4 right-1/4 w-[400px] h-[400px] bg-accent/10 rounded-full blur-[120px] pointer-events-none" />

      <div className="z-10 w-full max-w-lg p-8 md:p-10 rounded-3xl bg-card border border-border shadow-[0_0_80px_-15px_rgba(99,102,241,0.15)] backdrop-blur-2xl flex flex-col items-center">
        <div className="mb-5 flex flex-wrap items-center justify-center gap-2">
          <div className="px-3.5 py-1 rounded-full bg-primary/10 border border-primary/20 text-[11px] font-semibold tracking-widest text-primary font-display uppercase">
            Voice + Text AI Interviewer
          </div>
          <div
            className={`px-3 py-1 rounded-full text-[11px] font-mono border flex items-center gap-1.5 ${
              backendReady === "online"
                ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-400"
                : backendReady === "checking"
                ? "bg-yellow-500/10 border-yellow-500/30 text-yellow-400"
                : "bg-red-500/10 border-red-500/30 text-red-400"
            }`}
          >
            {backendReady === "offline" ? <WifiOff className="w-3 h-3" /> : <Wifi className="w-3 h-3" />}
            <span>{statusMessage}</span>
          </div>
        </div>

        <div className="mb-7 text-center space-y-3">
          <h2 className="text-3xl md:text-5xl font-extrabold tracking-tight font-display bg-gradient-to-r from-foreground via-foreground/90 to-muted-foreground bg-clip-text text-transparent">
            AI Technical Interviewer
          </h2>
          <p className="text-sm text-muted-foreground max-w-sm mx-auto leading-relaxed">
            Enter any GitHub username or profile URL. The agent inspects real repositories and conducts an adaptive voice or text technical interview.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="w-full space-y-4">
          <div className="relative group">
            <div className="absolute -inset-0.5 bg-gradient-to-r from-primary to-accent rounded-2xl blur opacity-30 group-focus-within:opacity-70 group-hover:opacity-50 transition duration-500" />
            <div className="relative flex items-center">
              <Code2 className="w-5 h-5 text-muted-foreground absolute left-4 pointer-events-none" />
              <Input
                className="bg-background/80 border-border text-foreground placeholder:text-muted-foreground/50 h-14 pl-12 pr-4 rounded-2xl focus-visible:ring-primary/40 focus-visible:ring-[3px] focus-visible:border-primary transition-all text-base font-medium shadow-inner"
                placeholder="ansh1325 or https://github.com/ansh1325"
                value={github}
                onChange={(e) => setGithub(e.target.value)}
                disabled={loading}
              />
            </div>
          </div>

          <Button
            type="submit"
            className="w-full h-14 text-base font-bold rounded-2xl bg-primary hover:bg-primary/90 text-primary-foreground shadow-[0_4px_30px_rgba(99,102,241,0.3)] hover:shadow-[0_4px_40px_rgba(99,102,241,0.55)] transition-all duration-300 cursor-pointer font-display tracking-wide uppercase"
            disabled={loading}
          >
            {loading ? (
              <div className="flex items-center gap-3">
                <div className="w-5 h-5 rounded-full border-2 border-primary-foreground/30 border-t-primary-foreground animate-spin" />
                Syncing GitHub & Starting...
              </div>
            ) : (
              "Initialize Session"
            )}
          </Button>
        </form>

        <div className="w-full mt-4 pt-4 border-t border-border/60 flex flex-col sm:flex-row items-center justify-between gap-3">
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

          {providers.length > 0 && (
            <span className="text-[11px] font-mono text-muted-foreground">
              AI Cascade: {providers.join(" → ")}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
