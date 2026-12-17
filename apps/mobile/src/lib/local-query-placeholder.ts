/** Retain an earlier snapshot only for the same profile and view scope. */
export function keepLocalSnapshot(...scope: readonly unknown[]) {
  return <T>(data: T | undefined, previous?: { queryKey: readonly unknown[] }) =>
    previous && scope.every((value, index) => Object.is(value, previous.queryKey[index + 1])) ? data : undefined;
}
