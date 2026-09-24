export const BACKEND_URL =
  (typeof process !== "undefined" && process.env && process.env.VITE_BACKEND_URL) ||
  (typeof window !== "undefined" && (window as any).__BACKEND_URL__) ||
  "http://localhost:3001";