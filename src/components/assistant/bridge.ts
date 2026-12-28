'use client';

import { createContext, useContext } from 'react';
import type { AssistantSection, DayApplyPayload } from '@/services/assistantTools';
import type { SmartImportResult } from '@/services/llmService';
import type { AmapConfig, TripChecklistGroup, TripPlan } from '@/types/trip';

/** The App state and actions the assistant's tools and preview cards may touch */
export interface AssistantBridge {
  trip: TripPlan;
  config: AmapConfig;
  navigate: (section: AssistantSection, dayId?: string) => void;
  applyDayPlan: (payloads: DayApplyPayload[]) => Promise<void>;
  saveChecklists: (groups: TripChecklistGroup[]) => void;
  openImport: (result: SmartImportResult, images: string[]) => void;
}

export const AssistantBridgeContext = createContext<AssistantBridge | null>(null);

export function useAssistantBridge(): AssistantBridge {
  const bridge = useContext(AssistantBridgeContext);
  if (!bridge) throw new Error('AssistantBridgeContext is missing');
  return bridge;
}
