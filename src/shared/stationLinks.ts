export interface StationLinkPreview {
  title: string;
  description?: string;
  image?: string;
}

export function webLink(value: unknown): URL | undefined {
  if (
    typeof value !== 'string' ||
    value.length > 2048 ||
    !/^https?:\/\//i.test(value) ||
    /[\s\\\p{Cc}]/u.test(value)
  )
    return;
  try {
    const url = new URL(value);
    if (!url.username && !url.password && url.hostname) return url;
  } catch {
    // catch-no-log-ok untrusted text may not be a URL.
  }
}
