export const BACKEND_URL =
  process.env.VITE_BACKEND_URL && process.env.VITE_BACKEND_URL.trim() !== ""
    ? process.env.VITE_BACKEND_URL.replace(/\/+$/, "")
    : "http://localhost:3001";