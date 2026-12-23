import react from '@vitejs/plugin-react';
import { defineConfig, type ProxyOptions } from 'vite';

const APP = `http://localhost:${process.env.PORT || 8787}`;
const APP_ORIGIN = process.env.APP_ORIGIN || APP;
const DEV_ORIGINS = ['http://localhost:5173', 'http://127.0.0.1:5173'];

// The server rejects cross-origin writes, so the dev server's own origin is presented as the app
// origin. Any other Origin is passed through untouched and still gets rejected.
const toApp: ProxyOptions = {
  target: APP,
  changeOrigin: true,
  configure(proxy) {
    const rewrite = (out: { setHeader(k: string, v: string): void }, req: { headers: { origin?: string } }) => {
      if (req.headers.origin && DEV_ORIGINS.includes(req.headers.origin)) out.setHeader('origin', APP_ORIGIN);
    };
    proxy.on('proxyReq', rewrite);
    proxy.on('proxyReqWs', rewrite);
  },
};

// The game iframe only talks to the server's app origin. To see games while using the dev server,
// start both the server and Vite with APP_ORIGIN=http://localhost:5173.
export default defineConfig({
  plugins: [react()],
  server: { port: 5173, strictPort: true, proxy: { '/api': toApp, '/ws': { ...toApp, ws: true } } },
  build: { outDir: 'dist', emptyOutDir: true },
});
