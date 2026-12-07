import { useEffect, useRef, useState } from 'react';

import type { DesktopContact } from '../../shared/stationContacts';
import type { StationDesktopApi } from '../../shared/stationDesktop';
import { ContactTelemetry } from './ContactTelemetry';
import { describeFailure } from './describeFailure';
import { ExportSelectionButton } from './ExportSelectionButton';
import {
  type NodeIdentity,
  nodeKind,
  nodeLocation,
  nodeName,
  nodeTime,
  openNodeChat,
} from './nodeDirectory';
import { NodeReadings } from './NodeReadings';
import { RepeaterAccess } from './RepeaterAccess';
import { RepeaterPathHistory } from './RepeaterPathHistory';
import { StationAvatar } from './StationAvatar';
import { StationContactPermissions } from './StationContactPermissions';
import { StationIcon } from './StationIcon';
import { StationRepeater } from './StationRepeater';

export type NodePane = 'overview' | 'paths' | 'manage' | 'identity';
interface Props {
  api: StationDesktopApi;
  profile: string;
  radio: string;
  peer: NodeIdentity;
  contact?: DesktopContact;
  connected: boolean;
  revision: string;
  initialSeries?: string;
  modal: boolean;
  close: () => void;
  onOpenConversation: (id: string) => void;
  onOpenRoom: (radio: string, peer: string) => void;
  onFavoriteChange: (favorite: boolean) => void;
  onContactChange: (verified?: DesktopContact) => void;
  onPinsChange: () => void;
}

export function StationNodeInspector(props: Props) {
  const { api, profile, radio, peer, contact, connected, modal, revision, close } = props;
  const dialog = useRef<HTMLDialogElement>(null);
  const paneBody = useRef<HTMLDivElement>(null);
  const controls = useRef<HTMLDivElement>(null);
  const [pane, setPane] = useState<NodePane>('overview');
  const [observation, setObservation] = useState(0);
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const [saved, setSaved] = useState(false);
  const repeater = peer.type === 2;
  const available = connected && peer.active;
  const updated = revision + '/' + String(observation);
  function observed() {
    setObservation((n) => n + 1);
  }

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    element.showModal();
    return () => {
      element.close();
    };
  }, [modal]);

  async function act(effect: () => Promise<void>) {
    setWorking(true);
    setError('');
    try {
      await effect();
    } catch (cause) {
      // catch-no-log-ok The selected node displays the failed action.
      setError(describeFailure(cause));
    } finally {
      setWorking(false);
    }
  }
  const chatButton = (
    <button
      disabled={working}
      onClick={() =>
        void act(async () => {
          const id = await openNodeChat(api, profile, radio, peer.public_key, peer.conversation_id);
          props.onOpenConversation(id);
        })
      }
    >
      <StationIcon name="chat" />
      open chat
    </button>
  );
  const readings = (
    <NodeReadings
      api={api}
      profile={profile}
      radio={radio}
      peer={peer.public_key}
      revision={updated}
      initialSeries={props.initialSeries}
      onPinsChange={props.onPinsChange}
    />
  );
  const content = (
    <section className="node-inspector" aria-label="selected station">
      <header className="node-hero">
        <StationAvatar identity={peer.public_key} />
        <div className="node-hero-identity">
          <span>
            {nodeKind(peer.type)} ·{' '}
            {peer.active
              ? 'in radio inventory'
              : contact?.heard_advert
                ? 'heard locally'
                : 'retained locally'}
          </span>
          <h2>{nodeName(peer)}</h2>
          <small title={peer.public_key}>
            {peer.public_key.slice(0, 12)}…{peer.public_key.slice(-6)}
          </small>
        </div>
        <button
          type="button"
          className="node-dismiss"
          aria-label="close details"
          title="close details"
          onClick={close}
        >
          <StationIcon name="close" />
        </button>
      </header>
      <div className="node-quick">
        {!peer.active && contact?.saveable_advert && (
          <button
            disabled={!connected || working}
            title={
              connected
                ? 'save using the verified advert'
                : 'connect this radio to save the contact'
            }
            onClick={() =>
              void act(async () => {
                await api.command(profile, {
                  kind: 'contacts.save_advert',
                  command_id: crypto.randomUUID(),
                  radio_id: radio,
                  peer_key: peer.public_key,
                });
                const page = await api.contacts(profile, radio, { search: peer.public_key });
                const verified = page.contacts.find(
                  (row) => row.public_key === peer.public_key && row.active,
                );
                if (!verified)
                  throw new Error(
                    'the refreshed radio inventory has not confirmed this contact yet.',
                  );
                props.onContactChange(verified);
                setSaved(true);
              })
            }
          >
            save to radio
          </button>
        )}
        {pane === 'overview' && available && (repeater || peer.type === 4) && (
          <button
            type="button"
            onClick={() => {
              controls.current?.focus({ preventScroll: true });
              controls.current?.scrollIntoView({ block: 'start' });
            }}
          >
            <StationIcon name="signal" />
            live controls
          </button>
        )}
        {peer.type === 3 ? (
          <button
            onClick={() => {
              props.onOpenRoom(radio, peer.public_key);
            }}
          >
            <StationIcon name="rooms" />
            open room
          </button>
        ) : (
          (peer.type === 1 || !!peer.conversation_id) && chatButton
        )}
        <button
          disabled={working}
          aria-pressed={!!peer.favorite}
          onClick={() =>
            void act(async () => {
              await api.command(profile, {
                kind: 'friend.set',
                command_id: crypto.randomUUID(),
                radio_id: radio,
                peer_key: peer.public_key,
                pinned: !peer.favorite,
              });
              props.onFavoriteChange(!peer.favorite);
            })
          }
        >
          {peer.favorite ? 'remove from favorites' : 'add to favorites'}
        </button>
      </div>
      {saved && peer.active && (
        <p className="node-save-receipt" role="status">
          contact verified in radio inventory
        </p>
      )}
      {error && (
        <p role="alert" className="station-error">
          {error}
        </p>
      )}
      <nav className="node-panes" aria-label="node views">
        {(
          ['overview', ...(repeater ? (['paths', 'manage'] as const) : []), 'identity'] as const
        ).map((id) => (
          <button
            type="button"
            key={id}
            aria-pressed={pane === id}
            onClick={() => {
              setPane(id);
              paneBody.current?.scrollTo?.({ top: 0 });
            }}
          >
            {id}
          </button>
        ))}
      </nav>
      <div className="node-pane-body" ref={paneBody}>
        {pane === 'overview' && readings}
        {pane === 'overview' && !peer.active && peer.type === 0 && (
          <RepeaterAccess
            key={[profile, radio, peer.public_key].join('/')}
            api={api}
            profile={profile}
            radio={radio}
            peer={peer.public_key}
          />
        )}
        {pane === 'overview' && (
          <>
            <dl className="node-facts">
              <div>
                <dt>last advert</dt>
                <dd>{nodeTime(peer.last_advert_seconds)}</dd>
              </div>
              <div>
                <dt>station link</dt>
                <dd>{connected ? 'radio connected' : 'offline directory'}</dd>
              </div>
              {contact?.latitude != null && contact.longitude != null && (
                <div>
                  <dt>reported position</dt>
                  <dd>{nodeLocation(contact)}</dd>
                </div>
              )}
            </dl>
          </>
        )}
        <div ref={controls} tabIndex={-1} className="node-live-anchor">
          {repeater && (
            <StationRepeater
              key={[profile, radio, peer.public_key, available].join('/')}
              api={api}
              profile={profile}
              radio={radio}
              peer={peer.public_key}
              connected={connected}
              inInventory={peer.active}
              pane={pane}
              onObserved={observed}
            />
          )}
          {pane === 'overview' && (
            <>
              {available && peer.type === 4 && (
                <ContactTelemetry
                  api={api}
                  profile={profile}
                  radio={radio}
                  peer={peer.public_key}
                  onObserved={observed}
                />
              )}
            </>
          )}
        </div>
        {repeater && pane === 'paths' && (
          <RepeaterPathHistory
            api={api}
            profile={profile}
            radio={radio}
            peer={peer.public_key}
            revision={updated}
          />
        )}
        {pane === 'identity' && (
          <>
            <h3>identity &amp; access</h3>
            {peer.type !== 1 && peer.type !== 3 && !peer.conversation_id && contact && chatButton}
            <dl className="node-facts node-identity-facts">
              <div>
                <dt>public key</dt>
                <dd>
                  <code>{peer.public_key}</code>
                </dd>
              </div>
              <div>
                <dt>type</dt>
                <dd>{nodeKind(peer.type)}</dd>
              </div>
              <div>
                <dt>reported position</dt>
                <dd>{contact ? nodeLocation(contact) : 'unreported'}</dd>
              </div>
            </dl>
            {contact && (contact.active || !contact.heard_advert) && (
              <StationContactPermissions
                api={api}
                profile={profile}
                radio={radio}
                peer={contact}
                connected={connected}
                refresh={props.onContactChange}
              />
            )}
            {available && peer.type === 1 && (
              <details>
                <summary>request contact telemetry</summary>
                <ContactTelemetry
                  api={api}
                  profile={profile}
                  radio={radio}
                  peer={peer.public_key}
                  onObserved={observed}
                />
              </details>
            )}
          </>
        )}
        {(pane === 'overview' || pane === 'identity') &&
          contact?.latitude != null &&
          contact.longitude != null && (
            <ExportSelectionButton
              api={api}
              profile={profile}
              target={{ kind: 'waypoint', radio, id: peer.public_key }}
            />
          )}
      </div>
    </section>
  );
  return modal ? (
    <dialog
      ref={dialog}
      className="station-node-dialog"
      aria-label={nodeName(peer)}
      onCancel={close}
    >
      {content}
    </dialog>
  ) : (
    content
  );
}
