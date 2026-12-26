import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const pkg = JSON.parse(
  readFileSync(new URL("./package.json", import.meta.url), "utf-8")
) as { version: string };

export default defineConfig(({ mode }) => {
  const isWeb = mode === "web";

  return {
    plugins: [react(), tailwindcss()],
    clearScreen: false,
    define: {
      "import.meta.env.VITE_APP_TARGET": JSON.stringify(isWeb ? "web" : "desktop"),
      "import.meta.env.VITE_APP_VERSION": JSON.stringify(pkg.version),
    },
    server: {
      port: isWeb ? 5173 : 1420,
      strictPort: true,
      watch: {
        ignored: ["**/src-tauri/**", "**/crates/**"],
      },
      proxy: isWeb
        ? {
            "/api": {
              target: "http://127.0.0.1:8080",
              changeOrigin: true,
            },
            "/health": {
              target: "http://127.0.0.1:8080",
              changeOrigin: true,
            },
          }
        : undefined,
    },
    build: {
      outDir: isWeb ? "dist-web" : "dist",
      emptyOutDir: true,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes("node_modules/react") || id.includes("node_modules/lucide-react")) {
              return "vendor-react";
            }
            if (id.includes("node_modules/recharts")) {
              return "vendor-charts";
            }
            if (id.includes("node_modules/xlsx")) {
              return "vendor-excel";
            }
            if (id.includes("node_modules/pdfmake")) {
              return "vendor-pdf";
            }
            if (id.includes("node_modules/sweetalert2")) {
              return "vendor-swal";
            }
            return undefined;
          },
        },
      },
    },
  };
});
