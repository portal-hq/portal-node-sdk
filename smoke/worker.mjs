// Entry for Cloudflare Workers (workerd through Miniflare): GET /?baseUrl=<mock server>.
import { scenario } from './scenario.mjs';

export default {
  async fetch(request) {
    try {
      await scenario(new URL(request.url).searchParams.get('baseUrl'));
      return new Response('smoke: ok');
    } catch (e) {
      return new Response(String(e?.stack ?? e), { status: 500 });
    }
  },
};
