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
  optimizeDeps: {
    include: [
      'lucide-react',
      'fflate',
      '@tiptap/suggestion',
      '@tiptap/react/menus',
      '@tiptap/core',
      '@tiptap/react',
      '@tiptap/pm/model',
      '@tiptap/markdown',
      '@tiptap/extension-collaboration',
      '@tiptap/starter-kit',
      '@tiptap/extension-task-list',
      '@tiptap/extension-task-item',
      '@mantine/spotlight',
      'yjs',
      '@tiptap/y-tiptap',
      'y-protocols/awareness',
    ],
  },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/.well-known/oauth-': SERVER_ORIGIN,
      '^/mcp(?:\\?|$)': SERVER_ORIGIN,
      '/api': {
        target: SERVER_ORIGIN,
        ws: true,
        changeOrigin: false,
      },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: true,
    rollupOptions: {
      output: {
        manualChunks(id) {
          // Large static keyword lists are cached independently from the rest of the lazy grammar registry.
          if (/highlight\.js\/(?:es|lib)\/languages\/(?:mathematica|maxima|isbl|1c|pgsql|sql|sas|stata|r|matlab|julia)\.js$/.test(id)) return 'scientific-business-languages';
          if (/highlight\.js\/(?:es|lib)\/languages\/(?:gml|sqf|x86asm|arduino)\.js$/.test(id)) return 'game-system-languages';
          if (/node_modules\/(?:prosemirror-[^/]+|@tiptap\/pm)\//.test(id)) return 'prosemirror';
        },
      },
    },
  },
});
