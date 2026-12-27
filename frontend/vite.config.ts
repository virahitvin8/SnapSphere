import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['assets/floral-frame.png'],
      manifest: {
        name: 'SnapSphere',
        short_name: 'SnapSphere',
        description: 'Scan · View · Download — Your function. Your memories. In your hands.',
        theme_color: '#241238',
        background_color: '#F8F5EF',
        display: 'standalone',
        start_url: '/',
        icons: [
          {
            src: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 192 192'%3E%3Crect width='192' height='192' rx='40' fill='%23241238'/%3E%3Crect x='40' y='52' width='112' height='88' rx='20' fill='none' stroke='%23F8F5EF' stroke-width='9'/%3E%3Ccircle cx='96' cy='96' r='24' fill='none' stroke='%23C8A45D' stroke-width='9'/%3E%3C/svg%3E",
            sizes: '192x192',
            type: 'image/svg+xml',
            purpose: 'any',
          },
          {
            src: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 512 512'%3E%3Crect width='512' height='512' rx='96' fill='%23241238'/%3E%3Crect x='108' y='140' width='296' height='232' rx='48' fill='none' stroke='%23F8F5EF' stroke-width='22'/%3E%3Ccircle cx='256' cy='256' r='64' fill='none' stroke='%23C8A45D' stroke-width='22'/%3E%3C/svg%3E",
            sizes: '512x512',
            type: 'image/svg+xml',
            purpose: 'any',
          },
        ],
      },
      workbox: {
        navigateFallbackDenylist: [/^\/api/],
      },
    }),
  ],
  resolve: {
    alias: {
      '@': '/src',
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
      },
    },
  },
  preview: {
    port: 4173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
      },
    },
  },
});
