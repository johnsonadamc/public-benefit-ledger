import { defineConfig } from 'astro/config';

// Static output only: no server, no database, no client framework.
export default defineConfig({
  site: process.env.SITE_URL || 'https://public-benefit-ledger.vercel.app',
  output: 'static',
  trailingSlash: 'always',
  build: { format: 'directory', inlineStylesheets: 'always' },
  compressHTML: true,
  devToolbar: { enabled: false },
});
