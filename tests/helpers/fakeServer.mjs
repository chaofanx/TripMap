export const fake = {
  savedTrips: null,
  config: {
    amapWebServiceKey: '',
    amapJsKey: '',
    amapSecurityCode: '',
    airlabsApiKey: '',
    aviationstackKey: '',
    llmBaseUrl: '',
    llmApiKey: '',
    llmModel: '',
    unsplashAccessKey: '',
  },
  prefs: undefined,
  versions: { trip_1: 123 },
  lastSavedState: null,
  lastSavedConfig: null,
  lastSavedPrefs: null,
  uploaded: null,
  savedUploadResult: '/uploads/guide_test.png',
  uploadedImage: null,
  expenseResult: null,
  lastExpense: null,
  exchangeRatesCache: null,
  cityCoverCache: new Map(),
};

const limits = new Map();
export function resetFake() {
  limits.clear();
  fake.savedTrips = null;
  fake.config = {
    amapWebServiceKey: '',
    amapJsKey: '',
    amapSecurityCode: '',
    airlabsApiKey: '',
    aviationstackKey: '',
    llmBaseUrl: '',
    llmApiKey: '',
    llmModel: '',
    unsplashAccessKey: '',
  };
  fake.prefs = undefined;
  fake.versions = { trip_1: 123 };
  fake.lastSavedState = null;
  fake.lastSavedConfig = null;
  fake.lastSavedPrefs = null;
  fake.uploaded = null;
  fake.savedUploadResult = '/uploads/guide_test.png';
  fake.uploadedImage = null;
  fake.expenseResult = null;
  fake.lastExpense = null;
  fake.exchangeRatesCache = null;
  fake.cityCoverCache = new Map();
}

export async function loadSavedTrips() {
  return fake.savedTrips;
}

export async function loadStoredConfig() {
  return { ...fake.config };
}

export async function loadUserPlanPrefs() {
  return fake.prefs;
}

export async function saveStoredConfig(next) {
  fake.lastSavedConfig = { ...next };
  fake.config = { ...next };
}

export async function saveUserPlanPrefs(workspaceId, prefs) {
  fake.lastSavedPrefs = { workspaceId, prefs };
  fake.prefs = prefs;
}

export async function saveTripsState(workspaceId, payload) {
  fake.lastSavedState = { workspaceId, payload };
  return fake.versions;
}

export async function saveUploadedImage(filename, mimeType, data, workspaceId) {
  fake.uploaded = { filename, mimeType, size: data.length, workspaceId };
  return fake.savedUploadResult;
}

export async function loadUploadedImage() {
  return fake.uploadedImage;
}

export async function loadExchangeRatesCache() {
  return fake.exchangeRatesCache;
}

export async function saveExchangeRatesCache(next) {
  fake.exchangeRatesCache = next;
}

export async function loadCityCoverCache(city) {
  return fake.cityCoverCache.get(city) ?? null;
}

export async function loadCityCoverCaches(cities) {
  const map = new Map();
  for (const city of cities) {
    const rec = fake.cityCoverCache.get(city);
    if (rec) map.set(city, rec);
  }
  return map;
}

export async function saveCityCoverCache(record) {
  fake.cityCoverCache.set(record.city, record);
}

export async function clearNegativeCityCoverCache() {
  for (const [city, rec] of fake.cityCoverCache.entries()) {
    if (rec.source === 'none') fake.cityCoverCache.delete(city);
  }
}

export function getPrisma() {
  return {
    tripRecord: {},
    async $queryRaw(_sql, key, resetAt) {
      const count = (limits.get(key) ?? 0) + 1;
      limits.set(key, count);
      return [{ count, resetAt }];
    },
    async $executeRaw() {},
  };
}
