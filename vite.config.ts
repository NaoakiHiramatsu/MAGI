import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const target = (env.N8N_BASE_URL || 'http://localhost:5678').replace(/\/+$/, '');
  const webhookPath = env.N8N_WEBHOOK_PATH || '/webhook/magi';

  return {
    plugins: [react()],
    server: {
      proxy: {
        // Browser -> /api/magi -> n8n webhook (avoids CORS)
        '/api/magi': {
          target,
          changeOrigin: true,
          rewrite: () => webhookPath,
          // Local LLMs are slow: no proxy timeout on purpose.
          configure(proxy) {
            // Replace Vite's default handler (plain 500) so the UI can tell "n8n down" apart.
            proxy.removeAllListeners('error');
            // n8n's webhook CORS check answers 500 when a foreign Origin is sent.
            // This hop is server-to-server, so drop browser-only headers.
            proxy.on('proxyReq', (proxyReq) => {
              proxyReq.removeHeader('origin');
              proxyReq.removeHeader('referer');
            });
            proxy.on('error', (err, _req, res) => {
              console.error(`[magi-proxy] ${target}${webhookPath} unreachable: ${err.message}`);
              // res is a ServerResponse for HTTP requests
              const r = res as import('node:http').ServerResponse;
              if (r && typeof r.writeHead === 'function' && !r.headersSent) {
                r.writeHead(502, { 'Content-Type': 'application/json', 'X-Magi-Proxy-Error': '1' });
                r.end(JSON.stringify({ error: 'upstream unreachable', detail: err.message }));
              }
            });
          },
        },
      },
    },
  };
});
