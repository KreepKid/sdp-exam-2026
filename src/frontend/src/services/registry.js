import { lazy } from 'react';

// Frontend plugin contract: id, title, and a lazy view. Infrastructure stays in CoreShell.
export const servicePlugins = [
  { id: 'rta', title: 'Radio Telescope Array', Component: lazy(() => import('./rta/RtaView.jsx')) },
  { id: 'mhe', title: 'Mars Habitation Experiment', Component: lazy(() => import('./mhe/MheView.jsx')) },
  { id: 'owt', title: 'On-demand Water Treatment', Component: lazy(() => import('./owt/OwtView.jsx')) },
];
