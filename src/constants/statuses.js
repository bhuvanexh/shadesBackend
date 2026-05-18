export const ANALYSIS_STATUS = {
  READY: 'ready',
  PENDING: 'pending',
  ANALYZING: 'analyzing',
  FAILED: 'failed',
};
export const ANALYSIS_STATUS_VALUES = Object.values(ANALYSIS_STATUS);

export const CONNECTION_STATUS = {
  PENDING: 'pending',
  ACCEPTED: 'accepted',
  DECLINED: 'declined',
};
export const CONNECTION_STATUS_VALUES = Object.values(CONNECTION_STATUS);

export const REPORT_STATUS = {
  PENDING: 'pending',
  REVIEWED: 'reviewed',
  ACTIONED: 'actioned',
};
export const REPORT_STATUS_VALUES = Object.values(REPORT_STATUS);

export const REPORT_TARGET_TYPE = {
  USER: 'user',
  MESSAGE: 'message',
};
export const REPORT_TARGET_TYPE_VALUES = Object.values(REPORT_TARGET_TYPE);

export const LOCATION_GRANULARITY = {
  COUNTRY: 'country',
  STATE: 'state',
  CITY: 'city',
  LOCALITY: 'locality',
  EXACT: 'exact',
};
export const LOCATION_GRANULARITY_VALUES = Object.values(LOCATION_GRANULARITY);

export const EXTERNAL_SOURCE_TYPE = {
  SPOTIFY_PLAYLIST: 'spotify-playlist',
  LETTERBOXD: 'letterboxd',
  GOODREADS: 'goodreads',
};
export const EXTERNAL_SOURCE_TYPE_VALUES = Object.values(EXTERNAL_SOURCE_TYPE);
