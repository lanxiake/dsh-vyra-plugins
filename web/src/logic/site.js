/**
 * 站点级常量。仓库地址只在这里出现一次，其余位置一律从这里取。
 * 与根 package.json 的 repository 字段保持一致。
 */
export const SITE = {
  owner: 'lanxiake',
  repo: 'lanxiake/dsh-vyra-plugins',
  repoUrl: 'https://github.com/lanxiake/dsh-vyra-plugins',
  branch: 'master',
}

/**
 * 站点联系方式。二维码位于 public 根目录，路径跟随 Vite base，
 * 因此自定义域名（base=/）与 GitHub Pages 项目站（base=/dsh-vyra-plugins/）都能正确加载。
 */
export const CONTACT = {
  email: '1410364505@qq.com',
  qqGroupUrl: 'https://qm.qq.com/q/sUS8V6BNBK',
  qqQr: `${import.meta.env.BASE_URL}qq-group.svg`,
}

/** 站点自身的索引源地址（与 README / docs 保持一致） */
export const INDEX_URLS = {
  domestic:
    'https://ghproxy.net/https://raw.githubusercontent.com/' +
    SITE.repo +
    '/' +
    SITE.branch +
    '/docs/index.json',
  overseas:
    'https://raw.githubusercontent.com/' + SITE.repo + '/' + SITE.branch + '/docs/index-github.json',
}
