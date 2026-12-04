import './station.css';
import './stationShell.css';
import './windowChrome.css';

import { createRoot } from 'react-dom/client';

import { StationWorkspace } from './StationWorkspace';

const overlay = (
  navigator as Navigator & { windowControlsOverlay?: EventTarget & { readonly visible: boolean } }
).windowControlsOverlay;
if (overlay) {
  const syncCaption = () =>
    document.documentElement.toggleAttribute('data-native-caption', overlay.visible);
  syncCaption();
  overlay.addEventListener('geometrychange', syncCaption);
}

createRoot(document.getElementById('root')!).render(<StationWorkspace api={window.station} />);
