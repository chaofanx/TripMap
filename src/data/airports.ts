export interface AirportInfo {
  iata: string;
  name: string;
  city: string;
  lng: number; // GCJ-02
  lat: number; // GCJ-02
}

/** Major Chinese Airlines IATA 2-letter code -> Chinese name */
export const CHINA_AIRLINES: Record<string, string> = {
  MU: '中国东方航空',
  FM: '上海航空',
  HO: '吉祥航空',
  '9C': '春秋航空',
  CA: '中国国际航空',
  CZ: '中国南方航空',
  HU: '海南航空',
  MF: '厦门航空',
  '3U': '四川航空',
  ZH: '深圳航空',
  SC: '山东航空',
  GS: '天津航空',
  KN: '中国联合航空',
  GJ: '长龙航空',
  EU: '成都航空',
  PN: '西部航空',
  TV: '西藏航空',
  JD: '首都航空',
  '8L': '祥鹏航空',
  KY: '昆明航空',
  NS: '河北航空',
  BK: '奥凯航空',
  G5: '华夏航空',
  DZ: '东海航空',
  QW: '青岛航空',
  DR: '瑞丽航空',
  UQ: '乌鲁木齐航空',
  FU: '福州航空',
  GX: '北部湾航空',
  '9H': '长安航空',
  Y8: '金鹏航空',
  OQ: '重庆航空',
  RY: '江西航空',
  AQ: '九元航空',
  GT: '桂林航空',
  JR: '幸福航空',
  LT: '龙江航空',
  CN: '大新华航空',
  CZ2: '南方航空',
  CX: '国泰航空',
  HX: '香港航空',
  NX: '澳门航空',
};

/** 65+ Major Chinese Civil Airports in GCJ-02 coordinates */
export const CHINA_AIRPORTS: AirportInfo[] = [
  { iata: 'SHA', name: '上海虹桥国际机场', city: '上海', lng: 121.3363, lat: 31.1979 },
  { iata: 'PVG', name: '上海浦东国际机场', city: '上海', lng: 121.8052, lat: 31.1434 },
  { iata: 'PEK', name: '北京首都国际机场', city: '北京', lng: 116.5975, lat: 40.0799 },
  { iata: 'PKX', name: '北京大兴国际机场', city: '北京', lng: 116.4106, lat: 39.5098 },
  { iata: 'CAN', name: '广州白云国际机场', city: '广州', lng: 113.2988, lat: 23.3924 },
  { iata: 'SZX', name: '深圳宝安国际机场', city: '深圳', lng: 113.8108, lat: 22.6393 },
  { iata: 'HGH', name: '杭州萧山国际机场', city: '杭州', lng: 120.4345, lat: 30.2295 },
  { iata: 'NKG', name: '南京禄口国际机场', city: '南京', lng: 118.862, lat: 31.742 },
  { iata: 'CTU', name: '成都双流国际机场', city: '成都', lng: 103.9471, lat: 30.5785 },
  { iata: 'TFU', name: '成都天府国际机场', city: '成都', lng: 104.4413, lat: 30.3125 },
  { iata: 'CKG', name: '重庆江北国际机场', city: '重庆', lng: 106.6417, lat: 29.7192 },
  { iata: 'XIY', name: '西安咸阳国际机场', city: '西安', lng: 108.7516, lat: 34.4471 },
  { iata: 'WUH', name: '武汉天河国际机场', city: '武汉', lng: 114.2081, lat: 30.7838 },
  { iata: 'CSX', name: '长沙黄花国际机场', city: '长沙', lng: 113.2196, lat: 28.1892 },
  { iata: 'JJN', name: '泉州晋江国际机场', city: '泉州', lng: 118.5902, lat: 24.7968 },
  { iata: 'XMN', name: '厦门高崎国际机场', city: '厦门', lng: 118.1277, lat: 24.544 },
  { iata: 'FOC', name: '福州长乐国际机场', city: '福州', lng: 119.6633, lat: 25.9351 },
  { iata: 'SWA', name: '揭阳潮汕国际机场', city: '潮州', lng: 116.5033, lat: 23.552 },
  { iata: 'HRB', name: '哈尔滨太平国际机场', city: '哈尔滨', lng: 126.2503, lat: 45.6234 },
  { iata: 'YNJ', name: '延吉朝阳川国际机场', city: '延吉', lng: 129.4513, lat: 42.8828 },
  { iata: 'NBS', name: '长白山机场', city: '长白山', lng: 127.6119, lat: 42.0669 },
  { iata: 'CGQ', name: '长春龙嘉国际机场', city: '长春', lng: 125.6849, lat: 43.9962 },
  { iata: 'SHE', name: '沈阳桃仙国际机场', city: '沈阳', lng: 123.4834, lat: 41.6398 },
  { iata: 'DLC', name: '大连周水子国际机场', city: '大连', lng: 121.5386, lat: 38.9657 },
  { iata: 'KMG', name: '昆明长水国际机场', city: '昆明', lng: 102.9292, lat: 25.1019 },
  { iata: 'DLU', name: '大理凤仪机场', city: '大理', lng: 100.3194, lat: 25.65 },
  { iata: 'LJG', name: '丽江三义国际机场', city: '丽江', lng: 100.246, lat: 26.6792 },
  { iata: 'JHG', name: '西双版纳嘎洒国际机场', city: '西双版纳', lng: 100.7596, lat: 21.9739 },
  { iata: 'SYX', name: '三亚凤凰国际机场', city: '三亚', lng: 109.4123, lat: 18.3029 },
  { iata: 'HAK', name: '海口美兰国际机场', city: '海口', lng: 110.459, lat: 19.9349 },
  { iata: 'TAO', name: '青岛胶东国际机场', city: '青岛', lng: 120.0881, lat: 36.3661 },
  { iata: 'WEH', name: '威海大水泊国际机场', city: '威海', lng: 122.2289, lat: 37.1871 },
  { iata: 'TNA', name: '济南遥墙国际机场', city: '济南', lng: 117.216, lat: 36.8572 },
  { iata: 'CGO', name: '郑州新郑国际机场', city: '郑州', lng: 113.8409, lat: 34.5197 },
  { iata: 'TSN', name: '天津滨海国际机场', city: '天津', lng: 117.3462, lat: 39.1244 },
  { iata: 'WUX', name: '无锡硕放国际机场', city: '苏州', lng: 120.4294, lat: 31.4944 },
  { iata: 'NGB', name: '宁波栎社国际机场', city: '宁波', lng: 121.4619, lat: 29.8267 },
  { iata: 'WNZ', name: '温州龙湾国际机场', city: '温州', lng: 120.8519, lat: 27.9122 },
  { iata: 'HFE', name: '合肥新桥国际机场', city: '合肥', lng: 116.9758, lat: 31.9867 },
  { iata: 'KHN', name: '南昌昌北国际机场', city: '南昌', lng: 115.9, lat: 28.865 },
  { iata: 'JDZ', name: '景德镇罗家机场', city: '景德镇', lng: 117.1764, lat: 29.3386 },
  { iata: 'KWL', name: '桂林两江国际机场', city: '桂林', lng: 110.0392, lat: 25.2181 },
  { iata: 'NNG', name: '南宁吴圩国际机场', city: '南宁', lng: 108.1724, lat: 22.6083 },
  { iata: 'BHY', name: '北海福成机场', city: '北海', lng: 109.2939, lat: 21.5394 },
  { iata: 'KWE', name: '贵阳龙洞堡国际机场', city: '贵阳', lng: 106.8007, lat: 26.5385 },
  { iata: 'ZUH', name: '珠海金湾机场', city: '珠海', lng: 113.3761, lat: 22.0064 },
  { iata: 'URC', name: '乌鲁木齐地窝堡国际机场', city: '乌鲁木齐', lng: 87.4742, lat: 43.9071 },
  { iata: 'AAT', name: '阿勒泰雪都机场', city: '阿勒泰', lng: 88.0861, lat: 47.7504 },
  { iata: 'LXA', name: '拉萨贡嘎国际机场', city: '拉萨', lng: 90.9119, lat: 29.2978 },
  { iata: 'LHW', name: '兰州中川国际机场', city: '兰州', lng: 103.6206, lat: 36.5152 },
  { iata: 'XNN', name: '西宁曹家堡国际机场', city: '西宁', lng: 102.043, lat: 36.5275 },
  { iata: 'TYN', name: '太原武宿国际机场', city: '太原', lng: 112.6284, lat: 37.7469 },
  { iata: 'SJW', name: '石家庄正定国际机场', city: '石家庄', lng: 114.6973, lat: 38.2807 },
  { iata: 'HET', name: '呼和浩特白塔国际机场', city: '呼和浩特', lng: 111.8241, lat: 40.8514 },
  { iata: 'INC', name: '银川河东国际机场', city: '银川', lng: 106.3926, lat: 38.3217 },
  { iata: 'DYG', name: '张家界荷花国际机场', city: '张家界', lng: 110.4432, lat: 29.1028 },
  { iata: 'TXN', name: '黄山屯溪国际机场', city: '黄山', lng: 118.2561, lat: 29.7333 },
  { iata: 'LYA', name: '洛阳北郊机场', city: '洛阳', lng: 112.3881, lat: 34.7411 },
  { iata: 'WUS', name: '武夷山机场', city: '武夷山', lng: 118.0001, lat: 27.7019 },
  { iata: 'TCZ', name: '腾冲驼峰机场', city: '腾冲', lng: 98.4836, lat: 24.9381 },
  { iata: 'DIG', name: '迪庆香格里拉机场', city: '香格里拉', lng: 99.6772, lat: 27.7936 },
  { iata: 'HKG', name: '香港国际机场', city: '香港', lng: 113.9185, lat: 22.308 },
  { iata: 'MFM', name: '澳门国际机场', city: '澳门', lng: 113.5916, lat: 22.1496 },
];

/** Map nearby cities without their own airport to their gateway airport */
const CITY_GATEWAY_AIRPORT: Record<string, string> = {
  汕头: 'SWA',
  潮州: 'SWA',
  揭阳: 'SWA',
  漳州: 'XMN',
  苏州: 'SHA',
  开封: 'CGO',
};

export const POPULAR_DEPARTURE_CITIES = [
  '上海',
  '北京',
  '广州',
  '深圳',
  '杭州',
  '南京',
  '成都',
  '重庆',
  '武汉',
  '西安',
  '长沙',
  '苏州',
];

export function getAirlineNameByFlightNo(flightNo: string): string {
  const clean = flightNo.trim().toUpperCase();
  const code = clean.slice(0, 2);
  return CHINA_AIRLINES[code] || '';
}

export function findAirportByIata(iata: string): AirportInfo | undefined {
  const code = iata.trim().toUpperCase();
  return CHINA_AIRPORTS.find((a) => a.iata === code);
}

export function findAirportsByCity(cityName: string): AirportInfo[] {
  const c = cityName.trim().replace(/市$/, '');
  if (!c) return [];
  const direct = CHINA_AIRPORTS.filter(
    (a) => a.city === c || c.includes(a.city) || a.name.includes(c)
  );
  if (direct.length > 0) return direct;
  const gatewayIata = CITY_GATEWAY_AIRPORT[c];
  if (gatewayIata) {
    const gw = findAirportByIata(gatewayIata);
    if (gw) return [gw];
  }
  return [];
}

export function findAirportByNameKeyword(text: string): AirportInfo | undefined {
  const t = text.trim();
  if (!t) return undefined;
  // Exact IATA match first
  const iataMatch = t.match(/\b([A-Z]{3})\b/);
  if (iataMatch) {
    const byIata = findAirportByIata(iataMatch[1]);
    if (byIata) return byIata;
  }
  // Specific airport keyword matches (e.g. "虹桥", "浦东", "首都", "大兴", "双流", "天府", "晋江", "高崎", "太平", "潮汕")
  const shortTokens = [
    ['虹桥', 'SHA'],
    ['浦东', 'PVG'],
    ['首都', 'PEK'],
    ['大兴', 'PKX'],
    ['白云', 'CAN'],
    ['宝安', 'SZX'],
    ['萧山', 'HGH'],
    ['禄口', 'NKG'],
    ['双流', 'CTU'],
    ['天府', 'TFU'],
    ['江北', 'CKG'],
    ['咸阳', 'XIY'],
    ['天河', 'WUH'],
    ['黄花', 'CSX'],
    ['晋江', 'JJN'],
    ['高崎', 'XMN'],
    ['长乐', 'FOC'],
    ['潮汕', 'SWA'],
    ['揭阳', 'SWA'],
    ['太平', 'HRB'],
    ['朝阳川', 'YNJ'],
    ['长白山', 'NBS'],
    ['龙嘉', 'CGQ'],
    ['桃仙', 'SHE'],
    ['周水子', 'DLC'],
    ['长水', 'KMG'],
    ['凤仪', 'DLU'],
    ['三义', 'LJG'],
    ['嘎洒', 'JHG'],
    ['凤凰', 'SYX'],
    ['美兰', 'HAK'],
    ['胶东', 'TAO'],
    ['遥墙', 'TNA'],
    ['新郑', 'CGO'],
    ['滨海', 'TSN'],
    ['硕放', 'WUX'],
    ['栎社', 'NGB'],
    ['两江', 'KWL'],
    ['吴圩', 'NNG'],
    ['福成', 'BHY'],
    ['龙洞堡', 'KWE'],
    ['金湾', 'ZUH'],
    ['地窝堡', 'URC'],
    ['贡嘎', 'LXA'],
    ['中川', 'LHW'],
  ];
  for (const [kw, iata] of shortTokens) {
    if (t.includes(kw)) {
      return findAirportByIata(iata);
    }
  }
  // City name match
  return CHINA_AIRPORTS.find((a) => t.includes(a.city));
}
