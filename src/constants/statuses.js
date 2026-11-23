export const ANALYSIS_STATUS = {
  READY: 'ready',
  PENDING: 'pending',
  ANALYZING: 'analyzing',
  FAILED: 'failed',
};
export const ANALYSIS_STATUS_VALUES = Object.values(ANALYSIS_STATUS);

export const REPORT_STATUS = {
  PENDING: 'pending',
  REVIEWED: 'reviewed',
  ACTIONED: 'actioned',
};
export const REPORT_STATUS_VALUES = Object.values(REPORT_STATUS);

export const REPORT_TARGET_TYPE = {
  USER: 'user',
  MESSAGE: 'message',
  BASE_MESSAGE: 'base_message', // Base chat (Phase 7)
};
export const REPORT_TARGET_TYPE_VALUES = Object.values(REPORT_TARGET_TYPE);

// LOCATION_GRANULARITY was removed in the March 2026 location overhaul.
// The map picker stores coordinates the user explicitly chose — precision is
// in their control, no enum needed. See docs/PRODUCT.md §4.2.

export const EXTERNAL_SOURCE_TYPE = {
  SPOTIFY_PLAYLIST: 'spotify-playlist',
  LETTERBOXD: 'letterboxd',
  GOODREADS: 'goodreads',
};
export const EXTERNAL_SOURCE_TYPE_VALUES = Object.values(EXTERNAL_SOURCE_TYPE);
