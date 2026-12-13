// `/blog/<slug>`: one post. An unknown slug is a real 404.
import { Link, Meta } from '@solidjs/meta';
import { useParams } from '@solidjs/router';
import { httpStatus } from '@solidjs/web';
import { Loading, Show, createMemo } from 'solid-js';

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

function Article(props: { post: Post }) {
  const html = createMemo(() => postHtml(props.post.slug));
  return (
    <>
      <main class="mx-auto max-w-2xl px-orb-4 py-10 text-orb-text sm:py-14">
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
        <a href={BLOG} class={`text-orb-base text-orb-text-2 hover:underline ${FOCUS}`}>
          All posts
        </a>
        <article>
          <h1 class="mt-orb-3 text-3xl font-semibold tracking-tight text-balance">
            {props.post.title}
          </h1>
          <p class="mt-orb-2 text-orb-sm text-orb-text-3">
            {props.post.author} ·{' '}
            <time datetime={props.post.date}>{formatDate(props.post.date)}</time>
          </p>
          <Loading fallback={<p class="mt-orb-6 text-orb-base text-orb-text-3">Loading…</p>}>
            {/* The repo's own Markdown, turned into HTML at build time. */}
            {/* eslint-disable solid/no-innerhtml */}
            <div
              class="prose-card prose-post mt-orb-6 text-orb-lg leading-relaxed"
              innerHTML={html()}
            />
            {/* eslint-enable solid/no-innerhtml */}
          </Loading>
        </article>
      </main>
      <PublicFooter />
    </>
  );
}
