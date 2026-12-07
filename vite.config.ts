import { defineConfig, loadEnv } from 'vite';
import tailwindcss from '@tailwindcss/vite';
import manifest from './komari-theme.json' with { type: 'json' };

export default defineConfig(({ command, mode }) => {
  const { VITE_API_TARGET } = loadEnv(mode, process.cwd());
  return {
    plugins: [tailwindcss()],
    base: command === 'build' ? `/themes/${manifest.short}/dist/` : '/',
    oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
    server: {
      headers: { 'Cache-Control': 'no-store' },
      ...(VITE_API_TARGET ? {
        // Preserve Host so Komari can validate the browser's Origin.
        proxy: { '/api': { target: VITE_API_TARGET, ws: true } },
      } : {}),
    },
  };
});
