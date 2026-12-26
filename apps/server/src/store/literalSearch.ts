// Treat code and user input as literal text, including regular expression operators.
export function literalSearch(query: string) {
  return new RegExp(query.replace(/[.*+?^$()|[\]\\]/g, '\\$&'), 'iu');
}
