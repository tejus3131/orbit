// The dashboard's loading skeleton. Lives apart from its route only to
// keep the route file under its file-size budget (scripts/check-file-sizes).
export function BoardsSkeleton() {
  return (
    <ul class="columns-1 gap-orb-3 sm:columns-2 lg:columns-3" aria-busy="true">
      <li class="mb-orb-3 h-32 orb-pulse break-inside-avoid rounded-orb-md bg-orb-bg-2" />
      <li class="mb-orb-3 h-24 orb-pulse break-inside-avoid rounded-orb-md bg-orb-bg-2" />
      <li class="mb-orb-3 h-28 orb-pulse break-inside-avoid rounded-orb-md bg-orb-bg-2" />
    </ul>
  );
}
