export { buildIndexForSession, isIndexEmpty, buildAllIndexes, ensureSessionIndexed } from './session-search-indexer.js';
export { extractSessionText, extractSessionTexts } from './session-search-text.js';
export { searchSessions } from './session-search.service.js';
export type { SessionSearchResult } from './session-search.service.js';
export { escapeFtsQuery } from './session-search-query.js';
export { default as searchRoutes } from './search.routes.js';
