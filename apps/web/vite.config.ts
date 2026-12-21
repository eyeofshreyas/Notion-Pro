import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    // apiClient.ts calls same-origin relative paths; this proxies those to
    // the api container over Docker's internal network in dev (docker-compose
    // service name, not reachable as a hostname outside Docker).
    proxy: {
      '/api': {
        target: 'http://api:4000',
        changeOrigin: true,
      },
    },
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: './src/setupTests.ts',
  },
});
