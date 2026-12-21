const TRIP_ID_ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';
const TRIP_ID_LENGTH = 8;
const MAX_UNBIASED_BYTE = 252; // 36 * 7

export const SHORT_TRIP_ID_RE = /^[a-z0-9]{8,10}$/;

export function isShortTripId(id: string): boolean {
  return SHORT_TRIP_ID_RE.test(id);
}

export function generateTripId(existingIds?: ReadonlySet<string>): string {
  for (let attempt = 0; attempt < 32; attempt++) {
    let id = '';
    while (id.length < TRIP_ID_LENGTH) {
      const bytes = new Uint8Array(TRIP_ID_LENGTH * 2);
      crypto.getRandomValues(bytes);
      for (const byte of bytes) {
        if (byte >= MAX_UNBIASED_BYTE) continue;
        id += TRIP_ID_ALPHABET[byte % TRIP_ID_ALPHABET.length];
        if (id.length === TRIP_ID_LENGTH) break;
      }
    }
    if (!existingIds?.has(id)) return id;
  }
  throw new Error('无法生成唯一的行程 ID');
}
