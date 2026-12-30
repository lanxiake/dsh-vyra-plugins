/**
 * Types of the plugin market index, without any data.
 *
 * Split out of `market-manifest.ts` so plain-JavaScript tooling
 * (`build-index.mjs`, `workbench-schema.mjs`) can share one definition while the
 * data itself stays in the `.ts` module. Type-only: nothing here emits at
 * runtime, so a `.mjs` file never has to import it.
 *
 * @module dsh-vyra-plugins/market-types
 */

/** A localized string: English alone, or English plus translations. */
export type LocaleMap = { readonly en: string; readonly zh?: string }

/** The validated index's localized-text union. */
export type LocalizedText = string | LocaleMap

/** One plugin this market lists. */
export interface MarketPluginSource {
  /** npm package name; unique within this index. */
  readonly name: string
  /** Display title. English is required; other locales are optional. */
  readonly title: LocaleMap
  /** Display introduction; same locale rules as {@link title}. */
  readonly description: LocaleMap
  /**
   * Inline `data:` image the market card renders. Published indexes carry a
   * base64 SVG, because a referenced file would need its own fetch and a
   * relative path would not resolve from the client.
   */
  readonly icon?: string
  /** Absolute http(s) URL of the project page. */
  readonly homepage?: string
  /** Source repository, shown in Discover; never an install source. */
  readonly repository?: {
    readonly url: string
    readonly directory?: string
  }
  readonly author?: string
  /**
   * DSH SemVer range. Omitted deliberately, and omit it unless the plugin
   * genuinely needs a newer DSH: a guessed range rejects older clients that
   * would have worked. With no `engines.dsh`, DSH falls back to peer
   * dependencies, and this plugin declares none because it reads every service
   * through `ctx.get` at runtime.
   */
  readonly engines?: { readonly dsh: string }
  /** Where each version installs from. Keyed by exact SemVer. */
  readonly versions: Readonly<Record<string, MarketVersionSource>>
  /**
   * Category, labels, and keywords. Omitted entirely when there are none —
   * published indexes leave the field off rather than emitting empty arrays.
   */
  readonly metadata?: {
    readonly category?: string
    readonly keywords?: readonly string[]
    readonly labels?: readonly string[]
    /**
     * 曾用名：插件改名换目录后，旧的 npm 包名 / 仓库子目录。
     *
     * 用户在改名之前装的旧名 bundle 在市场里会认不出新名条目——显示"未安装"、
     * 「仅更新」漏掉它、点更新也按新名找不到包。登记别名后，客户端会把这些旧名
     * 也当作匹配 key，旧名 bundle 自动认出新条目并按旧名卸载升级。
     */
    readonly aliases?: readonly string[]
  }
}

/** One install source plus the moment it was published. */
export interface MarketVersionSource {
  /**
   * Unix seconds this version was published. Written here rather than derived,
   * so rebuilding the index cannot rewrite a published version's timestamp.
   */
  readonly publishTimestamp: number
  /**
   * This version's own DSH range. Older pins keep the range their commit
   * declared; only a version whose package changed range needs this override.
   * When omitted, the plugin-level `engines` still applies to that version.
   */
  readonly engines?: { readonly dsh: string }
  readonly source: MarketInstallSource
}

/** Where one exact version installs from. */
export type MarketInstallSource =
  | { readonly type: 'npm'; readonly registry?: string }
  | {
    readonly type: 'git'
    /** Canonical https URL, no credentials, query, or fragment. */
    readonly url: string
    /** Lowercase 40-hex commit SHA. */
    readonly commit: string
    /** Relative POSIX package directory; absent means the repository root. */
    readonly path?: string
  }

/** Declarations the index defines; plugins may only reference these ids. */
export interface MarketDeclarations {
  readonly categories?: Readonly<Record<string, { readonly title: LocaleMap }>>
  readonly labels?: Readonly<Record<string, { readonly title: LocaleMap }>>
}

/** The complete market document. */
export interface MarketManifest {
  readonly title: LocaleMap
  readonly description?: LocaleMap
  readonly declarations?: MarketDeclarations
  readonly plugins: readonly MarketPluginSource[]
  /**
   * Workbench templates projected into the index's top-level `workbenches`.
   * The data lives in `scripts/workbench-manifest.mjs`; this field exists so a
   * type-checked caller can name it.
   */
  readonly workbenches?: readonly Record<string, unknown>[]
}