const site = Object.fromEntries(
  ["bg", "soft", "surface", "raised", "fg", "muted", "line", "primary", "cyan", "violet", "amber", "green"]
    .map((name) => [name, "rgb(var(--s-" + name + ") / <alpha-value>)"])
);

module.exports = {
  content: ["./src/**/*.{ts,tsx,mdx}"],
  theme: {
    extend: {
      colors: {
        brand: { 50: "#eef4ff", 100: "#dbe7ff", 200: "#c3d5ff", 300: "#9bb8ff", 500: "#3563f2", 600: "#2347d6", 700: "#1e39ad" },
        accent: { 400: "#ffb142", 500: "#ff9f1c" },
        ink: { 300: "#a3abba", 500: "#5b6475", 700: "#2b3445", 900: "#0b1220" },
        navy: { 800: "#0e1a40", 900: "#070d22", 950: "#040815" },
        s: site,
      },
      animation: { "s-shimmer": "s-shimmer 6s linear infinite" },
      keyframes: { "s-shimmer": { from: { backgroundPosition: "0 50%" }, to: { backgroundPosition: "200% 50%" } } },
      fontFamily: { sans: ["var(--font-sans)"], display: ["var(--font-display)"] },
      boxShadow: {
        card: "0 1px 2px rgba(16,24,40,.06),0 8px 24px -12px rgba(16,24,40,.18)",
        glow: "0 0 0 1px rgba(77,124,255,.25),0 12px 40px -12px rgba(37,99,235,.55)",
        soft: "0 1px 2px rgba(15,23,42,.04),0 12px 32px -16px rgba(15,23,42,.18)",
      },
    },
  },
};
