import path from 'path';
import { defineConfig, loadEnv, mergeConfig, Plugin, ProxyOptions } from 'vite';
import baseConfig from './vite.config';

/**
 * `npm run dev:docker`: the frontend with instant updates, on the backend that runs in Docker.
 *
 * The app talks to the address it was opened on and this server passes the calls on, so the login
 * cookie works and the same setup serves a phone on the local network.
 */
// The port docker-compose.yml publishes the backend on, from the same .env file
const { BACKEND_HOST_PORT } = loadEnv('', path.resolve(__dirname, '..'), 'BACKEND_HOST_PORT');
const BACKEND = `http://localhost:${BACKEND_HOST_PORT || 3000}`;

const toBackend: ProxyOptions = {
  target: BACKEND,
  changeOrigin: true,
  ws: true,
  // The backend runs in production mode and refuses origins it doesn't know.
  configure: proxy => {
    proxy.on('proxyReq', request => request.removeHeader('origin'));
    proxy.on('proxyReqWs', request => request.removeHeader('origin'));
  },
};

const sameOriginApi: Plugin = {
  name: 'same-origin-api',
  configureServer(server) {
    server.middlewares.use('/env-config.js', (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript');
      res.setHeader('Cache-Control', 'no-store');
      res.end(
        "window.VITE_API_URL = location.origin; window.VITE_SOCKET_URL = location.origin.replace(/^http/, 'ws');"
      );
    });
  },
};

export default defineConfig(env =>
  mergeConfig(baseConfig(env), {
    plugins: [sameOriginApi],
    server: {
      host: true,
      strictPort: true,
      proxy: Object.fromEntries(
        ['/api', '/secure', '/public', '/csrf-token', '/socket', '/storage'].map(path => [
          path,
          toBackend,
        ])
      ),
    },
  })
);
