/** @type {import('tailwindcss').Config} */
export default {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.{ts,tsx}", "../packages/ui/src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: { sans: ["Cairo", "Tajawal", "system-ui", "sans-serif"] },
      // Same palette as the farmer app (mobile/lib/core/theme.dart): green-tinted neutrals, forest green brand
      colors: {
        brand: { 50: "#e6f5ee", 100: "#d1eddf", 500: "#1e9e6c", 600: "#16845b", 700: "#0d6847" },
        slate: { 50: "#f3f7f5", 100: "#f0f3f1", 200: "#e3eae6", 300: "#c9d6cf", 400: "#9ab4a6", 500: "#7d9087", 600: "#52615a", 700: "#30483b", 800: "#22382d", 900: "#15271f", 950: "#0d1914" },
      },
    },
  },
  plugins: [],
};
