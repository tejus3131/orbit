// Before a deploy: copies the live version's scripts and styles next to the new
// ones in dist/client/assets. Cloudflare switches over in about a minute. In that
// time the old version can still answer with a page, and its files must be there,
// or the page has no styling and no code to repair itself.
//
//   VITE_APP_URL=https://<origin> node scripts/keep-live-assets.mjs
//
// The live sw.js names the files of its own version only, so they don't pile up.
// Names carry a hash of the content, so a file that exists here is the same file.
// Anything that goes wrong is a warning: the deploy is right without this too.
import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const { VITE_APP_URL: origin, CF_ACCESS_CLIENT_ID: id, CF_ACCESS_CLIENT_SECRET } = process.env;
const headers = id
  ? { 'CF-Access-Client-Id': id, 'CF-Access-Client-Secret': CF_ACCESS_CLIENT_SECRET }
  : {};
const directory = 'dist/client/assets';
const deadline = AbortSignal.timeout(60_000);

async function live(url) {
  const response = await fetch(`${origin}${url}`, {
    headers,
    redirect: 'manual',
    signal: deadline,
  });
  const type = response.headers.get('content-type') ?? '';
  if (response.status !== 200 || type.includes('text/html')) {
    throw new Error(`${url} answered ${response.status}`);
  }
  return Buffer.from(await response.arrayBuffer());
}

try {
  const names = new Set(
    [...String(await live('/sw.js')).matchAll(/\/assets\/([\w.-]+\.(?:js|css|woff2))\b/g)].map(
      (match) => match[1],
    ),
  );
  if (names.size === 0) throw new Error('/sw.js names no files');
  const missing = [...names].filter((name) => !existsSync(path.join(directory, name)));
  const queue = [...missing];
  await Promise.all(
    Array.from({ length: 12 }, async () => {
      for (let name = queue.pop(); name; name = queue.pop()) {
        writeFileSync(path.join(directory, name), await live(`/assets/${name}`));
      }
    }),
  );
  console.log(`Kept ${missing.length} of the live version's ${names.size} files`);
} catch (error) {
  console.log(`::warning title=Old files not kept::${error.message}`);
}
