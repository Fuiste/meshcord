import { app } from 'electron';

/** Electron takes the runtime name from the packaged productName. */
export function isCascadiaBuild(): boolean {
  return app.name === 'Mesh Client Cascadia';
}

export function isMeshcordBuild(): boolean {
  return app.name.toLowerCase() === 'meshcord';
}

export function usesIndependentRelease(): boolean {
  return isMeshcordBuild() || isCascadiaBuild();
}
