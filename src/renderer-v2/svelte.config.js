import adapter from '@sveltejs/adapter-static';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

/** @type {import('@sveltejs/kit').Config} */
export default {
  preprocess: vitePreprocess(),
  kit: {
    adapter: adapter({
      pages: '../../dist/renderer-v2/build',
      assets: '../../dist/renderer-v2/build',
      fallback: 'index.html',
      precompress: false,
      strict: true
    })
  }
};
