// `/blog/<slug>`: one post. An unknown slug is a real 404.
import { Link, Meta } from '@solidjs/meta';
import { useParams } from '@solidjs/router';
import { httpStatus } from '@solidjs/web';
import { For, Loading, Show, createMemo } from 'solid-js';

import { PostCard, PostMeta, coverOf } from '../../components/blog/PostCard';
import { PublicFooter } from '../../components/PublicFooter';
import { StatusPage } from '../../components/StatusPage';
import { FOCUS } from '../../components/ui/styles';
import { BLOG, RSS_PATH, formatDate, postHtml, postPath, posts, type Post } from '../../lib/blog';
import { brand } from '../../lib/brand';
import { postJsonLd } from '../../lib/json-ld';
import { SeoHead } from '../../lib/seo';

export default function BlogPost() {
  const params = useParams();
  const post = createMemo(() => posts.find((p) => p.slug === params.slug));
  return (
    <Show when={post()} fallback={<Missing />}>
      {(found) => <Article post={found()} />}
    </Show>
  );
}

function Missing() {
  httpStatus(404);
  return <StatusPage variant="404" />;
}

/** The copy buttons are part of the post's HTML, so one listener serves all. */
async function copyFrom(event: MouseEvent) {
  const button = (event.target as Element).closest<HTMLButtonElement>('[data-copy]');
  const code = button?.closest('.prose-code')?.querySelector('code')?.textContent;
  if (!button || !code) return;
  await navigator.clipboard.writeText(code);
  button.textContent = 'Copied';
  setTimeout(() => (button.textContent = 'Copy'), 2000);
}

function Article(props: { post: Post }) {
  const html = createMemo(() => postHtml(props.post.slug));
  const others = () => posts.filter((post) => post.slug !== props.post.slug).slice(0, 2);
  return (
    <>
      <main class="mx-auto max-w-4xl px-orb-4 pt-orb-5 pb-16 text-orb-text sm:pt-10">
        <SeoHead
          title={`${props.post.title} — ${brand.name}`}
          description={props.post.description}
          path={postPath(props.post.slug)}
          image={`/og/blog/${props.post.slug}.png`}
          type="article"
        />
        <Meta property="article:published_time" content={props.post.date} />
        <Link rel="alternate" type="application/rss+xml" title={brand.name} href={RSS_PATH} />
        {/* Built from the repo's own frontmatter at compile time; `<` is escaped. */}
        {/* eslint-disable-next-line solid/no-innerhtml */}
        <script type="application/ld+json" innerHTML={postJsonLd(props.post)} />
        <article>
          <img
            src={coverOf(props.post.slug)}
            alt={props.post.cover}
            width="1600"
            height="840"
            fetchpriority="high"
            class="h-auto w-full rounded-orb-lg border border-orb-line"
          />
          <div class="mx-auto max-w-[44rem]">
            <header class="mt-orb-6 mb-10 border-b border-orb-line pb-orb-6 sm:mt-12">
              <a
                href={BLOG}
                class={`inline-flex min-h-11 items-center text-base font-medium text-orb-accent-text underline-offset-4 hover:underline ${FOCUS}`}
              >
                ← All posts
              </a>
              <p class="mt-orb-3 text-orb-base font-semibold text-orb-text-2">{props.post.topic}</p>
              <h1 class="mt-orb-2 text-4xl font-semibold tracking-tight text-balance sm:text-5xl">
                {props.post.title}
              </h1>
              <p class="mt-orb-4 text-xl leading-relaxed text-pretty text-orb-text-2">
                {props.post.description}
              </p>
              <p class="mt-orb-5 text-orb-base text-orb-text-3">
                {props.post.author}
                <span aria-hidden="true"> · </span>
                <PostMeta post={props.post} />
              </p>
            </header>
            <Loading fallback={<p class="orb-wait text-base text-orb-text-3">Loading…</p>}>
              {/* The repo's own Markdown, turned into HTML at build time. */}
              {/* eslint-disable solid/no-innerhtml */}
              <div
                class="prose-page"
                onClick={(event) => void copyFrom(event)}
                innerHTML={html()}
              />
              {/* eslint-enable solid/no-innerhtml */}
            </Loading>
          </div>
        </article>
        <Show when={others().length > 0}>
          <section aria-labelledby="more" class="mt-16 border-t border-orb-line pt-10">
            <h2 id="more" class="mb-orb-5 text-2xl font-semibold tracking-tight">
              Read next
            </h2>
            <ul class="grid gap-orb-5 sm:grid-cols-2">
              <For each={others()}>
                {(post) => (
                  <li class="grid">
                    <PostCard post={post} />
                  </li>
                )}
              </For>
            </ul>
          </section>
        </Show>
      </main>
      <PublicFooter />
    </>
  );
}
