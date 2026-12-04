// The dashboard's loading skeleton. Lives apart from its route only to
// keep the route file under its file-size budget (scripts/check-file-sizes).
export function BoardsSkeleton() {
  return (
    <ul class="columns-1 gap-3 sm:columns-2 lg:columns-3" aria-busy="true">
      <li class="mb-3 h-32 animate-pulse break-inside-avoid rounded-2xl border border-neutral-200 bg-neutral-50 p-4 dark:border-neutral-800 dark:bg-neutral-800/50" />
      <li class="mb-3 h-24 animate-pulse break-inside-avoid rounded-2xl border border-neutral-200 bg-neutral-50 p-4 dark:border-neutral-800 dark:bg-neutral-800/50" />
      <li class="mb-3 h-28 animate-pulse break-inside-avoid rounded-2xl border border-neutral-200 bg-neutral-50 p-4 dark:border-neutral-800 dark:bg-neutral-800/50" />
    </ul>
  );
}
