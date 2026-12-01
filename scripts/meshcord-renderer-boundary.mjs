/** Inspect the emitted production graph, including lazy chunks. */
export function meshcordRendererBoundary() {
  const retiredEntries =
    /\/src\/renderer\/(?:App\.tsx|runtime\/(?:useMeshtasticRuntime|useReticulumRuntime|useMeshcomRuntime)\.ts)$/;
  return {
    name: 'meshcord-renderer-boundary',
    generateBundle(_options, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk') continue;
        for (const id of Object.keys(chunk.modules)) {
          const path = id.replaceAll('\\', '/');
          if (retiredEntries.test(path))
            this.error('inactive application runtime in meshcord: ' + path);
        }
      }
    },
  };
}
