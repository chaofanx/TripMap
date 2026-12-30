// Both Vercel collectors report the concrete URL, even for parameterized routes.
// Check the current location as well: injected SDKs can survive soft navigation.
export function filterHomeTelemetryEvent<T extends { url: string; route?: string }>(
  event: T,
  currentHref: string,
): T | null {
  try {
    const current = new URL(currentHref);
    if ((current.protocol !== 'https:' && current.protocol !== 'http:') || current.pathname !== '/') {
      return null;
    }

    const url = new URL(event.url, current.origin);
    if (url.origin !== current.origin || url.pathname !== '/' || (event.route && event.route !== '/')) {
      return null;
    }

    // Never report query parameters or fragments, even when tracking the homepage.
    return { ...event, url: `${current.origin}/` };
  } catch {
    // Unrecognized URLs are not safe to report.
    return null;
  }
}
