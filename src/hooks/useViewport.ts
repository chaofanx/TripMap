import { useEffect, useState } from 'react';

const MOBILE_QUERY = '(max-width: 767px)';
const TABLET_QUERY = '(min-width: 768px) and (max-width: 1023px)';

function getMatches(query: string): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia(query).matches;
}

export function useViewport() {
  const [isMobile, setIsMobile] = useState<boolean>(() =>
    getMatches(MOBILE_QUERY)
  );
  const [isTablet, setIsTablet] = useState<boolean>(() =>
    getMatches(TABLET_QUERY)
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }

    const mobileMql = window.matchMedia(MOBILE_QUERY);
    const tabletMql = window.matchMedia(TABLET_QUERY);

    const sync = () => {
      setIsMobile(mobileMql.matches);
      setIsTablet(tabletMql.matches);
    };

    sync();

    if (typeof mobileMql.addEventListener === 'function') {
      mobileMql.addEventListener('change', sync);
      tabletMql.addEventListener('change', sync);
      return () => {
        mobileMql.removeEventListener('change', sync);
        tabletMql.removeEventListener('change', sync);
      };
    }

    // Legacy Safari fallback
    mobileMql.addListener(sync);
    tabletMql.addListener(sync);
    return () => {
      mobileMql.removeListener(sync);
      tabletMql.removeListener(sync);
    };
  }, []);

  return {
    isMobile,
    isTablet,
    isDesktop: !isMobile && !isTablet,
  };
}
