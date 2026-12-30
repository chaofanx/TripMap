export interface TrainStationInfo {
  /** Station name with trailing 站, e.g. "上海虹桥站" */
  name: string;
  city: string;
  lng: number; // GCJ-02
  lat: number; // GCJ-02
  isPrimary?: boolean;
}

/** Train prefix -> readable Chinese train category */
export const TRAIN_TYPE_LABELS: Record<string, string> = {
  G: '高铁',
  C: '城际动车',
  D: '动车',
  Z: '直达特快',
  T: '特快',
  K: '快速',
  S: '市郊列车',
  Y: '旅游专列',
};

/** Average effective commercial speed (km/h) + station buffer (minutes) for fallback estimates */
export const TRAIN_SPEED_PROFILES: Record<
  string,
  { speedKmh: number; bufferMin: number }
> = {
  G: { speedKmh: 235, bufferMin: 15 },
  C: { speedKmh: 195, bufferMin: 10 },
  D: { speedKmh: 170, bufferMin: 15 },
  Z: { speedKmh: 115, bufferMin: 20 },
  T: { speedKmh: 95, bufferMin: 20 },
  K: { speedKmh: 78, bufferMin: 25 },
  S: { speedKmh: 85, bufferMin: 10 },
  Y: { speedKmh: 85, bufferMin: 20 },
};

/** Preset Chinese high-speed rail and railway stations in GCJ-02 coordinates. */
export const CHINA_TRAIN_STATIONS: TrainStationInfo[] = [
  // 上海
  { name: '上海虹桥站', city: '上海', lng: 121.3204, lat: 31.1941, isPrimary: true },
  { name: '上海站', city: '上海', lng: 121.4557, lat: 31.2496 },
  { name: '上海南站', city: '上海', lng: 121.4301, lat: 31.1536 },
  { name: '上海松江站', city: '上海', lng: 121.2295, lat: 30.9854 },
  // 北京
  { name: '北京南站', city: '北京', lng: 116.379, lat: 39.8651, isPrimary: true },
  { name: '北京西站', city: '北京', lng: 116.322, lat: 39.8949 },
  { name: '北京站', city: '北京', lng: 116.4272, lat: 39.9028 },
  { name: '北京朝阳站', city: '北京', lng: 116.5067, lat: 39.9445 },
  { name: '北京丰台站', city: '北京', lng: 116.3046, lat: 39.8495 },
  { name: '北京北站', city: '北京', lng: 116.3534, lat: 39.9447 },
  { name: '清河站', city: '北京', lng: 116.3186, lat: 40.0369 },
  // 广州
  { name: '广州南站', city: '广州', lng: 113.269, lat: 22.989, isPrimary: true },
  { name: '广州东站', city: '广州', lng: 113.3249, lat: 23.1506 },
  { name: '广州白云站', city: '广州', lng: 113.2414, lat: 23.1892 },
  { name: '广州站', city: '广州', lng: 113.2573, lat: 23.149 },
  // 深圳
  { name: '深圳北站', city: '深圳', lng: 114.0294, lat: 22.6097, isPrimary: true },
  { name: '福田站', city: '深圳', lng: 114.0559, lat: 22.5396 },
  { name: '深圳站', city: '深圳', lng: 114.1173, lat: 22.5322 },
  { name: '深圳东站', city: '深圳', lng: 114.1197, lat: 22.6018 },
  // 杭州
  { name: '杭州东站', city: '杭州', lng: 120.2126, lat: 30.291, isPrimary: true },
  { name: '杭州西站', city: '杭州', lng: 119.9825, lat: 30.3048 },
  { name: '杭州站', city: '杭州', lng: 120.183, lat: 30.2431 },
  { name: '杭州南站', city: '杭州', lng: 120.2943, lat: 30.1725 },
  // 南京
  { name: '南京南站', city: '南京', lng: 118.7979, lat: 31.9687, isPrimary: true },
  { name: '南京站', city: '南京', lng: 118.7976, lat: 32.0869 },
  // 苏州
  { name: '苏州站', city: '苏州', lng: 120.6105, lat: 31.33, isPrimary: true },
  { name: '苏州北站', city: '苏州', lng: 120.6443, lat: 31.4216 },
  { name: '苏州园区站', city: '苏州', lng: 120.7289, lat: 31.3452 },
  // 成都
  { name: '成都东站', city: '成都', lng: 104.1415, lat: 30.6288, isPrimary: true },
  { name: '成都南站', city: '成都', lng: 104.0694, lat: 30.6054 },
  { name: '成都西站', city: '成都', lng: 103.9647, lat: 30.6889 },
  // 重庆
  { name: '重庆北站', city: '重庆', lng: 106.5494, lat: 29.6095, isPrimary: true },
  { name: '重庆西站', city: '重庆', lng: 106.4375, lat: 29.4998 },
  { name: '沙坪坝站', city: '重庆', lng: 106.4628, lat: 29.5588 },
  // 西安
  { name: '西安北站', city: '西安', lng: 108.939, lat: 34.3767, isPrimary: true },
  { name: '西安站', city: '西安', lng: 108.9628, lat: 34.2775 },
  // 武汉
  { name: '武汉站', city: '武汉', lng: 114.4246, lat: 30.6073, isPrimary: true },
  { name: '汉口站', city: '武汉', lng: 114.2549, lat: 30.6194 },
  { name: '武昌站', city: '武汉', lng: 114.3182, lat: 30.5295 },
  // 长沙
  { name: '长沙南站', city: '长沙', lng: 113.0652, lat: 28.1466, isPrimary: true },
  { name: '长沙站', city: '长沙', lng: 113.0124, lat: 28.194 },
  // 福建（泉州 / 厦门 / 福州 / 漳州 / 武夷山 / 莆田 / 平潭）
  { name: '泉州站', city: '泉州', lng: 118.5677, lat: 24.9718, isPrimary: true },
  { name: '泉州南站', city: '泉州', lng: 118.587, lat: 24.7253 },
  { name: '泉州东站', city: '泉州', lng: 118.7059, lat: 24.9225 },
  { name: '晋江站', city: '泉州', lng: 118.5326, lat: 24.7145 },
  { name: '厦门北站', city: '厦门', lng: 118.0744, lat: 24.6368, isPrimary: true },
  { name: '厦门站', city: '厦门', lng: 118.1169, lat: 24.4685 },
  { name: '福州站', city: '福州', lng: 119.3212, lat: 26.1149, isPrimary: true },
  { name: '福州南站', city: '福州', lng: 119.3917, lat: 25.9873 },
  { name: '漳州站', city: '漳州', lng: 117.6512, lat: 24.4586, isPrimary: true },
  { name: '武夷山北站', city: '武夷山', lng: 118.0402, lat: 27.8351, isPrimary: true },
  { name: '南平市站', city: '武夷山', lng: 118.0592, lat: 27.5142 },
  { name: '莆田站', city: '莆田', lng: 119.0604, lat: 25.3774, isPrimary: true },
  { name: '平潭站', city: '平潭', lng: 119.7495, lat: 25.4991, isPrimary: true },
  // 潮汕（潮州 / 汕头 / 揭阳）
  { name: '潮汕站', city: '潮州', lng: 116.5882, lat: 23.5625, isPrimary: true },
  { name: '汕头站', city: '汕头', lng: 116.7465, lat: 23.3855, isPrimary: true },
  { name: '汕头南站', city: '汕头', lng: 116.6912, lat: 23.2266 },
  { name: '揭阳站', city: '揭阳', lng: 116.3826, lat: 23.6001, isPrimary: true },
  // 东北（哈尔滨 / 延吉 / 长白山 / 长春 / 沈阳 / 大连）
  { name: '哈尔滨西站', city: '哈尔滨', lng: 126.5741, lat: 45.7064, isPrimary: true },
  { name: '哈尔滨站', city: '哈尔滨', lng: 126.6311, lat: 45.7618 },
  { name: '延吉西站', city: '延吉', lng: 129.4357, lat: 42.9056, isPrimary: true },
  { name: '长白山站', city: '长白山', lng: 128.1112, lat: 42.4414, isPrimary: true },
  { name: '长春站', city: '长春', lng: 125.3268, lat: 43.9102, isPrimary: true },
  { name: '长春西站', city: '长春', lng: 125.2179, lat: 43.8809 },
  { name: '沈阳北站', city: '沈阳', lng: 123.4342, lat: 41.8168, isPrimary: true },
  { name: '沈阳站', city: '沈阳', lng: 123.3982, lat: 41.7924 },
  { name: '大连北站', city: '大连', lng: 121.6085, lat: 39.0155, isPrimary: true },
  { name: '大连站', city: '大连', lng: 121.6319, lat: 38.9228 },
  // 云南（昆明 / 大理 / 丽江 / 西双版纳 / 香格里拉）
  { name: '昆明南站', city: '昆明', lng: 102.8599, lat: 24.8768, isPrimary: true },
  { name: '昆明站', city: '昆明', lng: 102.722, lat: 25.0138 },
  { name: '大理站', city: '大理', lng: 100.2423, lat: 25.5887, isPrimary: true },
  { name: '丽江站', city: '丽江', lng: 100.2339, lat: 26.8096, isPrimary: true },
  { name: '西双版纳站', city: '西双版纳', lng: 100.781, lat: 21.9693, isPrimary: true },
  { name: '香格里拉站', city: '香格里拉', lng: 99.6716, lat: 27.8226, isPrimary: true },
  // 海南
  { name: '三亚站', city: '三亚', lng: 109.4932, lat: 18.2932, isPrimary: true },
  { name: '海口东站', city: '海口', lng: 110.3436, lat: 19.984, isPrimary: true },
  { name: '海口站', city: '海口', lng: 110.1612, lat: 20.0253 },
  // 山东（青岛 / 威海 / 济南 / 烟台 / 泰安 / 曲阜）
  { name: '青岛北站', city: '青岛', lng: 120.3746, lat: 36.1695, isPrimary: true },
  { name: '青岛站', city: '青岛', lng: 120.3125, lat: 36.0644 },
  { name: '威海站', city: '威海', lng: 122.1544, lat: 37.4242, isPrimary: true },
  { name: '威海北站', city: '威海', lng: 122.0545, lat: 37.5082 },
  { name: '济南西站', city: '济南', lng: 116.8913, lat: 36.6692, isPrimary: true },
  { name: '济南站', city: '济南', lng: 116.9901, lat: 36.6717 },
  { name: '济南东站', city: '济南', lng: 117.1636, lat: 36.7429 },
  // 华东/华中其他热门城市
  { name: '郑州东站', city: '郑州', lng: 113.7785, lat: 34.7591, isPrimary: true },
  { name: '郑州站', city: '郑州', lng: 113.6584, lat: 34.7463 },
  { name: '洛阳龙门站', city: '洛阳', lng: 112.4562, lat: 34.5975, isPrimary: true },
  { name: '开封北站', city: '开封', lng: 114.2709, lat: 34.8482, isPrimary: true },
  { name: '天津站', city: '天津', lng: 117.2096, lat: 39.1354, isPrimary: true },
  { name: '天津西站', city: '天津', lng: 117.162, lat: 39.1583 },
  { name: '天津南站', city: '天津', lng: 117.0589, lat: 39.0576 },
  { name: '无锡站', city: '无锡', lng: 120.3033, lat: 31.5882, isPrimary: true },
  { name: '无锡东站', city: '无锡', lng: 120.4616, lat: 31.5966 },
  { name: '常州北站', city: '常州', lng: 119.9565, lat: 31.8602, isPrimary: true },
  { name: '常州站', city: '常州', lng: 119.9721, lat: 31.7875 },
  { name: '扬州东站', city: '扬州', lng: 119.5059, lat: 32.4119, isPrimary: true },
  { name: '宁波站', city: '宁波', lng: 121.5369, lat: 29.8617, isPrimary: true },
  { name: '温州南站', city: '温州', lng: 120.5858, lat: 27.9672, isPrimary: true },
  { name: '温州北站', city: '温州', lng: 120.7186, lat: 28.0815 },
  { name: '绍兴北站', city: '绍兴', lng: 120.5442, lat: 30.1059, isPrimary: true },
  { name: '嘉兴南站', city: '嘉兴', lng: 120.8065, lat: 30.6927, isPrimary: true },
  { name: '合肥南站', city: '合肥', lng: 117.29, lat: 31.7977, isPrimary: true },
  { name: '合肥站', city: '合肥', lng: 117.317, lat: 31.8855 },
  { name: '黄山北站', city: '黄山', lng: 118.2952, lat: 29.8117, isPrimary: true },
  { name: '南昌西站', city: '南昌', lng: 115.7924, lat: 28.6177, isPrimary: true },
  { name: '南昌站', city: '南昌', lng: 115.9083, lat: 28.6626 },
  { name: '景德镇北站', city: '景德镇', lng: 117.2292, lat: 29.327, isPrimary: true },
  { name: '上饶站', city: '上饶', lng: 117.997, lat: 28.4744, isPrimary: true },
  { name: '婺源站', city: '婺源', lng: 117.8543, lat: 29.2772, isPrimary: true },
  // 广西 / 贵州 / 湖南热门
  { name: '桂林站', city: '桂林', lng: 110.2827, lat: 25.266, isPrimary: true },
  { name: '桂林北站', city: '桂林', lng: 110.3055, lat: 25.3279 },
  { name: '阳朔站', city: '桂林', lng: 110.6746, lat: 24.9708 },
  { name: '南宁东站', city: '南宁', lng: 108.4316, lat: 22.8423, isPrimary: true },
  { name: '南宁站', city: '南宁', lng: 108.3125, lat: 22.8266 },
  { name: '北海站', city: '北海', lng: 109.1391, lat: 21.4566, isPrimary: true },
  { name: '贵阳北站', city: '贵阳', lng: 106.6742, lat: 26.6197, isPrimary: true },
  { name: '贵阳东站', city: '贵阳', lng: 106.7689, lat: 26.6634 },
  { name: '张家界西站', city: '张家界', lng: 110.4596, lat: 29.1806, isPrimary: true },
  { name: '凤凰古城站', city: '凤凰', lng: 109.6199, lat: 27.9936, isPrimary: true },
  // 粤港澳 / 西北 / 华北 / 西藏
  { name: '珠海站', city: '珠海', lng: 113.5503, lat: 22.2153, isPrimary: true },
  { name: '香港西九龙站', city: '香港', lng: 114.165, lat: 22.3036, isPrimary: true },
  { name: '乌鲁木齐站', city: '乌鲁木齐', lng: 87.5293, lat: 43.8414, isPrimary: true },
  { name: '拉萨站', city: '拉萨', lng: 91.0725, lat: 29.6275, isPrimary: true },
  { name: '兰州西站', city: '兰州', lng: 103.7478, lat: 36.0686, isPrimary: true },
  { name: '兰州站', city: '兰州', lng: 103.851, lat: 36.0342 },
  { name: '西宁站', city: '西宁', lng: 101.8126, lat: 36.6203, isPrimary: true },
  { name: '太原南站', city: '太原', lng: 112.6078, lat: 37.7918, isPrimary: true },
  { name: '太原站', city: '太原', lng: 112.5877, lat: 37.8615 },
  { name: '大同南站', city: '大同', lng: 113.3596, lat: 40.0258, isPrimary: true },
  { name: '石家庄站', city: '石家庄', lng: 114.4847, lat: 38.0112, isPrimary: true },
  { name: '呼和浩特东站', city: '呼和浩特', lng: 111.7717, lat: 40.8442, isPrimary: true },
  { name: '银川站', city: '银川', lng: 106.1616, lat: 38.4864, isPrimary: true },
];

/** Strip trailing 站 for flexible comparison */
export function stripStationSuffix(name: string): string {
  return name.trim().replace(/(?:高铁|火车|动车)?站$/, '');
}

/** Ensure station name ends with 站 when displaying */
export function ensureStationSuffix(name: string): string {
  const clean = name.trim();
  if (!clean) return '';
  return clean.endsWith('站') ? clean : `${clean}站`;
}

/** Detect unambiguous Chinese railway train code (G/C/D/Z/T/K/S/Y + 1-4 digits) */
export function isUnambiguousTrainNo(raw: string): boolean {
  const clean = raw.trim().toUpperCase().replace(/\s+/g, '');
  return /^[GCDZTSKY]\d{1,4}$/.test(clean);
}

/** Extract train number from free text or code */
export function extractTrainNoFromText(raw: string): string {
  const text = raw.trim().toUpperCase();
  // Prefer letter-prefixed train codes (G1654, D3135, C2001, Z1, T109, K511, etc.)
  const prefixed = text.match(/(?:^|[^A-Z0-9])([GCDZTSKY]\d{1,4})(?:次|[^A-Z0-9]|$)/);
  if (prefixed) return prefixed[1];
  // Pure numeric train number only when explicitly followed by "次" or standalone 4 digits
  const numericWithCi = text.match(/(?:^|[^0-9])(\d{4})次/);
  if (numericWithCi) return numericWithCi[1];
  if (/^\d{4}$/.test(text)) return text;
  return '';
}

export function getTrainTypeLabel(trainNo: string): string {
  const clean = trainNo.trim().toUpperCase();
  const prefix = clean.charAt(0);
  if (TRAIN_TYPE_LABELS[prefix]) return TRAIN_TYPE_LABELS[prefix];
  if (/^\d{4}$/.test(clean)) return '普快列车';
  return '火车/高铁';
}

export function getTrainSpeedProfile(trainNo: string): {
  speedKmh: number;
  bufferMin: number;
} {
  const prefix = trainNo.trim().toUpperCase().charAt(0);
  return TRAIN_SPEED_PROFILES[prefix] || { speedKmh: 160, bufferMin: 15 };
}

export function findTrainStationsByCity(cityName: string): TrainStationInfo[] {
  const c = cityName.trim().replace(/市$/, '');
  if (!c) return [];
  const matches = CHINA_TRAIN_STATIONS.filter(
    (s) => s.city === c || c.includes(s.city) || stripStationSuffix(s.name).includes(c)
  );
  // Put primary station first
  return [...matches].sort((a, b) => Number(Boolean(b.isPrimary)) - Number(Boolean(a.isPrimary)));
}

export function findTrainStationByName(text: string): TrainStationInfo | undefined {
  const t = text.trim();
  if (!t) return undefined;
  const stripped = stripStationSuffix(t);
  // 1. Exact name match
  const exact = CHINA_TRAIN_STATIONS.find(
    (s) => s.name === t || stripStationSuffix(s.name) === stripped
  );
  if (exact) return exact;
  // 2. Longest-token substring match so "上海虹桥" beats "上海"
  const sorted = [...CHINA_TRAIN_STATIONS].sort(
    (a, b) => stripStationSuffix(b.name).length - stripStationSuffix(a.name).length
  );
  for (const s of sorted) {
    const core = stripStationSuffix(s.name);
    if (core.length >= 2 && t.includes(core)) {
      return s;
    }
  }
  return undefined;
}
