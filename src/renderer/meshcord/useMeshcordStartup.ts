import { useEffect, useLayoutEffect } from 'react';
import { useTranslation } from 'react-i18next';

import { useToast } from '../components/Toast';
import { useConnectionHistoryRecorder } from '../hooks/useConnectionHistoryRecorder';
import { useConversationMuteMqttIdentity } from '../hooks/useConversationMutes';
import { useWeatherForecastIngest } from '../hooks/useWeatherForecastIngest';
import { startCoiMemorySampler } from '../lib/coiMemorySampler';
import { applyFontScale, loadFontScale } from '../lib/fontScale';
import {
  applyThemeColors,
  consumeThemeColorResetNotice,
  loadThemeColors,
} from '../lib/themeColors';
import { applyThemeSurface, loadThemeSurfaceId } from '../lib/themePresets';
import { disposeAiSummaries, initializeAi } from '../stores/aiSummaryStore';
import { useMapLayerStore } from '../stores/mapLayerStore';
import { usePathHistoryStore } from '../stores/pathHistoryStore';

const mqttProtocols = ['meshcore'] as const;

export function applyWorkspaceAppearance() {
  applyThemeSurface(loadThemeSurfaceId());
  applyThemeColors(loadThemeColors());
  applyFontScale(loadFontScale());
}

/** These services follow the window lifetime, independent of the currently visible route. */
export function useMeshcordStartup() {
  const { t } = useTranslation();
  const { addToast } = useToast();
  useConnectionHistoryRecorder();
  useWeatherForecastIngest();
  useConversationMuteMqttIdentity(mqttProtocols);
  useLayoutEffect(() => {
    applyWorkspaceAppearance();
  }, []);
  useEffect(() => {
    const notice = consumeThemeColorResetNotice();
    if (notice)
      addToast(
        t(notice === 'accent' ? 'appPanel.themeAccentKept' : 'appPanel.themeFillKept'),
        'warning',
      );
  }, [t, addToast]);
  useEffect(() => {
    initializeAi();
    return disposeAiSummaries;
  }, []);
  useEffect(() => startCoiMemorySampler(), []);
  useEffect(() => {
    void useMapLayerStore.getState().hydrateFromDatabase();
  }, []);
  useEffect(() => {
    const load = () => {
      void usePathHistoryStore.getState().loadAllFromDb();
    };
    if (typeof window.requestIdleCallback === 'function') {
      const handle = window.requestIdleCallback(load, { timeout: 15000 });
      return () => {
        window.cancelIdleCallback(handle);
      };
    }
    const timer = setTimeout(load, 2000);
    return () => {
      clearTimeout(timer);
    };
  }, []);
}
