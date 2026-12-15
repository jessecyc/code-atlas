import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

/** repository root, where the server also reads its optional .env file */
const repoRoot = fileURLToPath(new URL('..', import.meta.url));

export default defineConfig(({ mode }) => {
  // Same precedence as the server: the real environment wins over the repo-root .env file.
  const fileEnv = loadEnv(mode, repoRoot, 'CODEATLAS_');
  const apiPort = process.env.CODEATLAS_PORT ?? fileEnv.CODEATLAS_PORT ?? '4317';
  return {
    plugins: [react()],
    server: {
      host: '127.0.0.1',
      port: 5173,
      proxy: {
        '/api': { target: `http://127.0.0.1:${apiPort}`, changeOrigin: false },
      },
    },
    build: {
      outDir: 'dist',
      sourcemap: true,
      chunkSizeWarningLimit: 2500,
    },
  };
});
