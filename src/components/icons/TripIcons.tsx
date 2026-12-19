import type React from 'react';
import {
  BedDouble, Bus, Camera, Car, Footprints, Gamepad2, Mountain, Package,
  Plane, ShoppingBag, Signpost, Ticket, TrainFront, Utensils,
} from 'lucide-react';
import type { ExpenseCategory, PlaceCategory, TransportMode } from '@/types/trip';

export { BedDouble as HotelIcon, Car as TaxiIcon, TrainFront as BulletTrainIcon, Plane as FlightIcon };

const categoryIcons = {
  spot: Mountain, hotel: BedDouble, food: Utensils, photo: Camera, transport_hub: Signpost,
};

const transportIcons = {
  taxi: Car, transit: Bus, walk: Footprints, train: TrainFront, flight: Plane,
};

export function CategoryIcon({ category, className = 'w-3.5 h-3.5' }: {
  category: PlaceCategory;
  className?: string;
}) {
  const Icon = categoryIcons[category] ?? Mountain;
  return <Icon className={className} />;
}

export function TransportIcon({ mode, className = 'w-3.5 h-3.5' }: {
  mode: TransportMode;
  className?: string;
}) {
  const Icon = transportIcons[mode] ?? Car;
  return <Icon className={className} />;
}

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
      return <Utensils className={className} />;
    case 'transport':
      return <Car className={className} />;
    case 'hotel':
      return <BedDouble className={className} />;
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
