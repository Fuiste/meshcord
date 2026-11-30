/* Meshcord's Codec2 bridge. Each request gets its own bounded worker and private virtual filesystem. */
self.onmessage = async ({ data }) => {
  const { operation, mode, input } = data;
  if (
    !['encode', 'decode'].includes(operation) ||
    !['700C', '1200', '2400', '1300', '1400', '1600', '3200'].includes(mode) ||
    !(input instanceof Uint8Array) ||
    input.byteLength > 320000
  ) {
    self.postMessage({ error: 'invalid codec input' });
    return;
  }
  try {
    const encode = operation === 'encode';
    importScripts(encode ? 'c2enc.js' : 'c2dec.js');
    const module = {
      arguments: [mode, 'input', 'result'],
      locateFile: (name) => new URL(name, self.location.href).href,
      preRun: () => module.FS.writeFile('input', input),
      postRun: () => {
        const output = module.FS.readFile('result');
        self.postMessage({ output }, [output.buffer]);
      },
      print: () => {},
      printErr: () => {},
      onAbort: () => self.postMessage({ error: 'codec2 rejected the input' }),
    };
    await (encode ? self.createC2Enc : self.createC2Dec)(module);
  } catch {
    self.postMessage({ error: 'codec2 could not process the clip' });
  }
};
