/// <reference types="vite/client" />

import type { SmoothnessSnapshot } from './game/performance/SmoothnessTelemetry';
import type { ReconciliationTelemetry } from './net/LocalPredictor';

declare global {
  interface Window {
    __HOOKBLAST_SMOOTHNESS__?: () => SmoothnessSnapshot;
    __HOOKBLAST_RECONCILIATION__?: () => ReconciliationTelemetry | null;
  }
}

interface ImportMetaEnv {
  /** Optional absolute origin for the match server, e.g. https://games.example.com */
  readonly VITE_MATCH_ORIGIN?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
