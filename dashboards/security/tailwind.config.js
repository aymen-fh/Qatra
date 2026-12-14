/** @type {import('tailwindcss').Config} */
export default {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.{ts,tsx}", "../packages/ui/src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: { sans: ["Cairo", "Tajawal", "system-ui", "sans-serif"] },
      // Security console: deep navy neutrals with an indigo accent (red stays for threats)
      colors: {
        brand: { 50: "#eef2ff", 100: "#e0e7ff", 500: "#6366f1", 600: "#4f46e5", 700: "#4338ca" },
        slate: { 50: "#f4f6fb", 100: "#edf0f7", 200: "#dfe4ef", 300: "#c3cbdd", 400: "#94a0ba", 500: "#7a86a0", 600: "#4f5a73", 700: "#2e3852", 800: "#1e2740", 900: "#141b2e", 950: "#0b1020" },
      },
    },
  },
  plugins: [],
};
