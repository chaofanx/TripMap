'use client';

import { useEffect, useState } from 'react';
import { beijingTime } from '../utils/nextStop';

export function useBeijingDate() {
  const [date, setDate] = useState(() => beijingTime(Date.now()).today);
  useEffect(() => {
    function refresh() {
      setDate(beijingTime(Date.now()).today);
    }
    const timer = setInterval(refresh, 15000);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
  return date;
}
