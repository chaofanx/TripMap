import type { PlaceCategory, PlaceItem, TransportMode } from '../types/trip';

const PI = Math.PI;
const AXIS = 6378245.0;
// biome-ignore lint/correctness/noPrecisionLoss: standard GCJ-02 offset constant
const OFFSET = 0.00669342162296594323;

function outOfChina(lng: number, lat: number): boolean {
  return lng < 72.004 || lng > 137.8347 || lat < 0.8293 || lat > 55.8271;
}

function transformLat(x: number, y: number): number {
  let ret =
    -100.0 +
    2.0 * x +
    3.0 * y +
    0.2 * y * y +
    0.1 * x * y +
    0.2 * Math.sqrt(Math.abs(x));
  ret +=
    ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) /
    3.0;
  ret +=
    ((20.0 * Math.sin(y * PI) + 40.0 * Math.sin((y / 3.0) * PI)) * 2.0) / 3.0;
  ret +=
    ((160.0 * Math.sin((y / 12.0) * PI) + 320 * Math.sin((y * PI) / 30.0)) *
      2.0) /
    3.0;
  return ret;
}

function transformLng(x: number, y: number): number {
  let ret =
    300.0 +
    x +
    2.0 * y +
    0.1 * x * x +
    0.1 * x * y +
    0.1 * Math.sqrt(Math.abs(x));
  ret +=
    ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) /
    3.0;
  ret +=
    ((20.0 * Math.sin(x * PI) + 40.0 * Math.sin((x / 3.0) * PI)) * 2.0) / 3.0;
  ret +=
    ((150.0 * Math.sin((x / 12.0) * PI) + 300.0 * Math.sin((x / 30.0) * PI)) *
      2.0) /
    3.0;
  return ret;
}

/** Convert WGS-84 (GPS / OpenStreetMap) to GCJ-02 (AMap China Mars coordinates) */
export function wgs84ToGcj02(lng: number, lat: number): [number, number] {
  if (outOfChina(lng, lat)) return [lng, lat];
  let dLat = transformLat(lng - 105.0, lat - 35.0);
  let dLng = transformLng(lng - 105.0, lat - 35.0);
  const radLat = (lat / 180.0) * PI;
  let magic = Math.sin(radLat);
  magic = 1 - OFFSET * magic * magic;
  const sqrtMagic = Math.sqrt(magic);
  dLat = (dLat * 180.0) / (((AXIS * (1 - OFFSET)) / (magic * sqrtMagic)) * PI);
  dLng = (dLng * 180.0) / ((AXIS / sqrtMagic) * Math.cos(radLat) * PI);
  return [Number((lng + dLng).toFixed(6)), Number((lat + dLat).toFixed(6))];
}

/** Calculate Haversine distance in meters between two coordinates */
export function calcStraightDistanceMeters(
  lng1: number,
  lat1: number,
  lng2: number,
  lat2: number
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

export function defaultTransportMode(straightMeters: number): TransportMode {
  return straightMeters > 850000 ? 'flight' : straightMeters > 55000 ? 'train' : 'taxi';
}

/** Estimate realistic road distance, duration, and taxi cost when AMap routing isn't used */
export function estimateFallbackSegment(
  lng1: number,
  lat1: number,
  lng2: number,
  lat2: number,
  mode: TransportMode
): {
  distanceMeters: number;
  durationMinutes: number;
  estimatedTaxiCost?: number;
  autoSummary: string;
} {
  const straight = calcStraightDistanceMeters(lng1, lat1, lng2, lat2);
  if (straight < 30) {
    return {
      distanceMeters: straight,
      durationMinutes: 1,
      autoSummary: '同位置 / 步行即达',
    };
  }

  switch (mode) {
    case 'walk': {
      const walkDist = Math.round(straight * 1.28);
      const mins = Math.max(2, Math.round(walkDist / 72)); // ~4.3 km/h
      return {
        distanceMeters: walkDist,
        durationMinutes: mins,
        autoSummary: '按步行路网系数估算',
      };
    }
    case 'taxi': {
      const roadDist = Math.round(straight * 1.35);
      // City speed ~26km/h + 4 min pickup/traffic buffer
      const mins = Math.max(5, Math.round(roadDist / 430) + 4);
      const km = roadDist / 1000;
      const fare = km <= 3 ? 12 : Math.round(12 + (km - 3) * 2.6);
      return {
        distanceMeters: roadDist,
        durationMinutes: mins,
        estimatedTaxiCost: fare,
        autoSummary: `预估打车约 ¥${fare}（直线 ${(straight / 1000).toFixed(1)}km）`,
      };
    }
    case 'transit': {
      const transitDist = Math.round(straight * 1.38);
      // Including walk to station + wait + subway/bus speed
      const mins = Math.max(12, Math.round(transitDist / 380) + 10);
      return {
        distanceMeters: transitDist,
        durationMinutes: mins,
        autoSummary: '含进出站步行与候车估算',
      };
    }
    case 'train': {
      const railDist = Math.round(straight * 1.2);
      const mins = Math.max(25, Math.round(railDist / 3500) + 15);
      return {
        distanceMeters: railDist,
        durationMinutes: mins,
        autoSummary: '城际/高铁估算（可手动修改准确时长）',
      };
    }
    case 'flight': {
      const mins = Math.max(60, Math.round(straight / 11500) + 35);
      return {
        distanceMeters: straight,
        durationMinutes: mins,
        autoSummary: '直线航程估算（可填写航班时刻）',
      };
    }
  }
}

/** Generate smooth quadratic Bezier curve points for flights/trains or scenic arcs */
export function buildCurvedArc(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
  curvature = 0.18,
  steps = 28
): [number, number][] {
  const midLat = (lat1 + lat2) / 2;
  const midLng = (lng1 + lng2) / 2;
  const dLat = lat2 - lat1;
  const dLng = lng2 - lng1;
  const ctrlLat = midLat - dLng * curvature;
  const ctrlLng = midLng + dLat * curvature;

  const pts: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const inv = 1 - t;
    const lat = inv * inv * lat1 + 2 * inv * t * ctrlLat + t * t * lat2;
    const lng = inv * inv * lng1 + 2 * inv * t * ctrlLng + t * t * lng2;
    pts.push([lat, lng]);
  }
  return pts;
}

/** Infer PlaceCategory from AMap type/typecode or POI name */
export function inferCategoryFromPoi(
  name: string,
  typeStr = '',
  typecode = ''
): PlaceCategory {
  const combined = `${name} ${typeStr}`;
  if (
    typecode.startsWith('1501') ||
    typecode.startsWith('1502') ||
    typecode.startsWith('1504') ||
    /机场|高铁|火车站|动车站|航站楼|客运站|码头/.test(combined)
  ) {
    return 'transport_hub';
  }
  if (
    typecode.startsWith('10') ||
    /酒店|宾馆|民宿|客栈|青旅|度假村|旅馆|亚朵|全季|汉庭|如家|希尔顿|万豪|洲际|华住/.test(
      combined
    )
  ) {
    return 'hotel';
  }
  if (
    typecode.startsWith('05') ||
    /餐厅|美食|小吃|火锅|烧烤|咖啡|奶茶|茶馆|面馆|酒楼|老字号|甜品|冰室|姜母鸭|大排档|食堂|料理/.test(
      combined
    )
  ) {
    return 'food';
  }
  if (/机位|拍照|打卡|观景台|日落|涂鸦墙|写真|天台/.test(combined)) {
    return 'photo';
  }
  return 'spot';
}

export function formatDistance(meters: number): string {
  if (!meters || meters <= 0) return '0 m';
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

export function formatDuration(minutes: number): string {
  if (!minutes || minutes <= 0) return '0 分钟';
  if (minutes < 60) return `${Math.round(minutes)} 分钟`;
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return m > 0 ? `${h}h ${m}m` : `${h} 小时`;
}

export const DAY_PALETTE = [
  '#1A6DFF', // Day 1: Electric Cobalt
  '#FF5B36', // Day 2: Sunset Coral
  '#12B5A6', // Day 3: Bay Teal
  '#9B5CF6', // Day 4: Vivid Violet
  '#F59E0B', // Day 5: Sunlit Amber
  '#EC4899', // Day 6: Blossom Rose
  '#0EA5E9', // Day 7: Ocean Sky
];

export const CHINA_HOT_CITIES: Array<{
  name: string;
  lng: number;
  lat: number;
  tag: string;
}> = [
  { name: '泉州', lng: 118.5894, lat: 24.9089, tag: '世遗半城烟火' },
  { name: '成都', lng: 104.0665, lat: 30.5728, tag: '美食熊猫慢生活' },
  { name: '哈尔滨', lng: 126.6424, lat: 45.756, tag: '元旦冰雪季顶流' },
  { name: '厦门', lng: 118.0894, lat: 24.4798, tag: '暖冬海岛漫步' },
  { name: '重庆', lng: 106.5516, lat: 29.563, tag: '8D山城夜景火锅' },
  { name: '昆明', lng: 102.8329, lat: 24.8801, tag: '春城红嘴鸥暖阳' },
  { name: '大理', lng: 100.2257, lat: 25.5916, tag: '苍山洱海自驾' },
  { name: '三亚', lng: 109.5119, lat: 18.2528, tag: '25℃避寒看海' },
  { name: '景德镇', lng: 117.1784, lat: 29.2689, tag: '陶溪川文艺逛展' },
  { name: '南京', lng: 118.7969, lat: 32.0603, tag: '梧桐古都博物馆' },
  { name: '杭州', lng: 120.1551, lat: 30.2741, tag: '西湖灵隐祈福' },
  { name: '苏州', lng: 120.5853, lat: 31.2989, tag: '园林平江路评弹' },
  { name: '西安', lng: 108.9402, lat: 34.3416, tag: '盛唐碳水之都' },
  { name: '广州', lng: 113.2644, lat: 23.1291, tag: '早茶骑楼暖冬' },
  { name: '潮州', lng: 116.6226, lat: 23.6569, tag: '牛肉火锅古城' },
  { name: '汕头', lng: 116.682, lat: 23.3541, tag: '南澳岛美食之旅' },
  { name: '北京', lng: 116.4074, lat: 39.9042, tag: '胡同故宫跨年' },
  { name: '上海', lng: 121.4737, lat: 31.2304, tag: '外滩武康路Citywalk' },
  { name: '长沙', lng: 112.9388, lat: 28.2282, tag: '橘子洲头湘菜夜生活' },
  { name: '北海', lng: 109.1192, lat: 21.4813, tag: '涠洲岛暖冬看海' },
  { name: '西双版纳', lng: 100.7978, lat: 22.0088, tag: '星光夜市热带风情' },
  { name: '延吉', lng: 129.5089, lat: 42.9048, tag: '长白山雪景美食' },
  { name: '长白山', lng: 128.1147, lat: 42.4292, tag: '天池雾凇滑雪' },
  { name: '丽江', lng: 100.233, lat: 26.8721, tag: '古城玉龙雪山' },
  { name: '漳州', lng: 117.6471, lat: 24.513, tag: '东山岛土楼古城' },
  { name: '福州', lng: 119.2965, lat: 26.0745, tag: '三坊七巷烟台山' },
  { name: '青岛', lng: 120.3826, lat: 36.0671, tag: '栈桥海鸥老城区' },
];

/** Return normalized 1..5 cities array for any TripPlan */
export function getTripCities(trip: { city: string; cities?: string[] }): string[] {
  if (Array.isArray(trip.cities) && trip.cities.length > 0) {
    return trip.cities.slice(0, 5);
  }
  return trip.city ? [trip.city] : ['北京'];
}

export function formatTripCitiesLabel(cities: string[]): string {
  return cities.filter(Boolean).join(' · ');
}

/** Builds a unified AMap marker/navigation link that prefers native app launch on mobile. */
export function buildAmapNavUrl(
  place: Pick<PlaceItem, 'lng' | 'lat' | 'name'>
): string {
  return `https://uri.amap.com/marker?position=${place.lng},${
    place.lat
  }&name=${encodeURIComponent(place.name)}&coordinate=gaode&callnative=1`;
}
