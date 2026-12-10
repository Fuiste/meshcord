import './analyzerSourceSettings.css';

import { useEffect, useState } from 'react';

import type { AnalyzerSource, AnalyzerSourceInput } from '../../shared/stationAnalyzer';
import type { StationDesktopApi, StationDesktopSnapshot } from '../../shared/stationDesktop';
import { AnalyzerSourceEditor } from './AnalyzerSourceEditor';
import { describeFailure } from './describeFailure';
import { StationIcon } from './StationIcon';
import type { RunCommand } from './StationWorkspace';

export interface AnalyzerSettingsProps {
  api: StationDesktopApi;
  profile: string;
  snapshot: StationDesktopSnapshot;
  preferredRadio?: string;
  run: RunCommand;
  disabled: boolean;
}

export function StationAnalyzerSources(props: AnalyzerSettingsProps) {
  const { api, profile, snapshot, run, disabled } = props;
  const [sources, setSources] = useState<readonly AnalyzerSource[]>();
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);
  const [editing, setEditing] = useState<AnalyzerSource | 'new'>();
  const [removing, setRemoving] = useState('');
  const supported = snapshot.capabilities?.includes('analyzer.sources.v1') === true;
  useEffect(() => {
    if (!supported) return;
    let mounted = true;
    let timer: ReturnType<typeof setTimeout>;
    async function update() {
      try {
        const result = await api.analyzerSources(profile);
        if (mounted) {
          setSources(result.sources);
          setError('');
        }
      } catch (cause) {
        if (mounted) setError(describeFailure(cause));
      } finally {
        if (mounted) timer = setTimeout(() => void update(), 15000);
      }
    }
    void update();
    return () => {
      mounted = false;
      clearTimeout(timer);
    };
  }, [api, profile, supported, version]);

  async function save(input: AnalyzerSourceInput) {
    if (await run({ kind: 'analyzer.save', ...input })) {
      setEditing(undefined);
      setVersion((value) => value + 1);
    }
  }
  async function remove(id: string) {
    if (await run({ kind: 'analyzer.remove', source_id: id })) {
      setRemoving('');
      setVersion((value) => value + 1);
    }
  }
  return (
    <section className="station-analyzers" aria-label="observation sources">
      <header>
        <div>
          <h2>observation sources</h2>
          <p>
            an optional internet feed fills gaps in public channels. dimmed messages were heard by
            the analyzer and become ordinary chat messages when your radio hears them too. replies
            go through your radio.
          </p>
        </div>
        {supported && !editing && (
          <button
            type="button"
            className="station-primary"
            disabled={disabled}
            onClick={() => {
              setEditing('new');
            }}
          >
            <StationIcon name="add" /> add analyzer
          </button>
        )}
      </header>
      {!supported && <p>this station version does not support observation sources.</p>}
      {error && (
        <p role="alert" className="station-error">
          {error}
        </p>
      )}
      {editing ? (
        <AnalyzerSourceEditor
          key={editing === 'new' ? 'new' : editing.source_id}
          {...props}
          initial={editing === 'new' ? undefined : editing}
          save={save}
          cancel={() => {
            setEditing(undefined);
          }}
        />
      ) : (
        supported && (
          <div className="station-source-list">
            {sources === undefined && !error && <p role="status">loading observation sources…</p>}
            {sources?.length === 0 && <p>no analyzers connected.</p>}
            {sources?.map((source) => (
              <section
                className="station-source-row"
                key={source.source_id}
                aria-label={source.name}
              >
                <header>
                  <StationIcon name="observations" />
                  <h3>{source.name}</h3>
                  <small data-state={source.state}>{source.state.replace('_', ' ')}</small>
                </header>
                <p className="station-source-url">{source.base_url}</p>
                <p>
                  {snapshot.radios.find((r) => r.radio_id === source.radio_id)?.name ??
                    source.radio_id.slice(0, 12)}{' '}
                  · {source.bindings.map((b) => b.channel).join(', ')}
                </p>
                {source.last_success_at !== null && (
                  <p>last contact · {new Date(source.last_success_at).toLocaleString()}</p>
                )}
                {source.gap && <p>some messages may be missing from the catch-up window.</p>}
                {source.error && <p className="station-error">{source.error}</p>}
                <div className="station-source-actions">
                  {removing === source.source_id ? (
                    <>
                      <span>remove source and keep its receipts?</span>
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={() => void remove(source.source_id)}
                      >
                        remove source
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRemoving('');
                        }}
                      >
                        cancel
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={() => {
                          setEditing(source);
                        }}
                      >
                        edit channels
                      </button>
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={() =>
                          void save({
                            source_id: source.source_id,
                            radio_id: source.radio_id,
                            name: source.name,
                            base_url: source.base_url,
                            enabled: !source.enabled,
                            bindings: source.bindings.map(({ channel, conversation_id }) => ({
                              channel,
                              conversation_id,
                            })),
                          })
                        }
                      >
                        {source.enabled ? 'pause' : 'resume'}
                      </button>
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={() => {
                          setRemoving(source.source_id);
                        }}
                      >
                        remove
                      </button>
                    </>
                  )}
                </div>
              </section>
            ))}
          </div>
        )
      )}
    </section>
  );
}
