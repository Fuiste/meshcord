import { useEffect, useRef, useState } from 'react';

import type { StationDesktopApi } from '../../shared/stationDesktop';
import type { StationLinkPreview } from '../../shared/stationLinks';
import type { ChatPart } from './messageAttention';

export function StationMessageText({
  api,
  parts,
  allowPreview = true,
}: {
  api: Pick<StationDesktopApi, 'linkPreview' | 'openWebLink'>;
  parts: readonly ChatPart[];
  allowPreview?: boolean;
}) {
  const first = allowPreview ? parts.find((part) => part.preview) : undefined;
  const previewUrl = first?.preview;
  const marker = useRef<HTMLSpanElement>(null);
  const [loaded, setLoaded] = useState<{ url: string; value: StationLinkPreview | null }>();
  const preview = loaded?.url === previewUrl ? loaded?.value : undefined;
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!previewUrl || !marker.current) return;
    const url = previewUrl;
    let live = true;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      observer.disconnect();
      void api.linkPreview(url).then(
        (value) => {
          if (live) setLoaded({ url, value });
        },
        () => {
          /* offline links remain usable */
        },
      );
    });
    observer.observe(marker.current);
    return () => {
      live = false;
      observer.disconnect();
    };
  }, [api, previewUrl]);
  const open = (href: string) => {
    setError(false);
    void api.openWebLink(href).catch(() => {
      setError(true);
    });
  };
  return (
    <>
      {parts.map((part, i) =>
        part.href ? (
          <a
            key={i}
            href={part.href}
            rel="noreferrer"
            className="station-text-link"
            onClick={(event) => {
              event.preventDefault();
              open(part.href!);
            }}
            onAuxClick={(event) => {
              if (event.button === 1) {
                event.preventDefault();
                open(part.href!);
              }
            }}
          >
            {part.text}
          </a>
        ) : part.mention ? (
          <mark className="station-own-mention" key={i}>
            {part.text}
          </mark>
        ) : (
          part.text
        ),
      )}
      {first && (
        <span ref={marker} className="station-preview-anchor">
          {preview && (
            <button
              type="button"
              className="station-url-card"
              onClick={() => {
                open(first.href!);
              }}
            >
              {preview.image && <img src={preview.image} alt="" />}
              <strong>{preview.title}</strong>
              {preview.description && <span>{preview.description}</span>}
            </button>
          )}
        </span>
      )}
      {error && <small role="status">could not open this link</small>}
    </>
  );
}
