// `/blog`: the newest post large, the others as cards. Static; no session read.
import { Link } from '@solidjs/meta';
import { For, Show } from 'solid-js';

import { PostCard } from '../../components/blog/PostCard';
import { PublicFooter } from '../../components/PublicFooter';
import { FOCUS } from '../../components/ui/styles';
import { BLOG, RSS_PATH, posts } from '../../lib/blog';
import { brand } from '../../lib/brand';
import { SeoHead } from '../../lib/seo';

export default function Blog() {
  const [newest, ...others] = posts;
  return (
    <>
      <main class="mx-auto max-w-5xl px-orb-4 pb-16 text-orb-text">
        <SeoHead
          title={`Blog — ${brand.name}`}
          description={`Guides and notes from building ${brand.name}: agents, shared work and the engineering behind it.`}
          path={BLOG}
        />
        <Link rel="alternate" type="application/rss+xml" title={brand.name} href={RSS_PATH} />
        <header class="pt-12 pb-10 text-center sm:pt-20 sm:pb-14">
          <h1 class="text-4xl font-semibold tracking-tight text-balance sm:text-5xl">
            People and agents, on one board
          </h1>
          <p class="mx-auto mt-orb-4 max-w-xl text-lg leading-relaxed text-pretty text-orb-text-2">
            Guides for working with AI agents in {brand.name}, and notes from building it.
          </p>
        </header>
        <Show when={newest}>{(post) => <PostCard post={post()} featured />}</Show>
        <Show when={others.length > 0}>
          <ul class="mt-orb-5 grid gap-orb-5 sm:grid-cols-2 lg:grid-cols-3">
            <For each={others}>
              {(post) => (
                <li class="grid">
                  <PostCard post={post} />
                </li>
              )}
            </For>
          </ul>
        </Show>
        <p class="mt-10 text-center text-base text-orb-text-2">
          Get new posts by{' '}
          <a href={RSS_PATH} rel="external" class={`underline underline-offset-4 ${FOCUS}`}>
            RSS
          </a>
          .
        </p>
      </main>
      <PublicFooter />
    </>
  );
}
