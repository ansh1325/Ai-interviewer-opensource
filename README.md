# 🎙️ AI Technical Interviewer

> **Live Deployment:** [https://ai-interviewer-opensource.vercel.app](https://ai-interviewer-opensource.vercel.app)  
> **Video Walkthrough Demo:** [Watch Demo on LinkedIn](https://lnkd.in/p/gEZ-iHqg)

An autonomous, low-latency, voice-driven technical interview platform. Candidates submit their GitHub profile; the system analyzes their public repositories, conducts an interactive, multi-turn technical interview through direct speech, and evaluates performance with an AI-generated score and structured feedback.

![AI Technical Interviewer Live Preview](docs/demo.gif)

[![Turborepo](https://img.shields.io/badge/Monorepo-Turborepo-ef4444?logo=turborepo)](https://turbo.build/)
[![React 19](https://img.shields.io/badge/Frontend-React%2019%20%2F%20Vite-blue?logo=react)](https://react.dev/)
[![Bun & Express](https://img.shields.io/badge/Backend-Bun%20%2F%20Express-000000?logo=bun)](https://bun.sh/)
[![PostgreSQL & Prisma](https://img.shields.io/badge/Database-PostgreSQL%20%2F%20Prisma-2b2254?logo=prisma)](https://www.prisma.io/)
[![Gemini 2.0 Flash](https://img.shields.io/badge/AI-Google%20GenAI%20SDK-4285F4?logo=google)](https://ai.google.dev/)
[![Web Audio API](https://img.shields.io/badge/Audio-Web%20Audio%20API-10b981)](https://developer.mozilla.org/en-US/docs/Web/API/Web_Audio_API)

---

## 🏗️ Architecture & Data Flow

Traditional AI voice assistants pipe conversations through a 3-stage waterfall: `Speech-to-Text (STT) ➔ LLM Inference ➔ Text-to-Speech (TTS)`, compounding network latency to 3–5 seconds and destroying natural conversational rhythm.

This application optimizes the pipeline by streaming raw WebM audio directly to **Gemini 2.0 Flash's multimodal engine** while maintaining strict conversational state in PostgreSQL:

```mermaid
flowchart TD
    User(["Candidate Microphone &amp; Browser"])
    
    subgraph Frontend["Frontend (React 19 + Bun SPA)"]
        AudioRec["MediaRecorder Audio Capture"]
        AudioVis["Web Audio API RMS Visualizer"]
        TTS["Browser SpeechSynthesis Engine"]
    end

    subgraph Backend["API Gateway (Express.js on Bun)"]
        Scraper["GitHub Profile Ingestion"]
        SessionMgr["Interview Session Orchestrator"]
        Scorer["Rubric Evaluation Engine"]
    end

    subgraph Cloud["External Services"]
        Gemini["Google Gemini Multimodal API"]
        Postgres[("PostgreSQL via Prisma ORM")]
    end

    User -->|"Spoken Answer"| AudioRec
    User -->|"Voice Stream"| AudioVis
    AudioRec -->|"Base64 WebM Chunks"| SessionMgr
    SessionMgr -->|"Inline Audio + Chat History"| Gemini
    Gemini -->|"Next Question & Evaluation"| SessionMgr
    SessionMgr -->|"Structured Response"| Frontend
    Frontend -->|"Spoken Audio Output"| TTS
    SessionMgr -->|"Persist Turns & Scores"| Postgres
    Scraper -->|"Scraped Repos & Languages"| Postgres
```

---

## ⚡ Core Engineering Highlights

### 1. Low-Latency Voice STT & Multi-Modal Fallback
* Captures candidate speech in WebM/Opus using `MediaRecorder` alongside live browser Web Speech captions and a seamless **Type Answer** fallback (so sessions work even without a microphone).
* Transcribes real spoken answers via **Groq Whisper (`whisper-large-v3-turbo`)** with Gemini multimodal audio fallback and stores actual candidate transcripts in PostgreSQL—so follow-up questions and rubric evaluations reflect what the candidate truly said.

### 2. Context-Aware GitHub Profile Scraper
* Accepts either a full GitHub URL or plain username (`ansh1325`), ranks non-fork public repositories by stars and recent pushes, and catches invalid `404` usernames cleanly.
* Injects real repository names, languages, stars, topics, and descriptions into prompts so technical questions stay grounded in actual candidate codebases.

### 3. Native Web Audio API RMS Visualizer
* Computes real-time Root Mean Square (RMS) volume levels from browser media streams using an `AudioContext` and `AnalyserNode`.
* Feeds continuous volume percentages into smooth waveform animations with clean unmount/stream cleanup.

### 4. Multi-Provider AI Cascade & Single-Flight Evaluation
* Cascades conversation turns and rubric scoring across **Groq (`qwen/qwen3.8-27b` / `openai/gpt-oss-120b`) → Google Gemini (`gemini-2.5-flash`) → OpenRouter (`openrouter/free`) → Repo-Aware Deterministic Fallback** so free-tier quota limits never break an active interview.
* Uses single-flight atomic evaluation locks on `/api/v1/result/:interviewId` and enforces an honest `0/10` guard when no candidate responses were submitted.

---

## 📂 Repository Structure

```
.
├── apps/
│   ├── backend/               # Express API gateway running on Bun
│   │   ├── prisma/            # PostgreSQL database schema & migrations
│   │   ├── scrapers/          # GitHub profile extraction logic
│   │   ├── db.ts              # Prisma client initialization
│   │   ├── index.ts           # Main REST server endpoints
│   │   └── result.ts          # Scoring rubric and evaluation algorithms
│   └── frontend/              # React 19 single-page application
│       ├── src/
│       │   ├── components/    # Form, Interview, and Results screens
│       │   └── lib/           # Configuration and utility helpers
│       └── styles/            # Tailwind CSS & custom animation styles
├── packages/                  # Shared configurations (TypeScript, ESLint, UI)
├── turbo.json                 # Turborepo task pipeline configuration
└── package.json               # Monorepo root manifest
```

---

## 🚀 Quickstart & Local Setup

### Prerequisites
* [Bun](https://bun.sh/) (v1.1 or newer)
* PostgreSQL database instance (local, Supabase, or Neon)
* Google Gemini API Key ([Google AI Studio](https://aistudio.google.com/))

### 1. Clone & Install Dependencies
```bash
git clone https://github.com/ansh1325/Ai-interviewer-opensource.git
cd Ai-interviewer-opensource
bun install
```

### 2. Configure Environment Variables
Create an `.env` file inside `apps/backend/`:
```env
DATABASE_URL="postgresql://user:password@localhost:5432/ai_interviewer?schema=public"
GEMINI_API_KEY="your_google_gemini_api_key_here"
PORT=3001
```

### 3. Initialize Database Tables
```bash
cd apps/backend
bunx prisma db push
cd ../..
```

### 4. Run Development Servers
From the monorepo root:
```bash
bun run dev
```
* **Frontend:** [http://localhost:3000](http://localhost:3000)
* **Backend API:** [http://localhost:3001](http://localhost:3001)

---

## 🛠️ Tech Stack

* **Frontend:** React 19, TypeScript, Tailwind CSS, Lucide Icons, Web Audio API
* **Backend:** Express.js, Bun runtime, Prisma ORM, Axios
* **Database:** PostgreSQL
* **AI / Multimodal:** Google GenAI SDK (`gemini-2.0-flash`)
* **Monorepo:** Turborepo

---

## 📄 License
This project is open-source under the MIT License.