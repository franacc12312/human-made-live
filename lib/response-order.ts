/** Apply the newest completed response, without starving slower connections. */
export function createResponseOrder() {
  let issued = 0;
  let applied = 0;
  return {
    begin() {
      return ++issued;
    },
    accept(request: number) {
      if (request <= applied) return false;
      applied = request;
      return true;
    },
    invalidate() {
      // A mutation acknowledgement supersedes every read started before it.
      applied = ++issued;
    },
  };
}
