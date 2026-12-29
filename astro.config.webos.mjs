import { defineConfig } from 'astro/config';
import preact from '@astrojs/preact';
import tailwind from '@astrojs/tailwind';
import './scripts/version-webos-history.mjs';

// Configuration spécifique pour WebOS TV
// Regrouper tous les modules dans un seul chunk pour compatibilité webOS
export default defineConfig({
  integrations: [
    preact({
      compat: true,
    }),
    tailwind({
      applyBaseStyles: false,
    }),
  ],
  // Mode static pour WebOS
  output: 'static',
  // Pas d'URL absolue (évite https://client-popcornn.jeser.app/... sur la TV en file://)
  site: undefined,
  // Base relative pour file://
  base: './',
  // Désactiver le trailing slash
  trailingSlash: 'never',
  build: {
    assets: '_assets',
    // Inliner tous les CSS
    inlineStylesheets: 'always',
    format: 'file',
  },
  vite: {
    resolve: {
      extensions: ['.ts', '.tsx', '.js', '.jsx', '.json'],
    },
    build: {
      // Désactiver le code-splitting CSS
      cssCodeSplit: false,
      // Target ES2017 pour compatibilité webOS (supporte async/await)
      target: 'es2017',
      // Augmenter la limite
      chunkSizeWarningLimit: 3000,
      rollupOptions: {
        output: {
          // Regrouper tous les modules dans un seul chunk "vendor"
          manualChunks: (id) => {
            // Tout va dans le même chunk
            return 'app';
          },
          // Noms des fichiers sans hash pour cohérence
          assetFileNames: '_assets/[name][extname]',
          chunkFileNames: '_assets/[name].js',
          entryFileNames: '_assets/[name].js',
        },
        external: [
          '@tauri-apps/plugin-dialog',
          '@tauri-apps/api',
          '@tauri-apps/plugin-http',
          '@tauri-apps/plugin-shell',
          '@tauri-apps/plugin-process',
          '@tauri-apps/plugin-os',
          '@tauri-apps/plugin-fs',
        ],
      },
    },
    define: {
      'import.meta.env.WEBOS': '"true"',
      'import.meta.env.PUBLIC_CLIENT_URL': '"https://client-popcornn.jeser.app"',
      'import.meta.env.PUBLIC_DEBUG_LOG_URL': JSON.stringify(process.env.PUBLIC_DEBUG_LOG_URL || ''),
    },
    server: {
      // Conserver le mode strict par défaut: évite que Vite tente de lire des chemins
      // absolus hors projet (ex. /torrents → D:\torrents) et provoque EISDIR.
    },
  },
});
