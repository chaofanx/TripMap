'use client';

import type React from 'react';
import { useEffect, useState } from 'react';
import { searchPois, searchPoisAcrossCities } from '@/services/mapService';
import type { AmapConfig, SearchPoiResult, TripPlan } from '@/types/trip';
import { CHINA_HOT_CITIES, getTripCities } from '@/utils/geo';

interface UsePoiSearchOptions {
  activeTrip: TripPlan | null;
  tripCities: string[];
  config: AmapConfig;
  updateActiveTrip: (updater: (prev: TripPlan) => TripPlan) => void;
}

export function usePoiSearch({
  activeTrip,
  tripCities,
  config,
  updateActiveTrip,
}: UsePoiSearchOptions) {
  const [searchQuery, setSearchQuery] = useState('');
  const [searchScopeCity, setSearchScopeCity] = useState<string>('all');
  const [flyTarget, setFlyTarget] = useState<{
    lng: number;
    lat: number;
    zoom?: number;
    seq: number;
  } | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<SearchPoiResult[]>([]);
  const [searchNotice, setSearchNotice] = useState<string | undefined>();
  const [showSearchDropdown, setShowSearchDropdown] = useState(false);
  const [cityLimitOnly, setCityLimitOnly] = useState(false);

  // Reset searchScopeCity if active trip changes and old scoped city isn't in new trip
  useEffect(() => {
    if (searchScopeCity !== 'all' && !tripCities.includes(searchScopeCity)) {
      setSearchScopeCity('all');
    }
  }, [tripCities, searchScopeCity]);

  const handleRunSearch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!activeTrip || !searchQuery.trim()) return;
    setSearching(true);
    setShowSearchDropdown(true);
    try {
      const res =
        searchScopeCity !== 'all'
          ? await searchPois(searchQuery, searchScopeCity, config, cityLimitOnly)
          : await searchPoisAcrossCities(
              searchQuery,
              tripCities,
              config,
              cityLimitOnly
            );
      setSearchResults(res.items);
      setSearchNotice(res.notice);
    } finally {
      setSearching(false);
    }
  };

  const handleFlyToCity = async (cityName: string) => {
    setSearchScopeCity(cityName);
    const preset = CHINA_HOT_CITIES.find(
      (c) => c.name === cityName || cityName.includes(c.name)
    );
    if (preset) {
      setFlyTarget({
        lng: preset.lng,
        lat: preset.lat,
        zoom: 12,
        seq: Date.now(),
      });
      return;
    }
    const res = await searchPois(cityName, cityName, config, false);
    if (res.items[0]) {
      setFlyTarget({
        lng: res.items[0].lng,
        lat: res.items[0].lat,
        zoom: 12,
        seq: Date.now(),
      });
    }
  };

  const handleAddTripCity = async (rawName: string) => {
    const clean = rawName.trim().replace(/市$/, '') || rawName.trim();
    if (!clean || !activeTrip) return;
    const cur = getTripCities(activeTrip);
    if (cur.includes(clean) || cur.length >= 5) return;
    const nextCities = [...cur, clean].slice(0, 5);
    updateActiveTrip((prev) => ({
      ...prev,
      city: nextCities[0],
      cities: nextCities,
    }));
    await handleFlyToCity(clean);
  };

  const handleRemoveTripCity = (cityName: string) => {
    if (!activeTrip) return;
    const cur = getTripCities(activeTrip);
    if (cur.length <= 1) return;
    const nextCities = cur.filter((c) => c !== cityName);
    updateActiveTrip((prev) => ({
      ...prev,
      city: nextCities[0],
      cities: nextCities,
    }));
    if (searchScopeCity === cityName) {
      setSearchScopeCity('all');
    }
  };

  const clearSearchUi = () => {
    setShowSearchDropdown(false);
    setSearchQuery('');
  };

  return {
    searchQuery,
    setSearchQuery,
    searchScopeCity,
    setSearchScopeCity,
    flyTarget,
    searching,
    searchResults,
    searchNotice,
    showSearchDropdown,
    setShowSearchDropdown,
    cityLimitOnly,
    setCityLimitOnly,
    handleRunSearch,
    handleFlyToCity,
    handleAddTripCity,
    handleRemoveTripCity,
    clearSearchUi,
  };
}
