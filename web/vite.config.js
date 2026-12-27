import { defineConfig } from "vite";
export default defineConfig({
  base: process.env.GITHUB_ACTIONS ? "/rbxm_rbxl-decompiler/" : "/",
  build: { outDir: "dist", emptyOutDir: true }
});
