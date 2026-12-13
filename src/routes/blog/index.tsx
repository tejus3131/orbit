// `/blog`: every post, newest first. Static; no session read.
import { Link } from '@solidjs/meta';
import { For } from 'solid-js';

import { PublicFooter } from '../../components/PublicFooter';
import { FOCUS } from '../../components/ui/styles';
import { BLOG, RSS_PATH, formatDate, postPath, posts } from '../../lib/blog';
import { brand } from '../../lib/brand';
import { SeoHead } from '../../lib/seo';

export default function Blog() {
  return (
    <>
      <main class="mx-auto max-w-2xl px-orb-4 py-10 text-orb-text sm:py-14">
        <SeoHead
          title={`Blog — ${brand.name}`}
          description={`Guides and notes from building ${brand.name}: agents, shared work and the engineering behind it.`}
          path={BLOG}
        />
        <Link rel="alternate" type="application/rss+xml" title={brand.name} href={RSS_PATH} />
        <h1 class="text-3xl font-semibold tracking-tight">Blog</h1>
        <p class="mt-orb-2 text-orb-base text-orb-text-2">
          Guides and notes. Also as an{' '}
          <a href={RSS_PATH} rel="external" class={`underline underline-offset-2 ${FOCUS}`}>
            RSS feed
          </a>
          .
        </p>
        <ul class="mt-orb-6 divide-y divide-orb-line">
          <For each={posts}>
            {(post) => (
              <li class="py-orb-5">
                <h2 class="text-orb-xl font-semibold tracking-tight">
                  <a href={postPath(post.slug)} class={`hover:underline ${FOCUS}`}>
                    {post.title}
                  </a>
                </h2>
                <p class="mt-orb-1 text-orb-base text-orb-text-2">{post.description}</p>
                <p class="mt-orb-2 text-orb-sm text-orb-text-3">
                  <time datetime={post.date}>{formatDate(post.date)}</time>
                </p>
              </li>
            )}
          </For>
        </ul>
      </main>
      <PublicFooter />
    </>
  );
}
