import './station.css';
import './stationShell.css';

import { createRoot } from 'react-dom/client';

import { StationWorkspace } from './StationWorkspace';

createRoot(document.getElementById('root')!).render(<StationWorkspace api={window.station} />);
