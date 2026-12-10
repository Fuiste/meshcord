import { Schema } from 'effect';

import { AnalyzerPreview, AnalyzerSave, AnalyzerSources } from '../../shared/stationAnalyzer';
import { CliUsageError } from './cliExit';

export const analyzerUsage = `  meshcord analyzer list                        list observation sources and their status
  meshcord analyzer preview <url>               discover compatible public channels
  meshcord analyzer save <source-id> <url> <channel>=<conversation>... --radio <key> --name <label> [--paused]
  meshcord analyzer remove <source-id>          stop the source and keep its receipts`;

export function planAnalyzer(
  verb: string,
  args: string[],
  flags: Record<string, string | boolean | undefined>,
  commandId: string,
) {
  const allowed = ['profile', 'json'];
  if (verb === 'save') allowed.push('radio', 'name', 'paused', 'command-id');
  if (verb === 'remove') allowed.push('command-id');
  if (Object.keys(flags).some((key) => !allowed.includes(key)))
    throw new CliUsageError('unsupported analyzer option');
  if (verb === 'list' && args.length === 0)
    return {
      action: 'query' as const,
      path: '/v1/analyzers',
      decode: Schema.decodeUnknownSync(AnalyzerSources),
    };
  if (verb === 'preview' && args.length === 1)
    return {
      action: 'query' as const,
      path: '/v1/analyzers/preview?' + new URLSearchParams({ url: args[0] }).toString(),
      decode: Schema.decodeUnknownSync(AnalyzerPreview),
    };
  if (verb === 'remove' && args.length === 1)
    return {
      action: 'mutate' as const,
      needsRadio: false,
      command: () => ({
        kind: 'analyzer.remove' as const,
        command_id: commandId,
        source_id: args[0],
      }),
    };
  if (verb === 'save' && args.length >= 3) {
    const [source_id, base_url, ...pairs] = args;
    const bindings = pairs.map((pair) => {
      const at = pair.lastIndexOf('=');
      if (at < 1 || at === pair.length - 1)
        throw new CliUsageError('specify each mapping as channel=conversation');
      return { channel: pair.slice(0, at), conversation_id: pair.slice(at + 1) };
    });
    const request = {
      kind: 'analyzer.save' as const,
      command_id: commandId,
      source_id,
      base_url,
      name: flags.name,
      radio_id: flags.radio,
      enabled: flags.paused !== true,
      bindings,
    };
    if (!Schema.is(AnalyzerSave)(request))
      throw new CliUsageError('specify a name, radio key and valid channel mappings');
    return { action: 'mutate' as const, needsRadio: false, command: () => request };
  }
  throw new CliUsageError('invalid analyzer command; see meshcord --help');
}
