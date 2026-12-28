'use client';

import type React from 'react';
import { useEffect, useId, useRef, useState } from 'react';
import {
  type CityCoverInfo,
  getCachedCityCover,
  requestCityCover,
} from '@/services/cityCoverService';

interface CoverTheme {
  sky: [string, string, string];
  sun: string;
  mountains: [string, string, string];
  sx: number;
  sy: number;
  sea?: boolean;
}

const COVER_THEMES: CoverTheme[] = [
  // 0: Warm Dusk (Chengdu / Chongqing / Xi'an / Inland)
  {
    sky: ['#f6e7da', '#e7c3a8', '#b98a7a'],
    sun: '#fff6ec',
    mountains: ['#a98579', '#7d625d', '#4f4245'],
    sx: 290,
    sy: 70,
  },
  // 1: Mist Coast (Xiamen / Quanzhou / Qingdao / Sanya)
  {
    sky: ['#eef4f8', '#c5dbe8', '#8fb4cc'],
    sun: '#ffffff',
    mountains: ['#7f9fb6', '#5d7f98', '#3f5f78'],
    sx: 110,
    sy: 64,
    sea: true,
  },
  // 2: Misty Sage Lake (Dali / Kunming / Hangzhou / Guilin)
  {
    sky: ['#eef3f0', '#cfe0da', '#9dbdb4'],
    sun: '#ffffff',
    mountains: ['#86a8a0', '#62877f', '#44655f'],
    sx: 310,
    sy: 58,
    sea: true,
  },
  // 3: Sand Dawn Peaks (Lijiang / Tibet / Xinjiang / Sichuan West)
  {
    sky: ['#f6efe3', '#e8d3b1', '#c9a57f'],
    sun: '#fffaf0',
    mountains: ['#a88a6d', '#7d6652', '#4e4237'],
    sx: 132,
    sy: 66,
  },
  // 4: Twilight Slate (Shanghai / Beijing / Shenzhen / Harbin)
  {
    sky: ['#eceef6', '#c9cde3', '#9399bd'],
    sun: '#ffffff',
    mountains: ['#7c82a6', '#5a5f84', '#3d4060'],
    sx: 280,
    sy: 60,
    sea: true,
  },
  // 5: Blossom Mauve Dusk (Wuhan / Nanjing / Suzhou / Japan)
  {
    sky: ['#f6ecef', '#e6cad3', '#c19aab'],
    sun: '#fffafb',
    mountains: ['#a7848f', '#7d606b', '#52404a'],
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

function formatCreditLabel(cover: CityCoverInfo): string {
  const name = (cover.creditName || '').trim();
  if (!name) return '';
  if (cover.source === 'unsplash') return name === 'Unsplash' ? 'Unsplash' : `Unsplash · ${name}`;
  if (cover.source === 'wikimedia') {
    return name === 'Wikimedia Commons' ? 'Wikimedia' : `Wikimedia · ${name}`;
  }
  return name;
}

interface CityCoverProps {
  seed: string;
  city?: string;
  scrim?: boolean;
  staticOnly?: boolean;
  showCredit?: boolean;
  className?: string;
}

export const CityCover: React.FC<CityCoverProps> = ({
  seed,
  city,
  scrim = false,
  staticOnly = false,
  showCredit = false,
  className = 'w-full h-full block',
}) => {
  const uid = useId().replace(/:/g, '');
  const theme = pickCoverTheme(seed);
  const imgRef = useRef<HTMLImageElement | null>(null);

  const [cover, setCover] = useState<CityCoverInfo | null>(() => {
    if (staticOnly || !city) return null;
    return getCachedCityCover(city) ?? null;
  });
  const [imgLoaded, setImgLoaded] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    if (staticOnly || !city) {
      setCover(null);
      return;
    }
    const cached = getCachedCityCover(city);
    if (cached !== undefined) {
      setCover(cached);
      return;
    }
    let cancelled = false;
    setCover(null);
    void requestCityCover(city).then((info) => {
      if (!cancelled) setCover(info);
    });
    return () => {
      cancelled = true;
    };
  }, [city, staticOnly]);

  const activeUrl = !staticOnly && cover?.imageUrl ? cover.imageUrl : '';

  useEffect(() => {
    setImgFailed(false);
    setImgLoaded(false);
    if (!activeUrl) return;
    const el = imgRef.current;
    if (el?.complete && el.naturalWidth > 0) {
      setImgLoaded(true);
    }
  }, [activeUrl]);

  const showPhoto = Boolean(activeUrl) && !imgFailed;
  const photoVisible = showPhoto && imgLoaded;
  const creditLabel = photoVisible && showCredit && cover ? formatCreditLabel(cover) : '';

  return (
    <span className={`relative block overflow-hidden ${className}`}>
      <svg
        viewBox="0 0 400 240"
        preserveAspectRatio="xMidYMid slice"
        aria-hidden="true"
        className="w-full h-full block"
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
              <stop offset="100%" stopColor="#000000" stopOpacity="0.5" />
            </linearGradient>
          )}
        </defs>
        <rect width="400" height="240" fill={`url(#${uid}-sky)`} />
        <circle cx={theme.sx} cy={theme.sy} r="20" fill={theme.sun} opacity="0.7" />
        <path
          d="M0 150 L60 112 L110 136 L170 86 L230 130 L290 96 L350 128 L400 104 V240 H0Z"
          fill={theme.mountains[0]}
          opacity="0.55"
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
              strokeOpacity="0.22"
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

      {showPhoto && (
        <img
          ref={imgRef}
          src={activeUrl}
          alt=""
          aria-hidden="true"
          loading="lazy"
          decoding="async"
          onLoad={() => setImgLoaded(true)}
          onError={() => setImgFailed(true)}
          className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-300 ${
            photoVisible ? 'opacity-100' : 'opacity-0'
          }`}
        />
      )}

      {scrim && photoVisible && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/10 via-black/15 to-black/55"
        />
      )}

      {creditLabel && (
        <span className="pointer-events-none absolute right-3 top-3 px-2 py-0.5 rounded-full text-[10px] font-medium text-white/80 bg-black/30 backdrop-blur-xs max-w-[45%] truncate">
          {creditLabel}
        </span>
      )}
    </span>
  );
};
