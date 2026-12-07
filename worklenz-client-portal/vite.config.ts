import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import path from 'path'

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      // A new service worker takes over as soon as it is installed, so users are
      // never stuck on a stale build.
      registerType: 'autoUpdate',
      // Registration is done explicitly in src/main.tsx via `virtual:pwa-register`.
      injectRegister: false,
      includeAssets: ['favicon.ico', 'apple-touch-icon.png'],
      manifest: {
        name: 'Worklenz Client Portal',
        short_name: 'Worklenz',
        description: 'Client portal for Worklenz project management',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'any',
        background_color: '#ffffff',
        theme_color: '#2b2b2b',
        lang: 'en',
        dir: 'ltr',
        categories: ['productivity', 'business'],
        icons: [
          {
            src: '/pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/maskable-icon-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        // Precache the built app shell and static assets.
        globPatterns: ['**/*.{js,css,html,ico,png,svg,webp,woff,woff2}'],
        // SPA deep links fall back to index.html...
        navigateFallback: '/index.html',
        // ...but never for API calls or socket traffic.
        navigateFallbackDenylist: [/^\/api\//, /^\/socket\.io\//],
        cleanupOutdatedCaches: true,
        // Client portal responses are client-specific (x-client-token); keep the
        // default "no runtime caching" behaviour and let the network serve data.
      },
      devOptions: {
        // Enabling this in dev causes stale caches while iterating; test with
        // `npm run build && npm run preview` instead.
        enabled: false,
      },
    }),
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  css: {
    devSourcemap: true,
  },
  server: {
    port: 5174, // Different port from main app
    host: true,
    strictPort: true,
  },
  build: {
    outDir: process.env.VITE_BUILD_OUTDIR || 'dist',
    sourcemap: true,
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom'],
          router: ['react-router-dom'],
          redux: ['@reduxjs/toolkit', 'react-redux'],
          antd: ['antd', '@ant-design/icons'],
          socket: ['socket.io-client'],
        },
      },
    },
  },
  define: {
    __APP_VERSION__: JSON.stringify(process.env.npm_package_version),
  },
})
