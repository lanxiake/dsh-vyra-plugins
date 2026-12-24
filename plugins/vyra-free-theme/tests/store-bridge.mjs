/** Thin re-export shim so tests import the host store through one stable surface. */
export {
  applyPackById,
  commitAuto,
  installPackBuffer,
  installedPacks,
  knownPacks,
  patchState,
  readState,
  resolvePackAsset,
  sha256,
  uninstallPack,
  writeState,
  StoreError,
} from '../src/host/store.ts'
export * as storePaths from '../src/host/store.ts'