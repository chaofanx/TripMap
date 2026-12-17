import type React from 'react';
import { Gamepad2, Package, ShoppingBag, Ticket } from 'lucide-react';
import type { ExpenseCategory, PlaceCategory, TransportMode } from '@/types/trip';

interface IconProps extends React.SVGProps<SVGSVGElement> {
  className?: string;
}

const baseProps: React.SVGProps<SVGSVGElement> = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.75,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
};

/** 景点 — 山峰与朝阳线性图标 */
export const SpotIcon: React.FC<IconProps> = ({ className = 'w-3.5 h-3.5', ...rest }) => (
  <svg {...baseProps} className={className} {...rest}>
    <path d="M3 19h18L14.8 8.6a1 1 0 0 0-1.66 0L9.8 14l-2.3-3.2a1 1 0 0 0-1.64 0L3 19Z" />
    <circle cx="17.5" cy="6.5" r="2" />
  </svg>
);

/** 住宿 — 极简建筑床榻线性图标 */
export const HotelIcon: React.FC<IconProps> = ({ className = 'w-3.5 h-3.5', ...rest }) => (
  <svg {...baseProps} className={className} {...rest}>
    <path d="M3 18v-8a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v8" />
    <path d="M3 14h18" />
    <path d="M7 11.5h3.5a1.5 1.5 0 0 1 1.5 1.5v1H7v-2.5Z" />
    <path d="M12 11.5h5a1.5 1.5 0 0 1 1.5 1.5v1H12v-2.5Z" />
  </svg>
);

/** 美食 — 极简餐碗与筷箸线性图标 */
export const FoodIcon: React.FC<IconProps> = ({ className = 'w-3.5 h-3.5', ...rest }) => (
  <svg {...baseProps} className={className} {...rest}>
    <path d="M4 12h16a8 8 0 0 1-16 0Z" />
    <path d="M8.5 20h7" />
    <path d="M9 9.5 18 4" />
    <path d="M13 9.5 20 6.5" />
  </svg>
);

/** 拍照机位 — 极简取景框与镜头线性图标 */
export const PhotoIcon: React.FC<IconProps> = ({ className = 'w-3.5 h-3.5', ...rest }) => (
  <svg {...baseProps} className={className} {...rest}>
    <path d="M4 8.5A2.5 2.5 0 0 1 6.5 6h2l1.4-2h4.2l1.4 2h2A2.5 2.5 0 0 1 20 8.5v8.5a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17V8.5Z" />
    <circle cx="12" cy="12.75" r="3.25" />
  </svg>
);

/** 交通枢纽 — 极简航站/枢纽罗盘线性图标 */
export const HubIcon: React.FC<IconProps> = ({ className = 'w-3.5 h-3.5', ...rest }) => (
  <svg {...baseProps} className={className} {...rest}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="m15.8 8.2-2.2 5.4-5.4 2.2 2.2-5.4 5.4-2.2Z" />
  </svg>
);

/** 打车 / 自驾 — 极简轿车线性图标 */
export const TaxiIcon: React.FC<IconProps> = ({ className = 'w-3.5 h-3.5', ...rest }) => (
  <svg {...baseProps} className={className} {...rest}>
    <path d="M5 11.5 6.8 7a2 2 0 0 1 1.85-1.25h6.7A2 2 0 0 1 17.2 7l1.8 4.5" />
    <rect x="3.5" y="11.5" width="17" height="5.5" rx="2" />
    <path d="M6.5 17v2" />
    <path d="M17.5 17v2" />
    <circle cx="7.5" cy="14.2" r="0.8" fill="currentColor" stroke="none" />
    <circle cx="16.5" cy="14.2" r="0.8" fill="currentColor" stroke="none" />
  </svg>
);

/** 地铁 / 公交 — 极简轨道车头线性图标 */
export const TransitIcon: React.FC<IconProps> = ({ className = 'w-3.5 h-3.5', ...rest }) => (
  <svg {...baseProps} className={className} {...rest}>
    <rect x="5" y="4" width="14" height="13.5" rx="3" />
    <path d="M5 11h14" />
    <path d="M9 17.5 7 20.5" />
    <path d="M15 17.5 17 20.5" />
    <circle cx="8.5" cy="14.2" r="0.85" fill="currentColor" stroke="none" />
    <circle cx="15.5" cy="14.2" r="0.85" fill="currentColor" stroke="none" />
  </svg>
);

/** 步行漫游 — 极简足迹/行者线性图标 */
export const WalkIcon: React.FC<IconProps> = ({ className = 'w-3.5 h-3.5', ...rest }) => (
  <svg {...baseProps} className={className} {...rest}>
    <circle cx="13" cy="4.8" r="1.8" />
    <path d="m10.2 10.5 2.4-1.8 2.2 2.4 2.4 1" />
    <path d="m12.2 8.9-1.1 5.1 3.2 2.8.8 3.7" />
    <path d="m10.8 14.5-2.6 5.5" />
  </svg>
);

/** 高铁 / 动车 — 极简流线车头线性图标 */
export const BulletTrainIcon: React.FC<IconProps> = ({ className = 'w-3.5 h-3.5', ...rest }) => (
  <svg {...baseProps} className={className} {...rest}>
    <path d="M4 16.5h13.5a3.5 3.5 0 0 0 3.2-4.9L18.4 7a3.5 3.5 0 0 0-3.2-2H4" />
    <path d="M4 11h14.5" />
    <path d="M3 19.5h18" />
  </svg>
);

/** 飞机航班 — 极简客机线性图标 */
export const FlightIcon: React.FC<IconProps> = ({ className = 'w-3.5 h-3.5', ...rest }) => (
  <svg {...baseProps} className={className} {...rest}>
    <path d="M17.8 19.2 16 11l3.5-3.5a1.6 1.6 0 1 0-2.3-2.3L13.7 8.7 5.5 6.9 4 8.4l6.5 3.4-2.8 2.8-2.4-.5-1.2 1.2 3.1 1.8 1.8 3.1 1.2-1.2-.5-2.4 2.8-2.8 3.4 6.5 1.9-1.1Z" />
  </svg>
);

/** 统一地点分类线性 SVG 组件 */
export const CategoryIcon: React.FC<{ category: PlaceCategory; className?: string }> = ({
  category,
  className = 'w-3.5 h-3.5',
}) => {
  switch (category) {
    case 'spot':
      return <SpotIcon className={className} />;
    case 'hotel':
      return <HotelIcon className={className} />;
    case 'food':
      return <FoodIcon className={className} />;
    case 'photo':
      return <PhotoIcon className={className} />;
    case 'transport_hub':
      return <HubIcon className={className} />;
    default:
      return <SpotIcon className={className} />;
  }
};

/** 统一交通方式线性 SVG 组件 */
export const TransportIcon: React.FC<{ mode: TransportMode; className?: string }> = ({
  mode,
  className = 'w-3.5 h-3.5',
}) => {
  switch (mode) {
    case 'taxi':
      return <TaxiIcon className={className} />;
    case 'transit':
      return <TransitIcon className={className} />;
    case 'walk':
      return <WalkIcon className={className} />;
    case 'train':
      return <BulletTrainIcon className={className} />;
    case 'flight':
      return <FlightIcon className={className} />;
    default:
      return <TaxiIcon className={className} />;
  }
};

/** 统一账单分类线性图标组件（支持「其他」分类自定义 emoji） */
export const ExpenseCategoryIcon: React.FC<{
  category: ExpenseCategory;
  customIcon?: string;
  className?: string;
}> = ({ category, customIcon, className = 'w-4 h-4' }) => {
  if (category === 'other' && customIcon) {
    return (
      <span
        className="leading-none select-none text-[15px]"
        aria-hidden="true"
      >
        {customIcon}
      </span>
    );
  }
  switch (category) {
    case 'food':
      return <FoodIcon className={className} />;
    case 'transport':
      return <TaxiIcon className={className} />;
    case 'hotel':
      return <HotelIcon className={className} />;
    case 'ticket':
      return <Ticket className={className} />;
    case 'entertainment':
      return <Gamepad2 className={className} />;
    case 'shopping':
      return <ShoppingBag className={className} />;
    default:
      return <Package className={className} />;
  }
};

/** Leaflet 地图标点专用内联 SVG 字符串（替代彩色 emoji） */
export function getCategorySvgString(category: PlaceCategory, size = 13): string {
  const attrs = `width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display:block;flex-shrink:0"`;
  switch (category) {
    case 'spot':
      return `<svg ${attrs}><path d="M3 19h18L14.8 8.6a1 1 0 0 0-1.66 0L9.8 14l-2.3-3.2a1 1 0 0 0-1.64 0L3 19Z"/><circle cx="17.5" cy="6.5" r="2"/></svg>`;
    case 'hotel':
      return `<svg ${attrs}><path d="M3 18v-8a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v8"/><path d="M3 14h18"/><path d="M7 11.5h3.5a1.5 1.5 0 0 1 1.5 1.5v1H7v-2.5Z"/><path d="M12 11.5h5a1.5 1.5 0 0 1 1.5 1.5v1H12v-2.5Z"/></svg>`;
    case 'food':
      return `<svg ${attrs}><path d="M4 12h16a8 8 0 0 1-16 0Z"/><path d="M8.5 20h7"/><path d="M9 9.5 18 4"/><path d="M13 9.5 20 6.5"/></svg>`;
    case 'photo':
      return `<svg ${attrs}><path d="M4 8.5A2.5 2.5 0 0 1 6.5 6h2l1.4-2h4.2l1.4 2h2A2.5 2.5 0 0 1 20 8.5v8.5a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17V8.5Z"/><circle cx="12" cy="12.75" r="3.25"/></svg>`;
    case 'transport_hub':
      return `<svg ${attrs}><circle cx="12" cy="12" r="8.5"/><path d="m15.8 8.2-2.2 5.4-5.4 2.2 2.2-5.4 5.4-2.2Z"/></svg>`;
  }
}

/** Leaflet 地图路线段胶囊专用内联 SVG 字符串 */
export function getTransportSvgString(mode: TransportMode, size = 12): string {
  const attrs = `width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display:block;flex-shrink:0"`;
  switch (mode) {
    case 'taxi':
      return `<svg ${attrs}><path d="M5 11.5 6.8 7a2 2 0 0 1 1.85-1.25h6.7A2 2 0 0 1 17.2 7l1.8 4.5"/><rect x="3.5" y="11.5" width="17" height="5.5" rx="2"/></svg>`;
    case 'transit':
      return `<svg ${attrs}><rect x="5" y="4" width="14" height="13.5" rx="3"/><path d="M5 11h14"/><path d="M9 17.5 7 20.5"/><path d="M15 17.5 17 20.5"/></svg>`;
    case 'walk':
      return `<svg ${attrs}><circle cx="13" cy="4.8" r="1.8"/><path d="m10.2 10.5 2.4-1.8 2.2 2.4 2.4 1"/><path d="m12.2 8.9-1.1 5.1 3.2 2.8.8 3.7"/><path d="m10.8 14.5-2.6 5.5"/></svg>`;
    case 'train':
      return `<svg ${attrs}><path d="M4 16.5h13.5a3.5 3.5 0 0 0 3.2-4.9L18.4 7a3.5 3.5 0 0 0-3.2-2H4"/><path d="M4 11h14.5"/><path d="M3 19.5h18"/></svg>`;
    case 'flight':
      return `<svg ${attrs}><path d="M17.8 19.2 16 11l3.5-3.5a1.6 1.6 0 1 0-2.3-2.3L13.7 8.7 5.5 6.9 4 8.4l6.5 3.4-2.8 2.8-2.4-.5-1.2 1.2 3.1 1.8 1.8 3.1 1.2-1.2-.5-2.4 2.8-2.8 3.4 6.5 1.9-1.1Z"/></svg>`;
  }
}
