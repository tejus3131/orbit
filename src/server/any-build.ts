// An open tab keeps saving after a release (ADR-0041). The framework stamps
// every write with a random number of its build, and refuses one that another
// build stamped: each deploy broke saving in every open tab. A server function's
// address is its name and its file, so an older tab reaches the same function,
// or none at all when it is gone. Without the stamp nothing is refused.
import type { StartMiddleware } from '@solidjs/vite-plugin';

const BUILD_HEADER = 'X-Server-Function-Build';

export const anyBuild: StartMiddleware = (event, next) => {
  if (event.request.headers.has(BUILD_HEADER)) {
    const headers = new Headers(event.request.headers);
    headers.delete(BUILD_HEADER);
    event.request = new Request(event.request, { headers });
  }
  return next();
};
