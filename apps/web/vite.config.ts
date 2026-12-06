import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:8787',
      '/media': 'http://127.0.0.1:8787',
      '/sitemap.xml': 'http://127.0.0.1:8787',
      '/robots.txt': 'http://127.0.0.1:8787',
      '/opensearch.xml': 'http://127.0.0.1:8787'
    }
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    rollupOptions: {
      output: {
        // 把长期不变的依赖拆出主包，公开页路由懒加载后首屏只需 react/query 基础块。
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('react-router') || id.includes('/react/') || id.includes('/react-dom/') || id.includes('scheduler')) {
            return 'react';
          }
          if (id.includes('@tanstack')) return 'query';
          if (id.includes('lucide-react')) return 'icons';
          return undefined;
        }
      }
    }
  }
});
