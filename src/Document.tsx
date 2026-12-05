import type { ParentProps } from 'solid-js';
import { HydrationScript, getRequestEvent } from '@solidjs/web';

import { brand } from './lib/brand';
import { NO_FLASH_SCRIPT } from './lib/no-flash-script';

// The document shell (the index.html replacement), picked up by the
// src/Document.* convention; it must render the full <html> and ships no
// client JS. <HydrationScript /> is stripped from the prerendered shell in
// client mode and activates under `ssr: true`. Delete this file to fall
// back to the plugin's built-in shell.
//
// Theming: the inline pre-paint script resolves the theme cookie against
// prefers-color-scheme and stamps <html> before the browser paints — the
// no-flash half of the theme system. The server also renders the class for
// explicit "dark" so even a JS-less load looks right. The cookie read is
// inlined here (no app imports) so this shell never pulls server-only code
// into the client graph. The script text lives in lib/no-flash-script.ts
// so the CSP can hash it (src/server/security-headers.ts).

function ssrThemeIsDark(): boolean {
  // getRequestEvent() is isomorphic and returns undefined outside a
  // request — on the client this is simply false.
  const header = getRequestEvent()?.request.headers.get('cookie') ?? '';
  return /(?:^|;\s*)ob_theme=dark(?:;|$|\s)/.test(header);
}

export default function Document(props: ParentProps) {
  // DELIBERATE REGRESSION (#159 Lighthouse floor proof): the lang
  // attribute removed on purpose — Lighthouse's html-has-lang
  // accessibility audit fails, dropping the category score. This branch
  // exists only to prove the 0.9 category floors bite; it must never
  // merge.
  return (
    <html class={ssrThemeIsDark() ? 'dark' : undefined}>
      <head>
        <meta charset="utf-8" />
        {/* DELIBERATE REGRESSION (#159 Lighthouse floor proof):
            user-scalable=no on purpose — Lighthouse's meta-viewport
            accessibility audit (weight 10) fails, dropping the category
            score. This branch exists only to prove the 0.9 category
            floors bite; it must never merge. */}
        <meta name="viewport" content="width=device-width, initial-scale=1, user-scalable=no" />
        <link rel="icon" href="/favicon.ico" />
        <link rel="manifest" href="/manifest.webmanifest" />
        <link rel="apple-touch-icon" href="/icons/icon-192.png" />
        <meta name="theme-color" content={brand.themeColor} />
        {/* Self-hosted Inter Variable (latin subset): preloaded so the
            first paint has the real face, with font-display: swap in the
            @font-face so text never blocks on it. */}
        <link
          rel="preload"
          href="/fonts/inter-latin-wght-normal.woff2"
          as="font"
          type="font/woff2"
          crossorigin="anonymous"
        />
        {/* The registry's fallback title: routes own their <Title>, this
            only covers a render that never mounted one. */}
        <title>{brand.name}</title>
        {/* A compile-time constant, not user input — the lint rule targets
            unsanitized data, and inline is required to beat first paint. */}
        {/* eslint-disable-next-line solid/no-innerhtml */}
        <script innerHTML={NO_FLASH_SCRIPT} />
        <HydrationScript />
      </head>
      <body>{props.children}</body>
    </html>
  );
}
