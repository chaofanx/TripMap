import type { PlaceCategory, TransportMode } from '../types/trip';

export const CATEGORY_META: Record<
  PlaceCategory,
  {
    label: string;
    shortLabel: string;
    emoji: string;
    color: string;
    bgLight: string;
    textDark: string;
    border: string;
    defaultMinutes: number;
    costLabel: string;
  }
> = {
  spot: {
    label: '景点游玩',
    shortLabel: '景点',
    emoji: '🏞️',
    color: '#1A6DFF',
    bgLight: 'bg-accent-soft',
    textDark: 'text-accent-soft-foreground',
    border: 'border-accent/20',
    defaultMinutes: 90,
    costLabel: '门票/体验费 (¥/人)',
  },
  hotel: {
    label: '酒店住宿',
    shortLabel: '住宿',
    emoji: '🏨',
    color: '#8B5CF6',
    bgLight: 'bg-[#8b5cf6]/10',
    textDark: 'text-[#6d28d9] dark:text-[#c4b5fd]',
    border: 'border-[#8b5cf6]/20',
    defaultMinutes: 0,
    costLabel: '每晚房价 (¥/晚)',
  },
  transport_hub: {
    label: '机场/车站',
    shortLabel: '交通站',
    emoji: '✈️',
    color: '#0EA5E9',
    bgLight: 'bg-[#0ea5e9]/10',
    textDark: 'text-[#0369a1] dark:text-[#7dd3fc]',
    border: 'border-[#0ea5e9]/20',
    defaultMinutes: 30,
    costLabel: '附加费 (¥)',
  },
  food: {
    label: '美食餐厅',
    shortLabel: '美食',
    emoji: '🍜',
    color: '#FF7A1A',
    bgLight: 'bg-[#ff7a1a]/10',
    textDark: 'text-[#c2410c] dark:text-[#fdba74]',
    border: 'border-[#ff7a1a]/20',
    defaultMinutes: 60,
    costLabel: '人均消费 (¥/人)',
  },
  photo: {
    label: '拍照机位',
    shortLabel: '机位',
    emoji: '📸',
    color: '#EC4899',
    bgLight: 'bg-[#ec4899]/10',
    textDark: 'text-[#be185d] dark:text-[#f9a8d4]',
    border: 'border-[#ec4899]/20',
    defaultMinutes: 35,
    costLabel: '低消/门票 (¥/人)',
  },
};

export const TRANSPORT_META: Record<
  TransportMode,
  {
    label: string;
    short: string;
    emoji: string;
    color: string;
  }
> = {
  taxi: { label: '打车/自驾', short: '打车', emoji: '🚕', color: '#2563EB' },
  transit: { label: '公交/地铁', short: '地铁公交', emoji: '🚇', color: '#059669' },
  walk: { label: '步行漫游', short: '步行', emoji: '🚶', color: '#D97706' },
  train: { label: '高铁/动车', short: '高铁', emoji: '🚄', color: '#7C3AED' },
  flight: { label: '飞机航班', short: '飞机', emoji: '✈️', color: '#0284C7' },
};

export interface WorkloadAssessment {
  level: 'relaxed' | 'comfortable' | 'busy' | 'extreme';
  badge: string;
  emoji: string;
  barColor: string;
  bgClass: string;
  textClass: string;
  advice: string;
  percent: number;
}

export function assessDayWorkload(
  visitMinutes: number,
  transitMinutes: number,
  stopsCount: number
): WorkloadAssessment {
  const totalHours = (visitMinutes + transitMinutes) / 60;
  const transitRatio =
    visitMinutes + transitMinutes > 0
      ? transitMinutes / (visitMinutes + transitMinutes)
      : 0;

  if (stopsCount === 0 || totalHours === 0) {
    return {
      level: 'relaxed',
      badge: '待排行程',
      emoji: '✨',
      barColor: '#94A3B8',
      bgClass: 'bg-surface-tertiary',
      textClass: 'text-muted',
      advice: '从右侧候选池拖入或点击「加入今日」开始规划路线',
      percent: 5,
    };
  }

  if (totalHours > 10.5 || (totalHours > 8 && transitRatio > 0.42)) {
    return {
      level: 'extreme',
      badge: '特种兵预警',
      emoji: '🔴',
      barColor: '#EF4444',
      bgClass: 'bg-danger-soft border-danger/25',
      textClass: 'text-danger-soft-foreground',
      advice:
        transitRatio > 0.42
          ? '花在路上的通勤占比过高！建议检查是否有折返绕路或跨区太远'
          : '当日游玩+赶路超 10.5 小时，极易疲惫踩雷，建议把部分备选点挪到次日',
      percent: Math.min(100, Math.round((totalHours / 12) * 100)),
    };
  }

  if (totalHours > 8.5) {
    return {
      level: 'busy',
      badge: '充实紧凑',
      emoji: '🟠',
      barColor: '#F97316',
      bgClass: 'bg-warning-soft border-warning/25',
      textClass: 'text-warning-soft-foreground',
      advice: '行程较满，记得穿舒适好走的鞋子，预留排队等位与休息时间',
      percent: Math.min(92, Math.round((totalHours / 12) * 100)),
    };
  }

  if (totalHours >= 5.0) {
    return {
      level: 'comfortable',
      badge: '节奏舒适',
      emoji: '🔵',
      barColor: '#10B981',
      bgClass: 'bg-success-soft border-success/25',
      textClass: 'text-success-soft-foreground',
      advice: '游玩与交通张弛有度，非常适合边逛边拍找小店喝咖啡',
      percent: Math.round((totalHours / 12) * 100),
    };
  }

  return {
    level: 'relaxed',
    badge: '轻松漫游',
    emoji: '🟢',
    barColor: '#0EA5E9',
    bgClass: 'bg-accent-soft border-accent/25',
    textClass: 'text-accent-soft-foreground',
    advice: '留白充足，适合睡到自然醒、抵达/返程日或随心Citywalk',
    percent: Math.max(15, Math.round((totalHours / 12) * 100)),
  };
}
