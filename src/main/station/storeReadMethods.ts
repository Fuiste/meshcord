/** Only paged, read-only queries may run on the station's independent WAL reader. */
const methods = [
  'history',
  'readMessage',
  'search',
  'profileArchive',
  'profileArchiveIndex',
  'profileArchiveChunk',
  'nodeHistory',
  'instrumentHistory',
  'instrumentHistogram',
  'packetPage',
] as const;
export type StoreReadMethod = (typeof methods)[number];
const readMethods: ReadonlySet<string> = new Set(methods);
export function isStoreReadMethod(method: string): method is StoreReadMethod {
  return readMethods.has(method);
}
