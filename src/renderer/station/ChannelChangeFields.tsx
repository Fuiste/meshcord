import type { ChannelChange } from '../../shared/stationSettings';

export function readChannelChange(
  action: ChannelChange['type'],
  form: HTMLFormElement,
): ChannelChange {
  if (action === 'remove') return { type: action };
  const data = new FormData(form);
  const nameField = data.get('name');
  const name = typeof nameField === 'string' ? nameField : '';
  if (action !== 'private') return { type: action, name };
  const input = form.elements.namedItem('key');
  const secret = input instanceof HTMLInputElement ? input.value : '';
  if (input instanceof HTMLInputElement) input.value = '';
  return { type: action, name, secret };
}

export function ChannelChangeFields({
  action,
  name,
}: {
  action: ChannelChange['type'];
  name?: string;
}) {
  if (action === 'remove') return null;
  return (
    <>
      <label>
        {action === 'hashtag' ? 'hashtag name' : 'channel name'}
        <input
          name="name"
          required
          maxLength={31}
          defaultValue={action === 'rename' ? name : ''}
          placeholder={action === 'hashtag' ? '#trail' : ''}
        />
      </label>
      {action === 'private' && (
        <label>
          128-bit channel key
          <input
            name="key"
            required
            pattern="[a-fA-F0-9]{32}"
            type="password"
            autoComplete="off"
            spellCheck={false}
          />
        </label>
      )}
    </>
  );
}
