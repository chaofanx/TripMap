import type React from 'react';
import { useId } from 'react';

interface CoverTheme {
  sky: [string, string, string];
  sun: string;
  mountains: [string, string, string];
  sx: number;
  sy: number;
  sea?: boolean;
}

const COVER_THEMES: CoverTheme[] = [
  // 0: Warm Sunset (Chengdu / Chongqing / Xi'an / Inland)
  {
    sky: ['#ffd7a8', '#ff8d5e', '#9b3d62'],
    sun: '#fff2d8',
    mountains: ['#b8546c', '#7a2e55', '#43204a'],
    sx: 290,
    sy: 70,
  },
  // 1: Azure Coast (Xiamen / Quanzhou / Qingdao / Sanya)
  {
    sky: ['#dff3ff', '#7cc8f2', '#2f8fd8'],
    sun: '#fffbe8',
    mountains: ['#2b86c9', '#16649f', '#0d4675'],
    sx: 110,
    sy: 64,
    sea: true,
  },
  // 2: Misty Turquoise Lake (Dali / Kunming / Hangzhou / Guilin)
  {
    sky: ['#e6f7f0', '#9ad8cb', '#3f9e9a'],
    sun: '#ffffff',
    mountains: ['#5c9a92', '#33767a', '#1c5059'],
    sx: 310,
    sy: 58,
    sea: true,
  },
  // 3: Golden Dawn Peaks (Lijiang / Tibet / Xinjiang / Sichuan West)
  {
    sky: ['#fff0c2', '#f7b267', '#d96b43'],
    sun: '#fff9e6',
    mountains: ['#c46244', '#8c3d3b', '#4b2333'],
    sx: 132,
    sy: 66,
  },
  // 4: Twilight Indigo (Shanghai / Beijing / Shenzhen / Harbin)
  {
    sky: ['#e0e7ff', '#818cf8', '#4338ca'],
    sun: '#f8fafc',
    mountains: ['#5b5bd6', '#3b379e', '#231f6b'],
    sx: 280,
    sy: 60,
    sea: true,
  },
  // 5: Blossom Rose Dusk (Wuhan / Nanjing / Suzhou / Japan)
  {
    sky: ['#ffe4ec', '#f9a8d4', '#be5b94'],
    sun: '#fff5f8',
    mountains: ['#c4689c', '#8e3e72', '#522248'],
    sx: 120,
    sy: 62,
  },
];

function pickCoverTheme(seed: string): CoverTheme {
  const s = (seed || '').trim();
  if (/厦门|泉州|青岛|三亚|海口|舟山|威海|大连|烟台|珠海|香港|澳门|冲绳|普吉|巴厘/.test(s)) {
    return COVER_THEMES[1];
  }
  if (/大理|洱海|昆明|杭州|桂林|阳朔|苏州|乌镇|千岛湖|西湖|洱/.test(s)) {
    return COVER_THEMES[2];
  }
  if (/成都|重庆|西安|长沙|贵阳|洛阳|开封|喀什/.test(s)) {
    return COVER_THEMES[0];
  }
  if (/丽江|香格里拉|拉萨|西藏|新疆|阿勒泰|伊犁|稻城|川西|九寨/.test(s)) {
    return COVER_THEMES[3];
  }
  if (/哈尔滨|沈阳|长春|北京|上海|深圳|广州|东京|首尔/.test(s)) {
    return COVER_THEMES[4];
  }
  if (/武汉|南京|无锡|京都|大阪|樱/.test(s)) {
    return COVER_THEMES[5];
  }
  let hash = 0;
  for (let i = 0; i < s.length; i++) {
    hash = (hash * 31 + s.charCodeAt(i)) >>> 0;
  }
  return COVER_THEMES[hash % COVER_THEMES.length];
}

interface CityCoverProps {
  seed: string;
  scrim?: boolean;
  className?: string;
}

export const CityCover: React.FC<CityCoverProps> = ({
  seed,
  scrim = false,
  className = 'w-full h-full block',
}) => {
  const uid = useId().replace(/:/g, '');
  const theme = pickCoverTheme(seed);

  return (
    <svg
      viewBox="0 0 400 240"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      className={className}
    >
      <defs>
        <linearGradient id={`${uid}-sky`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={theme.sky[0]} />
          <stop offset="60%" stopColor={theme.sky[1]} />
          <stop offset="100%" stopColor={theme.sky[2]} />
        </linearGradient>
        {scrim && (
          <linearGradient id={`${uid}-scrim`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="35%" stopColor="#000000" stopOpacity="0" />
            <stop offset="100%" stopColor="#000000" stopOpacity="0.58" />
          </linearGradient>
        )}
      </defs>
      <rect width="400" height="240" fill={`url(#${uid}-sky)`} />
      <circle cx={theme.sx} cy={theme.sy} r="24" fill={theme.sun} opacity="0.92" />
      <path
        d="M0 150 L60 112 L110 136 L170 86 L230 130 L290 96 L350 128 L400 104 V240 H0Z"
        fill={theme.mountains[0]}
        opacity="0.75"
      />
      <path
        d="M0 176 L50 150 L120 172 L190 128 L250 166 L320 138 L400 160 V240 H0Z"
        fill={theme.mountains[1]}
      />
      {theme.sea ? (
        <>
          <rect y="192" width="400" height="48" fill={theme.mountains[2]} />
          <path
            d="M20 206h40M110 216h60M230 206h50M320 224h45"
            stroke="#ffffff"
            strokeOpacity="0.35"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </>
      ) : (
        <path
          d="M0 200 L70 182 L140 198 L210 170 L280 196 L340 180 L400 192 V240 H0Z"
          fill={theme.mountains[2]}
        />
      )}
      {scrim && <rect width="400" height="240" fill={`url(#${uid}-scrim)`} />}
    </svg>
  );
};
