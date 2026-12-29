// One post in a list: its cover, topic, title, what it is about, date and
// reading time. `featured` is the wide one at the top of the blog.
import { Show } from 'solid-js';

import { formatDate, postPath, type Post } from '../../lib/blog';
import { FOCUS } from '../ui/styles';

export const coverOf = (slug: string) => `/blog/${slug}.webp`;

/** "13 December 2026 · 2 min read" */
export function PostMeta(props: { post: Post }) {
  return (
    <>
      <time datetime={props.post.date}>{formatDate(props.post.date)}</time>
      <span aria-hidden="true"> · </span>
      {props.post.minutes} min read
    </>
  );
}

export function PostCard(props: { post: Post; featured?: boolean }) {
  return (
    <article
      class={[
        'group relative overflow-hidden rounded-orb-lg border border-orb-line bg-orb-bg-1 transition-colors hover:border-orb-line-2',
        props.featured ? 'lg:grid lg:grid-cols-[3fr_2fr]' : 'flex flex-col',
      ]}
    >
      <img
        src={coverOf(props.post.slug)}
        alt=""
        width="1600"
        height="840"
        loading={props.featured ? 'eager' : 'lazy'}
        fetchpriority={props.featured ? 'high' : undefined}
        class={['w-full object-cover', props.featured ? 'lg:h-full' : '']}
      />
      <div
        class={[
          'flex flex-1 flex-col',
          props.featured ? 'justify-center p-orb-5 sm:p-orb-6' : 'p-orb-5',
        ]}
      >
        <p class="text-orb-base font-semibold text-orb-accent-text">
          <Show when={props.featured}>
            Newest<span aria-hidden="true"> · </span>
          </Show>
          {props.post.topic}
        </p>
        <h2
          class={[
            'mt-orb-2 font-semibold tracking-tight text-balance',
            props.featured ? 'text-2xl sm:text-3xl' : 'text-xl',
          ]}
        >
          {/* The link covers the whole card. */}
          <a
            href={postPath(props.post.slug)}
            class={`rounded-orb-xs underline-offset-4 group-hover:underline after:absolute after:inset-0 ${FOCUS}`}
          >
            {props.post.title}
          </a>
        </h2>
        <p class="mt-orb-3 text-base leading-relaxed text-orb-text-2">{props.post.description}</p>
        <p class="mt-orb-4 text-orb-base text-orb-text-3">
          <PostMeta post={props.post} />
        </p>
      </div>
    </article>
  );
}
