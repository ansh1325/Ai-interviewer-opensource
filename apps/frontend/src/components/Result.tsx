import { BACKEND_URL } from "@/lib/config";
import { buildKeyHeaders } from "@/lib/keys";
import axios from "axios";
import { useState, useEffect, useCallback } from "react";
import { useParams, useNavigate } from "react-router";
import { Award, MessageSquare, ChevronLeft, BarChart3, CornerDownRight, RefreshCw } from "lucide-react";

interface ResultData {
  transcript: { type: "User" | "Assistant"; content: string; createdAt: string }[];
  repos?: { name: string; language?: string; starCount?: number }[];
  score: number;
  feedback: string;
  status: "InProgress" | "Pre" | "Done";
}

export function Result() {
  const { interviewId } = useParams();
  const navigate = useNavigate();
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<ResultData>({
    score: 0,
    feedback: "",
    transcript: [],
    repos: [],
    status: "Pre",
  });

  const fetchResult = useCallback(async () => {
    if (!interviewId) return;
    try {
      setErrorMsg(null);
      const response = await axios.get(`${BACKEND_URL}/api/v1/result/${interviewId}`, {
        timeout: 25000,
        headers: buildKeyHeaders(),
      });
      setResult(response.data);
      return response.data?.status;
    } catch (err: any) {
      setErrorMsg(err?.response?.data?.message || "Failed to load evaluation report from backend.");
      return "Error";
    }
  }, [interviewId]);

  useEffect(() => {
    let active = true;
    let intervalId: ReturnType<typeof setInterval> | null = null;

    fetchResult().then((status) => {
      if (!active || status === "Done") return;
      intervalId = setInterval(async () => {
        const nextStatus = await fetchResult();
        if (nextStatus === "Done" && intervalId) {
          clearInterval(intervalId);
        }
      }, 4500);
    });

    return () => {
      active = false;
      if (intervalId) clearInterval(intervalId);
    };
  }, [fetchResult]);

  return (
    <div className="min-h-screen w-screen overflow-x-hidden bg-background text-foreground pb-20 font-sans selection:bg-primary/30">
      <div className="absolute inset-0 bg-[linear-gradient(to_right,rgba(255,255,255,0.01)_1px,transparent_1px),linear-gradient(to_bottom,rgba(255,255,255,0.01)_1px,transparent_1px)] bg-[size:4rem_4rem] pointer-events-none" />
      <div className="absolute top-0 right-1/4 w-[500px] h-[500px] bg-primary/5 rounded-full blur-[140px] pointer-events-none" />
      <div className="absolute bottom-10 left-1/4 w-[400px] h-[400px] bg-accent/5 rounded-full blur-[120px] pointer-events-none" />

      <header className="relative z-10 max-w-5xl mx-auto px-6 pt-10 pb-6 flex items-center justify-between">
        <button
          onClick={() => navigate("/")}
          className="flex items-center gap-2 text-sm font-semibold text-muted-foreground hover:text-foreground transition-colors group cursor-pointer"
        >
          <ChevronLeft className="w-4 h-4 group-hover:-translate-x-1 transition-transform" />
          New Interview
        </button>

        <div className="flex items-center gap-2 text-xs font-mono px-3 py-1 bg-white/5 border border-white/10 rounded-md text-muted-foreground">
          Session: {interviewId?.slice(0, 12)}...
        </div>
      </header>

      <div className="relative z-10 max-w-4xl mx-auto px-6 space-y-10">
        <div className="text-center space-y-3">
          <h1 className="text-3xl md:text-5xl font-black font-display tracking-tight bg-gradient-to-r from-foreground via-foreground/90 to-muted-foreground bg-clip-text text-transparent">
            Interview Performance Report
          </h1>
          <p className="text-muted-foreground text-sm tracking-wide">
            Rubric evaluation based strictly on your captured responses and repository context.
          </p>
        </div>

        {errorMsg ? (
          <div className="flex flex-col items-center justify-center py-16 px-6 space-y-4 bg-card border border-red-500/30 rounded-3xl text-center">
            <p className="text-red-400 font-medium">{errorMsg}</p>
            <button
              onClick={fetchResult}
              className="px-4 py-2 rounded-xl bg-primary text-primary-foreground text-sm font-semibold flex items-center gap-2 cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              Retry Evaluation
            </button>
          </div>
        ) : result.status !== "Done" ? (
          <div className="flex flex-col items-center justify-center py-24 space-y-8 bg-card border border-border rounded-3xl backdrop-blur-xl">
            <div className="relative w-20 h-20">
              <div className="absolute inset-0 rounded-full border border-primary/20 bg-primary/5 animate-pulse" />
              <div className="absolute inset-0 rounded-full border-t-2 border-primary animate-spin" />
              <div className="absolute inset-3 rounded-full border-b-2 border-accent animate-[spin_3s_linear_infinite_reverse]" />
            </div>
            <div className="text-center space-y-2 max-w-xs">
              <h3 className="font-display font-bold text-lg text-white">Synthesizing Feedback</h3>
              <p className="text-sm text-muted-foreground animate-pulse">
                Grading transcript depth and engineering clarity...
              </p>
            </div>
          </div>
        ) : (
          <div className="space-y-10">
            <div className="bg-card border border-border rounded-3xl p-8 md:p-10 backdrop-blur-2xl shadow-2xl relative overflow-hidden">
              <div className="flex flex-col md:flex-row gap-8 items-center md:items-start relative z-10">
                <div className="relative w-32 h-32 md:w-36 md:h-36 flex-shrink-0 flex items-center justify-center">
                  <div className="absolute inset-0 rounded-full border border-primary/20 bg-primary/5 shadow-[0_0_40px_rgba(99,102,241,0.1)]" />
                  <div className="flex flex-col items-center justify-center">
                    <span className="text-5xl font-black font-display text-white tracking-tighter">
                      {result.score}
                    </span>
                    <span className="text-[10px] text-accent font-mono uppercase tracking-widest mt-1">
                      MAX 10
                    </span>
                  </div>
                </div>

                <div className="flex-1 space-y-4 text-center md:text-left">
                  <div className="flex items-center justify-center md:justify-start gap-2.5">
                    <Award className="w-5 h-5 text-primary" />
                    <h3 className="text-xl font-bold font-display text-white uppercase tracking-wider">
                      Evaluation & Verdict
                    </h3>
                  </div>
                  <p className="text-muted-foreground leading-relaxed text-base md:text-lg">
                    {result.feedback}
                  </p>
                  {result.repos && result.repos.length > 0 && (
                    <div className="flex flex-wrap gap-2 pt-2 justify-center md:justify-start">
                      {result.repos.slice(0, 5).map((r) => (
                        <span
                          key={r.name}
                          className="text-xs font-mono px-2.5 py-0.5 rounded-full bg-white/5 border border-white/10 text-muted-foreground"
                        >
                          {r.name} {r.language ? `· ${r.language}` : ""}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="space-y-6">
              <div className="flex items-center justify-between border-b border-border pb-4">
                <div className="flex items-center gap-3">
                  <MessageSquare className="w-5 h-5 text-accent" />
                  <h3 className="text-xl font-bold font-display text-white tracking-wide uppercase">
                    Session Transcript
                  </h3>
                </div>
                <span className="text-xs font-mono px-3 py-1 bg-white/5 border border-white/10 rounded-full text-muted-foreground">
                  {result.transcript.length} Messages Recorded
                </span>
              </div>

              {result.transcript.length === 0 ? (
                <div className="p-10 rounded-3xl bg-card border border-border text-center text-muted-foreground">
                  No conversation logs recorded in this session.
                </div>
              ) : (
                <div className="space-y-5">
                  {result.transcript.map((msg, idx) => {
                    const isAI = msg.type === "Assistant";
                    return (
                      <div
                        key={idx}
                        className={`flex gap-4 max-w-3xl ${isAI ? "mr-auto flex-row" : "ml-auto flex-row-reverse"}`}
                      >
                        <div
                          className={`w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0 shadow-md ${
                            isAI
                              ? "bg-primary/20 border border-primary/30 text-primary"
                              : "bg-accent/20 border border-accent/30 text-accent"
                          }`}
                        >
                          {isAI ? <BarChart3 className="w-4 h-4" /> : <CornerDownRight className="w-4 h-4" />}
                        </div>

                        <div
                          className={`p-5 rounded-2xl border text-sm md:text-base leading-relaxed ${
                            isAI
                              ? "bg-card border-border/80 text-foreground rounded-tl-none shadow-[0_4px_20px_rgba(0,0,0,0.15)]"
                              : "bg-white/[0.02] border-white/[0.05] text-white/90 rounded-tr-none"
                          }`}
                        >
                          <div className="flex items-center justify-between mb-2 gap-4">
                            <span
                              className={`text-[11px] font-bold font-display tracking-widest uppercase ${
                                isAI ? "text-primary" : "text-accent"
                              }`}
                            >
                              {isAI ? "AI Evaluator" : "Candidate"}
                            </span>
                          </div>
                          <p className="leading-relaxed break-words whitespace-pre-wrap">{msg.content}</p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
