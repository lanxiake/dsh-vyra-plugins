/** Identity constants shared by bundle, host half, CLI and tests. */
export const PLUGIN_ID = 'dsh-vyra-free-theme'
export const PLUGIN_VERSION = '0.4.12'
export const API_PREFIX = '/api/vyra-theme'
export const ROUTES = {
  state: `${API_PREFIX}/state`,
  apply: `${API_PREFIX}/apply`,
  tick: `${API_PREFIX}/tick`,
  install: `${API_PREFIX}/install`,
  uninstall: `${API_PREFIX}/uninstall`,
  market: `${API_PREFIX}/market`,
  asset: `${API_PREFIX}/asset`,
  upload: `${API_PREFIX}/upload`,
  wpInstall: `${API_PREFIX}/wp-install`,
  wpRemove: `${API_PREFIX}/wp-remove`,
  wpTags: `${API_PREFIX}/wp-tags`,
} as const