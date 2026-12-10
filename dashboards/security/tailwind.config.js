/** @type {import('tailwindcss').Config} */
export default {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.{ts,tsx}", "../packages/ui/src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: { sans: ["Cairo", "Tajawal", "system-ui", "sans-serif"] },
      colors: { brand: { 50: "#ecfdf3", 100: "#d1fae0", 500: "#16a34a", 600: "#15803d", 700: "#166534" } },
    },
  },
  plugins: [],
};
