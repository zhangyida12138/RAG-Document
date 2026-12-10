import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * 开发态把 /api 反向代理到 apps/server（默认 127.0.0.1:3000）。
 *
 * 这里刻意走同源代理而不是给服务端加 CORS：
 * - 会话 Cookie 落到 localhost:5173 这一个源上，SameSite / HttpOnly 语义不变；
 * - 服务端按 Origin 校验（config.ts 的 DEFAULT_ALLOWED_ORIGINS 已含 http://localhost:5173），
 *   changeOrigin 保持 false 才能让浏览器原始 Origin 透传过去。
 */
const SERVER_ORIGIN = process.env.RAGDOC_SERVER_ORIGIN ?? 'http://127.0.0.1:3000';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        target: SERVER_ORIGIN,
        changeOrigin: false,
      },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: true,
  },
});
