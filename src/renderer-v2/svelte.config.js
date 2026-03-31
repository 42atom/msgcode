import adapter from '@sveltejs/adapter-static';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

/** @type {import('@sveltejs/kit').Config} */
export default {
  preprocess: vitePreprocess(),
  kit: {
    output: {
      bundleStrategy: 'inline'
    },
    router: {
      type: 'hash'
    },
    adapter: adapter({
      pages: '../../dist/renderer-v2/build',
      assets: '../../dist/renderer-v2/build',
      precompress: false,
      strict: true
    })
  }
};
