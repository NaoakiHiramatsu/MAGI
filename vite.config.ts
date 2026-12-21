import { defineConfig, loadEnv, type ProxyOptions } from 'vite';
import react from '@vitejs/plugin-react';
import type { ServerResponse } from 'node:http';

/** Proxy entry: browser -> dev server -> n8n webhook (avoids CORS). No timeout on purpose: local LLMs are slow. */
function n8nProxy(target: string, webhookPath: string): ProxyOptions {
  return {
    target,
    changeOrigin: true,
    rewrite: () => webhookPath,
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
        const r = res as ServerResponse;
        if (r && typeof r.writeHead === 'function' && !r.headersSent) {
          r.writeHead(502, { 'Content-Type': 'application/json', 'X-Magi-Proxy-Error': '1' });
          r.end(JSON.stringify({ error: 'upstream unreachable', detail: err.message }));
        }
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const target = (env.N8N_BASE_URL || 'http://localhost:5678').replace(/\/+$/, '');
  const batchPath = env.N8N_WEBHOOK_PATH || '/webhook/magi';
  const unitPath = env.N8N_UNIT_WEBHOOK_PATH || '/webhook/magi-unit';
  const searchPath = env.N8N_SEARCH_WEBHOOK_PATH || '/webhook/magi-search';
  const docPath = env.N8N_DOC_WEBHOOK_PATH || '/webhook/magi-document';
  const docContextPath = env.N8N_DOC_CONTEXT_WEBHOOK_PATH || '/webhook/magi-document-context';

  return {
    plugins: [react()],
    server: {
      proxy: {
        // anchored regexes: '/api/magi' must not swallow '/api/magi-unit' / '-search' / '-document'
        '^/api/magi-unit$': n8nProxy(target, unitPath),
        '^/api/magi-search$': n8nProxy(target, searchPath),
        '^/api/magi-document$': n8nProxy(target, docPath),
        '^/api/magi-document-context$': n8nProxy(target, docContextPath),
        '^/api/magi$': n8nProxy(target, batchPath),
      },
    },
  };
});
