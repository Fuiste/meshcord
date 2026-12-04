import { useEffect, useRef, useState } from 'react';

import { describeFailure } from './StationWorkspace';

export function StationWifiReveal({
  radio,
  reveal,
}: {
  radio: string;
  reveal: (id: string) => Promise<string>;
}) {
  const request = useRef(0);
  const [value, setValue] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState('');
  function hide() {
    request.current += 1;
    setValue(null);
    setReading(false);
  }
  useEffect(() => {
    const hidden = () => {
      if (document.hidden) hide();
    };
    window.addEventListener('blur', hide);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      request.current += 1;
      window.removeEventListener('blur', hide);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, []);
  useEffect(() => {
    if (value === null) return;
    const timer = setTimeout(hide, 15000);
    return () => {
      clearTimeout(timer);
    };
  }, [value]);
  async function show() {
    const id = ++request.current;
    setReading(true);
    setError('');
    try {
      const result = await reveal(radio);
      if (request.current === id) setValue(result);
    } catch (cause) {
      // catch-no-log-ok The station returns a credential-free failure.
      if (request.current === id) setError(describeFailure(cause));
    } finally {
      if (request.current === id) setReading(false);
    }
  }
  return (
    <div>
      {value === null ? (
        <button type="button" disabled={reading} onClick={() => void show()}>
          reveal saved wi-fi password
        </button>
      ) : (
        <>
          <label>
            saved wi-fi password{' '}
            <input type="text" readOnly value={value} autoComplete="off" spellCheck={false} />
          </label>
          <button type="button" onClick={hide}>
            hide password
          </button>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
