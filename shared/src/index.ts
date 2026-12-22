export * from './model.js';
export * from './parsed.js';
export * from './api.js';
export * from './insight.js';
export * from './facts-text.js';
export * from './before-run.js';
export * from './blueprint.js';

/** raise whenever the stored result changes for the same source; older results are read again when opened */
export const ANALYSIS_VERSION = '2.0.0';
export const APP_VERSION = '0.1.0';
