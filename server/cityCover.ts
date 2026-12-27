import type { CityCoverRecord, CityCoverSource } from './storage.js';

export const WIKIMEDIA_USER_AGENT =
  'TripMap/1.0 (https://github.com/chaofanx/TripMap) NodeFetch';

const REQUEST_TIMEOUT_MS = 6000;

const DISALLOWED_EXT_RE = /\.(svg|tif|tiff|gif|pdf|ogg|ogv|webm|djvu)(\?|$)/i;
const NON_SCENIC_EN_RE =
  /(?:^|[_\-\s/])(flag|coat[_\s-]?of[_\s-]?arms|emblem|seal|logo|map|locator|location|admin|division|district[_\s-]?map|blank|icon|symbol|badge|map_of|in_china|in_.*province)(?:[_\-\s./]|$)/i;
const NON_SCENIC_ZH_RE = /地图|区划|行政区|位置图|市徽|旗帜|标志|示意图/;

interface ResolvedCover {
  imageUrl: string;
  source: Exclude<CityCoverSource, 'none'>;
  creditName: string;
  creditUrl: string;
}

export function normalizeCityName(raw: string): string {
  let s = String(raw || '')
    .trim()
    .replace(/\s+/g, ' ');
  if (!s) return '';
  if (s.length > 60) s = s.slice(0, 60).trim();
  if (/^trip[_-]/i.test(s)) return '';
  if (s.endsWith('特别行政区') && s.length > 5) {
    s = s.slice(0, -5);
  } else if (s.endsWith('市') && s.length >= 3) {
    s = s.slice(0, -1);
  }
  return s.trim();
}

export function isAllowedCoverImageUrl(rawUrl: string): boolean {
  if (!rawUrl) return false;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  const host = parsed.hostname.toLowerCase();
  if (host === 'upload.wikimedia.org') return true;
  if (host === 'images.unsplash.com') return true;
  if (host.endsWith('.autonavi.com') || host.endsWith('.amap.com')) return true;
  return false;
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function isValidScenicImage(
  url: string,
  width?: number,
  height?: number,
  filename?: string
): boolean {
  if (!url) return false;
  if (DISALLOWED_EXT_RE.test(url)) return false;
  if (filename && DISALLOWED_EXT_RE.test(filename)) return false;

  const decodedTarget = `${safeDecode(url)} ${safeDecode(filename || '')}`;
  if (NON_SCENIC_EN_RE.test(decodedTarget)) return false;
  if (NON_SCENIC_ZH_RE.test(decodedTarget)) return false;

  if (
    typeof width === 'number' &&
    typeof height === 'number' &&
    width > 0 &&
    height > 0
  ) {
    if (width < 400) return false;
    if (width / height < 0.85) return false;
  }
  return true;
}

function stripHtmlTags(raw: string): string {
  return raw.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
}

interface WikiPage {
  missing?: boolean;
  title?: string;
  pageimage?: string;
  fullurl?: string;
  thumbnail?: {
    source?: string;
    width?: number;
    height?: number;
  };
  langlinks?: Array<{ title?: string }>;
}

interface WikiQueryResponse {
  query?: {
    pages?: WikiPage[];
  };
}

async function queryWikipediaPage(
  host: 'zh.wikipedia.org' | 'en.wikipedia.org',
  title: string,
  includeEnLanglink: boolean
): Promise<WikiPage | null> {
  const url = new URL(`https://${host}/w/api.php`);
  url.searchParams.set('action', 'query');
  url.searchParams.set('format', 'json');
  url.searchParams.set('formatversion', '2');
  url.searchParams.set('redirects', '1');
  url.searchParams.set(
    'prop',
    includeEnLanglink ? 'pageimages|langlinks|info' : 'pageimages|info'
  );
  url.searchParams.set('piprop', 'thumbnail|name');
  url.searchParams.set('pithumbsize', '1200');
  url.searchParams.set('inprop', 'url');
  if (includeEnLanglink) {
    url.searchParams.set('lllang', 'en');
    url.searchParams.set('lllimit', '1');
  }
  url.searchParams.set('titles', title);

  const resp = await fetch(url.toString(), {
    headers: { 'User-Agent': WIKIMEDIA_USER_AGENT },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!resp.ok) return null;
  const data = (await resp.json()) as WikiQueryResponse;
  return data.query?.pages?.[0] ?? null;
}

function extractWikiPageCover(page: WikiPage | null): ResolvedCover | null {
  if (!page || page.missing) return null;
  const source = page.thumbnail?.source || '';
  if (!isAllowedCoverImageUrl(source)) return null;
  if (
    !isValidScenicImage(
      source,
      page.thumbnail?.width,
      page.thumbnail?.height,
      page.pageimage
    )
  ) {
    return null;
  }
  return {
    imageUrl: source,
    source: 'wikimedia',
    creditName: 'Wikimedia Commons',
    creditUrl: page.fullurl || '',
  };
}

interface CommonsPage {
  title?: string;
  imageinfo?: Array<{
    url?: string;
    thumburl?: string;
    width?: number;
    height?: number;
    thumbwidth?: number;
    thumbheight?: number;
    mime?: string;
    descriptionurl?: string;
    extmetadata?: {
      Artist?: { value?: string };
    };
  }>;
}

interface CommonsQueryResponse {
  query?: {
    pages?: CommonsPage[];
  };
}

async function queryCommonsSearch(searchTerm: string): Promise<ResolvedCover | null> {
  const url = new URL('https://commons.wikimedia.org/w/api.php');
  url.searchParams.set('action', 'query');
  url.searchParams.set('format', 'json');
  url.searchParams.set('formatversion', '2');
  url.searchParams.set('generator', 'search');
  url.searchParams.set('gsrnamespace', '6');
  url.searchParams.set('gsrlimit', '8');
  url.searchParams.set('gsrsearch', `${searchTerm} filetype:bitmap`);
  url.searchParams.set('prop', 'imageinfo');
  url.searchParams.set('iiprop', 'url|size|mime|extmetadata');
  url.searchParams.set('iiurlwidth', '1200');

  const resp = await fetch(url.toString(), {
    headers: { 'User-Agent': WIKIMEDIA_USER_AGENT },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!resp.ok) return null;
  const data = (await resp.json()) as CommonsQueryResponse;
  const pages = data.query?.pages;
  if (!Array.isArray(pages) || pages.length === 0) return null;

  const allowedMimes = new Set(['image/jpeg', 'image/png', 'image/webp']);
  const candidates: Array<{ cover: ResolvedCover; landscape: boolean }> = [];

  for (const page of pages) {
    const info = page.imageinfo?.[0];
    if (!info || !info.mime || !allowedMimes.has(info.mime.toLowerCase())) continue;
    const candidateUrl = info.thumburl || info.url || '';
    if (!isAllowedCoverImageUrl(candidateUrl)) continue;
    const w = info.width ?? info.thumbwidth;
    const h = info.height ?? info.thumbheight;
    if (!isValidScenicImage(candidateUrl, w, h, page.title)) continue;

    const artistRaw = info.extmetadata?.Artist?.value || '';
    const artist = stripHtmlTags(artistRaw).slice(0, 60);
    const landscape =
      typeof w === 'number' &&
      typeof h === 'number' &&
      h > 0 &&
      w >= 600 &&
      w / h >= 1.15;

    candidates.push({
      landscape,
      cover: {
        imageUrl: candidateUrl,
        source: 'wikimedia',
        creditName: artist || 'Wikimedia Commons',
        creditUrl: info.descriptionurl || '',
      },
    });
  }

  const preferred = candidates.find((c) => c.landscape) ?? candidates[0];
  return preferred ? preferred.cover : null;
}

export async function fetchWikimediaCover(
  city: string
): Promise<{ cover: ResolvedCover | null; enTitle?: string }> {
  // Step 1a: zh.wikipedia.org
  let zhPage = await queryWikipediaPage('zh.wikipedia.org', city, true);
  if (zhPage?.missing && !city.endsWith('市')) {
    zhPage = await queryWikipediaPage('zh.wikipedia.org', `${city}市`, true);
  }
  const enTitle = zhPage?.langlinks?.[0]?.title?.trim() || undefined;
  const zhCover = extractWikiPageCover(zhPage);
  if (zhCover) return { cover: zhCover, enTitle };

  // Step 1b: en.wikipedia.org
  if (enTitle) {
    const enPage = await queryWikipediaPage('en.wikipedia.org', enTitle, false);
    const enCover = extractWikiPageCover(enPage);
    if (enCover) return { cover: enCover, enTitle };
  }

  // Step 1c: commons.wikimedia.org search
  const commonsCover = await queryCommonsSearch(enTitle || city);
  return { cover: commonsCover, enTitle };
}

interface UnsplashSearchResponse {
  results?: Array<{
    urls?: { regular?: string };
    user?: {
      name?: string;
      links?: { html?: string };
    };
  }>;
}

export async function fetchUnsplashCover(
  city: string,
  enTitle: string | undefined,
  accessKey: string
): Promise<ResolvedCover | null> {
  const key = accessKey.trim();
  if (!key) return null;

  const q = enTitle
    ? `${enTitle.replace(/\([^)]*\)/g, ' ').replace(/,/g, ' ').replace(/\s+/g, ' ').trim()} city landscape`
    : `${city} city`;
  const url = new URL('https://api.unsplash.com/search/photos');
  url.searchParams.set('query', q);
  url.searchParams.set('orientation', 'landscape');
  url.searchParams.set('per_page', '5');
  url.searchParams.set('content_filter', 'high');

  const resp = await fetch(url.toString(), {
    headers: {
      Authorization: `Client-ID ${key}`,
      'Accept-Version': 'v1',
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!resp.ok) return null;
  const data = (await resp.json()) as UnsplashSearchResponse;
  for (const photo of data.results || []) {
    const regular = photo.urls?.regular || '';
    if (!isAllowedCoverImageUrl(regular)) continue;
    const creditUrl = photo.user?.links?.html
      ? `${photo.user.links.html}?utm_source=tripmap&utm_medium=referral`
      : 'https://unsplash.com';
    return {
      imageUrl: regular,
      source: 'unsplash',
      creditName: (photo.user?.name || 'Unsplash').slice(0, 60),
      creditUrl,
    };
  }
  return null;
}

interface AmapPlaceResponse {
  status?: string;
  pois?: Array<{
    name?: string;
    photos?: Array<{ url?: string }>;
  }>;
}

async function queryAmapScenicPhoto(
  keywords: string,
  city: string,
  amapKey: string
): Promise<ResolvedCover | null> {
  const url = new URL('https://restapi.amap.com/v3/place/text');
  url.searchParams.set('key', amapKey);
  url.searchParams.set('keywords', keywords);
  url.searchParams.set('city', city);
  url.searchParams.set('citylimit', 'true');
  url.searchParams.set('types', '110000');
  url.searchParams.set('offset', '10');
  url.searchParams.set('page', '1');
  url.searchParams.set('extensions', 'all');

  const resp = await fetch(url.toString(), {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!resp.ok) return null;
  const data = (await resp.json()) as AmapPlaceResponse;
  if (data.status !== '1' || !Array.isArray(data.pois)) return null;

  for (const poi of data.pois) {
    for (const photo of poi.photos || []) {
      const rawUrl = String(photo.url || '').trim();
      if (!rawUrl) continue;
      const httpsUrl = rawUrl.replace(/^http:\/\//i, 'https://');
      if (!isAllowedCoverImageUrl(httpsUrl)) continue;
      return {
        imageUrl: httpsUrl,
        source: 'amap',
        creditName: String(poi.name || '高德地图').slice(0, 40),
        creditUrl: '',
      };
    }
  }
  return null;
}

export async function fetchAmapPoiCover(
  city: string,
  amapKey: string
): Promise<ResolvedCover | null> {
  const key = amapKey.trim();
  if (!key) return null;
  const first = await queryAmapScenicPhoto(`${city} 风景名胜`, city, key);
  if (first) return first;
  return queryAmapScenicPhoto(city, city, key);
}

export async function resolveCityCover(
  city: string,
  keys: { unsplashAccessKey: string; amapWebServiceKey: string }
): Promise<CityCoverRecord> {
  let enTitle: string | undefined;

  // Tier 1: Wikipedia / Wikimedia Commons
  try {
    const wiki = await fetchWikimediaCover(city);
    enTitle = wiki.enTitle;
    if (wiki.cover) {
      return { city, ...wiki.cover, fetchedAt: Date.now() };
    }
  } catch {
    // Fall through to Tier 2
  }

  // Tier 2: Unsplash
  if (keys.unsplashAccessKey.trim()) {
    try {
      const unsplash = await fetchUnsplashCover(city, enTitle, keys.unsplashAccessKey);
      if (unsplash) {
        return { city, ...unsplash, fetchedAt: Date.now() };
      }
    } catch {
      // Fall through to Tier 3
    }
  }

  // Tier 3: AMap POI
  if (keys.amapWebServiceKey.trim()) {
    try {
      const amap = await fetchAmapPoiCover(city, keys.amapWebServiceKey);
      if (amap) {
        return { city, ...amap, fetchedAt: Date.now() };
      }
    } catch {
      // Fall through to negative cache
    }
  }

  return {
    city,
    imageUrl: '',
    source: 'none',
    creditName: '',
    creditUrl: '',
    fetchedAt: Date.now(),
  };
}
