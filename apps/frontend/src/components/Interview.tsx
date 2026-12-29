import { BACKEND_URL } from "@/lib/config";
import { useEffect, useRef, useState, useCallback } from "react";
import { useParams, useNavigate, useLocation } from "react-router";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { Cpu, Mic, Activity, Power, Volume2, Square, Send, Keyboard } from "lucide-react";

interface ChatTurn {
  role: "Assistant" | "User";
  content: string;
  meta?: string;
}

interface RepoBadge {
  name: string;
  language?: string;
  starCount?: number;
}

const BAR_WEIGHTS = [0.65, 0.9, 1.0, 0.85, 0.75, 0.6];

export function Interview() {
  const { interviewId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const routeState = (location.state as { repos?: RepoBadge[]; username?: string } | null) || null;

  const [userSpeaking, setUserSpeaking] = useState(false);
  const [aiSpeaking, setAiSpeaking] = useState(false);
  const [userVolume, setUserVolume] = useState(0);
  const [aiVolume, setAiVolume] = useState(0);
  const [sessionTime, setSessionTime] = useState("00:00");
  const [isRecording, setIsRecording] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isEnding, setIsEnding] = useState(false);
  const [micAvailable, setMicAvailable] = useState<boolean | null>(null);
  const [showTextInput, setShowTextInput] = useState(false);
  const [typedAnswer, setTypedAnswer] = useState("");
  const [liveSpeechDraft, setLiveSpeechDraft] = useState("");
  const [turnCount, setTurnCount] = useState(0);
  const [totalQuestions, setTotalQuestions] = useState(4);
  const [repos, setRepos] = useState<RepoBadge[]>(routeState?.repos || []);
  const [username, setUsername] = useState<string>(routeState?.username || "");
  const [activeProvider, setActiveProvider] = useState<string>("");
  const [aiText, setAiText] = useState<string>("Connecting to your AI Interviewer...");
  const [transcriptLog, setTranscriptLog] = useState<ChatTurn[]>([]);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const recognitionRef = useRef<any>(null);
  const speechTranscriptRef = useRef<string>("");
  const audioChunksRef = useRef<Blob[]>([]);
  const hasInitializedRef = useRef(false);

  useEffect(() => {
    let seconds = 0;
    const interval = setInterval(() => {
      seconds++;
      const mins = String(Math.floor(seconds / 60)).padStart(2, "0");
      const secs = String(seconds % 60).padStart(2, "0");
      setSessionTime(`${mins}:${secs}`);
    }, 1000);
    return () => clearInterval(interval);
  }, []);

  const speakText = useCallback((text: string) => {
    if (!("speechSynthesis" in window) || !text) return;

    const cleanText = text.replace(/[*#_`~]/g, "").trim();
    window.speechSynthesis.cancel();
    window.speechSynthesis.resume();

    const utterance = new SpeechSynthesisUtterance(cleanText);
    utterance.lang = "en-US";
    utterance.rate = 1.0;
    utterance.pitch = 1.0;

    const voices = window.speechSynthesis.getVoices();
    if (voices.length > 0) {
      const englishVoice = voices.find((v) => v.lang.startsWith("en") || v.lang.includes("en"));
      if (englishVoice) utterance.voice = englishVoice;
    }

    utterance.onstart = () => {
      setAiSpeaking(true);
      setAiVolume(60);
    };
    utterance.onend = () => {
      setAiSpeaking(false);
      setAiVolume(0);
    };
    utterance.onerror = () => {
      setAiSpeaking(false);
      setAiVolume(0);
    };

    window.speechSynthesis.speak(utterance);
  }, []);

  useEffect(() => {
    if ("speechSynthesis" in window) {
      window.speechSynthesis.getVoices();
      window.speechSynthesis.onvoiceschanged = () => {
        window.speechSynthesis.getVoices();
      };
    }
  }, []);

  // Fetch initial interviewer question
  useEffect(() => {
    if (hasInitializedRef.current || !interviewId) return;
    hasInitializedRef.current = true;

    let isMounted = true;
    const initInterviewGreeting = async () => {
      try {
        setIsProcessing(true);
        const res = await fetch(`${BACKEND_URL}/api/v1/session/${interviewId}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ isInitial: true }),
        });

        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }

        const data = await res.json();
        if (!isMounted) return;

        if (Array.isArray(data.repos) && data.repos.length > 0) setRepos(data.repos);
        if (data.username) setUsername(data.username);
        if (typeof data.turnCount === "number") setTurnCount(data.turnCount);
        if (typeof data.totalQuestions === "number") setTotalQuestions(data.totalQuestions);
        if (data.provider) setActiveProvider(`${data.provider}${data.model ? ` · ${data.model}` : ""}`);

        if (data.text) {
          setAiText(data.text);
          setTranscriptLog([{ role: "Assistant", content: data.text }]);
          speakText(data.text);
        }
      } catch (err) {
        console.error("Initial greeting error:", err);
        if (isMounted) {
          setAiText("Failed to reach backend server. You can refresh or use Type Answer to retry.");
          toast.error("Failed to connect to the interview backend.");
        }
      } finally {
        if (isMounted) setIsProcessing(false);
      }
    };

    initInterviewGreeting();
    return () => {
      isMounted = false;
    };
  }, [interviewId, speakText]);

  // Passive microphone level setup — cleanly falls back to Type mode if no mic/permission
  useEffect(() => {
    let animationFrameId: number;
    let audioCtx: AudioContext | null = null;
    let localStream: MediaStream | null = null;
    let cancelled = false;

    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setMicAvailable(false);
        setShowTextInput(true);
        return;
      }

      try {
        localStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (cancelled) {
          localStream.getTracks().forEach((t) => t.stop());
          return;
        }
        mediaStreamRef.current = localStream;
        setMicAvailable(true);

        audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
        const userSource = audioCtx.createMediaStreamSource(localStream);
        const userAnalyser = audioCtx.createAnalyser();
        userAnalyser.fftSize = 64;
        userSource.connect(userAnalyser);
        const userBuffer = new Uint8Array(userAnalyser.frequencyBinCount);

        const checkSpeech = () => {
          userAnalyser.getByteFrequencyData(userBuffer);
          let userSum = 0;
          for (let i = 0; i < userBuffer.length; i++) {
            userSum += userBuffer[i] || 0;
          }
          const userAvg = userSum / Math.max(1, userBuffer.length);
          const normUserVol = Math.min(100, Math.round((userAvg / 128) * 100));
          setUserVolume(normUserVol);
          setUserSpeaking(normUserVol > 12);
          animationFrameId = requestAnimationFrame(checkSpeech);
        };
        checkSpeech();
      } catch {
        if (!cancelled) {
          setMicAvailable(false);
          setShowTextInput(true);
        }
      }
    })();

    return () => {
      cancelled = true;
      cancelAnimationFrame(animationFrameId);
      if (audioCtx) audioCtx.close().catch(() => {});
      if (localStream) localStream.getTracks().forEach((t) => t.stop());
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {}
      }
      if ("speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const submitPayloadToSession = async (payload: { audio?: string; mimeType?: string; transcript?: string }) => {
    setIsProcessing(true);
    try {
      const res = await fetch(`${BACKEND_URL}/api/v1/session/${interviewId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || "Could not process your response. Please try again or type your answer.");
        setShowTextInput(true);
        return;
      }

      const capturedAnswer = data.userTranscript || payload.transcript || "(Voice response)";
      if (typeof data.turnCount === "number") setTurnCount(data.turnCount);
      if (data.provider) setActiveProvider(`${data.provider}${data.model ? ` · ${data.model}` : ""}`);

      setTranscriptLog((prev) => [
        ...prev,
        { role: "User", content: capturedAnswer, meta: data.sttProvider },
        ...(data.text ? [{ role: "Assistant" as const, content: data.text }] : []),
      ]);

      if (data.text) {
        setAiText(data.text);
        speakText(data.text);
      }

      if (data.isComplete) {
        toast.success("Interview questions complete! Click End Session to view your rubric score.");
      }
    } catch (err) {
      console.error("Send answer failed:", err);
      toast.error("Network error submitting your answer. Please retry.");
    } finally {
      setIsProcessing(false);
    }
  };

  const sendAudio = async (audioBlob: Blob, browserCaption: string) => {
    if (audioBlob.size < 800 && !browserCaption.trim()) {
      toast.warning("Recording was too short or silent. Speak longer or type your answer below.");
      setShowTextInput(true);
      return;
    }

    const reader = new FileReader();
    const base64Audio = await new Promise<string>((resolve, reject) => {
      reader.onloadend = () => {
        const res = reader.result as string;
        const parts = res.split(",");
        resolve(parts[1] || "");
      };
      reader.onerror = reject;
      reader.readAsDataURL(audioBlob);
    });

    await submitPayloadToSession({
      audio: base64Audio,
      mimeType: audioBlob.type || "audio/webm",
      transcript: browserCaption.trim(),
    });
  };

  const startLiveCaptions = () => {
    speechTranscriptRef.current = "";
    setLiveSpeechDraft("");
    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) return;

    try {
      const rec = new SpeechRec();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = "en-US";
      rec.onresult = (event: any) => {
        let combined = "";
        for (let i = 0; i < event.results.length; i++) {
          combined += event.results[i][0].transcript + " ";
        }
        speechTranscriptRef.current = combined.trim();
        setLiveSpeechDraft(combined.trim());
      };
      rec.onerror = () => {};
      rec.start();
      recognitionRef.current = rec;
    } catch {}
  };

  const stopLiveCaptions = () => {
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {}
      recognitionRef.current = null;
    }
  };

  const toggleRecording = () => {
    if (isProcessing || isEnding) return;

    if (isRecording && mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      stopLiveCaptions();
      mediaRecorderRef.current.stop();
      setIsRecording(false);
      return;
    }

    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }

    audioChunksRef.current = [];
    navigator.mediaDevices
      .getUserMedia({ audio: true })
      .then((stream) => {
        setMicAvailable(true);
        const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
          ? "audio/webm;codecs=opus"
          : MediaRecorder.isTypeSupported("audio/webm")
          ? "audio/webm"
          : "audio/mp4";

        const recorder = new MediaRecorder(stream, { mimeType });
        mediaRecorderRef.current = recorder;

        recorder.ondataavailable = (e) => {
          if (e.data && e.data.size > 0) audioChunksRef.current.push(e.data);
        };

        recorder.onstop = () => {
          const blob = new Blob(audioChunksRef.current, { type: mimeType });
          stream.getTracks().forEach((t) => t.stop());
          const caption = speechTranscriptRef.current;
          setLiveSpeechDraft("");
          sendAudio(blob, caption);
        };

        startLiveCaptions();
        recorder.start();
        setIsRecording(true);
      })
      .catch(() => {
        setMicAvailable(false);
        setShowTextInput(true);
        toast.info("Microphone unavailable — switched to text response mode.");
      });
  };

  const handleTextSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = typedAnswer.trim();
    if (!text || isProcessing) return;
    setTypedAnswer("");
    await submitPayloadToSession({ transcript: text });
  };

  const handleEndSession = async () => {
    if (isEnding) return;
    setIsEnding(true);
    stopLiveCaptions();
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      try {
        mediaRecorderRef.current.stop();
      } catch {}
    }
    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    try {
      await fetch(`${BACKEND_URL}/api/v1/result/${interviewId}/evaluate`, { method: "POST" });
    } catch {
      // Result page will also retry evaluation safely
    }
    navigate(`/result/${interviewId}`);
  };

  return (
    <div className="min-h-screen w-screen bg-background overflow-x-hidden flex flex-col justify-between relative font-sans text-foreground">
      <div className="absolute inset-0 bg-[linear-gradient(to_right,rgba(255,255,255,0.01)_1px,transparent_1px),linear-gradient(to_bottom,rgba(255,255,255,0.01)_1px,transparent_1px)] bg-[size:3rem_3rem] pointer-events-none" />
      <div className="absolute top-0 left-1/2 -translate-x-1/2 w-2/3 h-[250px] bg-primary/5 rounded-full blur-[100px] pointer-events-none" />

      <header className="z-10 px-4 md:px-8 py-4 border-b border-border bg-background/60 backdrop-blur-md flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="w-2.5 h-2.5 rounded-full bg-primary animate-pulse" />
          <span className="font-display font-bold tracking-widest text-xs md:text-sm text-foreground/80 uppercase">
            Technical Session
          </span>
          {username && (
            <span className="text-xs px-2.5 py-0.5 rounded-md bg-primary/10 border border-primary/20 text-primary font-mono">
              @{username}
            </span>
          )}
          <span className="text-xs px-2.5 py-0.5 rounded-md bg-white/5 border border-white/10 text-muted-foreground font-mono">
            Turn {Math.min(turnCount + 1, totalQuestions)}/{totalQuestions}
          </span>
        </div>

        <div className="flex items-center gap-3">
          {activeProvider && (
            <span className="hidden sm:inline-block text-[11px] font-mono px-2.5 py-1 rounded-md bg-white/5 border border-white/10 text-muted-foreground">
              {activeProvider}
            </span>
          )}
          <div className="flex items-center gap-2 px-3 py-1 rounded-full bg-white/5 border border-white/10 font-mono text-xs md:text-sm text-muted-foreground">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-ping" />
            LIVE: {sessionTime}
          </div>
        </div>
      </header>

      {repos.length > 0 && (
        <div className="z-10 max-w-6xl mx-auto w-full px-4 md:px-8 pt-3 flex flex-wrap items-center justify-center gap-2">
          <span className="text-[11px] font-mono text-muted-foreground uppercase tracking-wider">Synced GitHub Repos:</span>
          {repos.slice(0, 5).map((r) => (
            <span
              key={r.name}
              className="text-[11px] font-mono px-2.5 py-0.5 rounded-full bg-white/5 border border-white/10 text-foreground/80"
            >
              {r.name} {r.language ? `(${r.language})` : ""}
            </span>
          ))}
        </div>
      )}

      <main className="z-10 flex-1 flex flex-col lg:flex-row items-center justify-center gap-10 lg:gap-16 max-w-6xl mx-auto w-full px-4 md:px-6 py-6">
        <div className="flex flex-col items-center gap-5 flex-1 max-w-md w-full">
          <div className="text-center">
            <span className="text-xs font-semibold tracking-widest text-primary/80 font-display uppercase">
              INTERVIEW CONDUCTOR
            </span>
            <h3 className="text-2xl font-black font-display text-white mt-1">AI Evaluator</h3>
          </div>

          <div className="relative w-48 h-48 md:w-56 md:h-56 flex items-center justify-center">
            <div
              className="absolute inset-0 rounded-full border border-primary/20 bg-primary/5 transition-transform duration-100 ease-out"
              style={{ transform: `scale(${1.0 + (aiVolume / 100) * 0.4})`, opacity: aiSpeaking ? 0.8 : 0.2 }}
            />
            <div className="absolute inset-4 rounded-full border border-white/5 bg-card/60 backdrop-blur-xl flex items-center justify-center shadow-2xl">
              <div className="absolute inset-4 rounded-full border border-dashed border-primary/30 animate-radar-scan" style={{ animationDuration: "12s" }} />
              <div
                className="w-24 h-24 rounded-full bg-gradient-to-tr from-primary via-primary/80 to-accent flex items-center justify-center transition-transform duration-75 shadow-[0_0_50px_rgba(99,102,241,0.4)]"
                style={{ transform: `scale(${1.0 + (aiVolume / 100) * 0.2})` }}
              >
                <Cpu className="w-10 h-10 text-white" />
              </div>
            </div>
          </div>

          <div className="h-8 flex items-center justify-center">
            {isProcessing ? (
              <div className="flex items-center gap-2 px-4 py-1 rounded-full bg-yellow-500/10 border border-yellow-500/30 text-xs font-bold uppercase tracking-widest text-yellow-400">
                <div className="w-3.5 h-3.5 border-2 border-yellow-400 border-t-transparent rounded-full animate-spin" />
                Evaluating & Thinking...
              </div>
            ) : aiSpeaking ? (
              <div className="flex items-center gap-2 px-4 py-1 rounded-full bg-primary/10 border border-primary/30 text-xs font-bold uppercase tracking-widest text-primary">
                <Volume2 className="w-3.5 h-3.5 animate-bounce" />
                AI Speaking
              </div>
            ) : (
              <div className="text-xs text-muted-foreground uppercase tracking-widest font-mono">
                Ready for Your Answer
              </div>
            )}
          </div>

          <div className="w-full px-4 py-3.5 rounded-2xl bg-white/5 border border-white/10 text-sm text-foreground/95 text-center shadow-lg leading-relaxed">
            <p>{aiText}</p>
            <button
              type="button"
              onClick={() => speakText(aiText)}
              className="mt-2 text-[11px] text-primary/80 hover:text-primary flex items-center justify-center gap-1.5 mx-auto py-1 px-2.5 rounded-md hover:bg-white/5 transition-colors cursor-pointer"
            >
              <Volume2 className="w-3.5 h-3.5" />
              <span>Replay Voice</span>
            </button>
          </div>
        </div>

        <div className="hidden lg:flex flex-col items-center justify-center w-24 relative">
          <span className="text-[10px] font-mono text-muted-foreground/40 uppercase tracking-widest mb-3">
            {isRecording ? "Recording" : "Link"}
          </span>
          <div className="w-full h-[2px] bg-border relative overflow-hidden rounded-full">
            <div
              className="absolute h-full w-10 bg-gradient-to-r from-transparent via-primary to-transparent"
              style={{
                animation: "shimmer 1.5s infinite linear",
                animationDuration: isRecording ? "0.5s" : "2s",
              }}
            />
          </div>
          <Activity className="w-5 h-5 text-muted-foreground/30 mt-3 animate-pulse" />
        </div>

        <div className="flex flex-col items-center gap-5 flex-1 max-w-md w-full">
          <div className="text-center">
            <span className="text-xs font-semibold tracking-widest text-accent/80 font-display uppercase">
              CANDIDATE RESPONSE
            </span>
            <h3 className="text-2xl font-black font-display text-white mt-1">You (Candidate)</h3>
          </div>

          <div className="relative w-48 h-48 md:w-56 md:h-56 flex items-center justify-center">
            <div
              className="absolute inset-0 rounded-full border border-accent/20 bg-accent/5 transition-transform duration-100 ease-out"
              style={{ transform: `scale(${1.0 + (userVolume / 100) * 0.4})`, opacity: userSpeaking ? 0.8 : 0.2 }}
            />
            <div className="absolute inset-4 rounded-full border border-white/5 bg-card/60 backdrop-blur-xl flex items-center justify-center shadow-2xl">
              <div className="flex items-center justify-center gap-2 h-16 w-32 relative z-10">
                {BAR_WEIGHTS.map((weight, i) => {
                  const heightPx = userSpeaking
                    ? Math.max(10, Math.round(52 * ((userVolume / 100) * 0.9 + 0.2) * weight))
                    : 8;
                  return (
                    <div
                      key={i}
                      className="w-2.5 bg-gradient-to-t from-accent/50 to-accent rounded-full transition-all duration-100 ease-out"
                      style={{
                        height: `${heightPx}px`,
                        opacity: userSpeaking ? 0.95 : 0.35,
                      }}
                    />
                  );
                })}
              </div>
            </div>
          </div>

          {liveSpeechDraft && (
            <div className="w-full px-3 py-2 rounded-xl bg-accent/10 border border-accent/20 text-xs text-accent text-center">
              Live Caption: "{liveSpeechDraft}"
            </div>
          )}

          {transcriptLog.length > 1 && (
            <div className="w-full max-h-40 overflow-y-auto px-3 py-2.5 rounded-xl bg-white/[0.03] border border-white/10 space-y-2 text-xs">
              {transcriptLog.slice(-4).map((t, idx) => (
                <div key={idx} className={t.role === "Assistant" ? "text-muted-foreground" : "text-accent"}>
                  <span className="font-bold uppercase mr-1.5">{t.role === "Assistant" ? "AI:" : "You:"}</span>
                  <span>{t.content}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </main>

      <footer className="z-10 px-4 md:px-8 py-4 border-t border-border bg-background/70 backdrop-blur-md space-y-3">
        {showTextInput && (
          <form onSubmit={handleTextSubmit} className="max-w-4xl mx-auto flex gap-2">
            <input
              type="text"
              value={typedAnswer}
              onChange={(e) => setTypedAnswer(e.target.value)}
              disabled={isProcessing || isEnding}
              placeholder="Type your technical answer (works even without a microphone)..."
              className="flex-1 h-11 px-4 rounded-xl bg-white/5 border border-white/15 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary"
            />
            <Button
              type="submit"
              disabled={isProcessing || !typedAnswer.trim() || isEnding}
              className="h-11 px-4 rounded-xl bg-primary text-primary-foreground cursor-pointer flex items-center gap-1.5"
            >
              <Send className="w-4 h-4" />
              Send
            </Button>
          </form>
        )}

        <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-3">
          <p className="text-xs text-muted-foreground text-center sm:text-left">
            {isRecording
              ? "Recording voice... Click the red square to submit your answer."
              : micAvailable === false
              ? "No microphone detected — submit technical answers using the text box above."
              : "Click Mic to speak your answer, or toggle Type Answer."}
          </p>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setShowTextInput((v) => !v)}
              className="px-3.5 h-11 rounded-xl bg-white/5 hover:bg-white/10 border border-white/15 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Keyboard className="w-4 h-4" />
              {showTextInput ? "Hide Text Box" : "Type Answer"}
            </button>

            <button
              type="button"
              onClick={toggleRecording}
              disabled={isProcessing || isEnding}
              title={isRecording ? "Stop & Submit Answer" : "Record Voice Answer"}
              className={`w-14 h-14 rounded-full flex items-center justify-center transition-all duration-200 border-2 ${
                isRecording
                  ? "bg-red-500 border-red-400 text-white scale-110 shadow-[0_0_30px_rgba(239,68,68,0.5)] cursor-pointer"
                  : isProcessing
                  ? "bg-yellow-500/20 border-yellow-500/50 text-yellow-500 cursor-not-allowed"
                  : "bg-white/5 border-white/20 text-white hover:bg-white/10 hover:border-white/40 cursor-pointer"
              }`}
            >
              {isProcessing ? (
                <div className="w-5 h-5 border-2 border-yellow-500 border-t-transparent rounded-full animate-spin" />
              ) : isRecording ? (
                <Square className="w-5 h-5" />
              ) : (
                <Mic className="w-5 h-5" />
              )}
            </button>

            <Button
              onClick={handleEndSession}
              disabled={isEnding}
              className="px-5 h-11 bg-destructive/15 hover:bg-destructive text-destructive hover:text-white border border-destructive/30 hover:border-destructive rounded-xl transition-all duration-300 font-display font-bold text-xs md:text-sm uppercase tracking-wider flex items-center gap-2 cursor-pointer"
            >
              <Power className="w-4 h-4" />
              {isEnding ? "Grading..." : "End Session"}
            </Button>
          </div>
        </div>
      </footer>

      <style>{`
        @keyframes shimmer {
          0% { left: -50px; }
          100% { left: 150px; }
        }
      `}</style>
    </div>
  );
}
