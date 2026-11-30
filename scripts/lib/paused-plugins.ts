/**
 * 开发暂停、已整体移出仓库的插件目录。
 *
 * 这些插件仍然留在本地磁盘上（`plugins/` 下），但不再被 Git 跟踪，也不再是市场
 * 发布目标——所以扫描 `plugins/` 目录的校验脚本必须跳过它们，否则会因为「源码还在、
 * 索引里没有」而误报失败。
 *
 * 某个插件恢复开发时：从 `.gitignore` 删掉它的忽略规则、`git add` 回来，同时把它从
 * 这里移除。两个动作必须一起做，否则校验会重新开始报「未收录」。
 *
 * 用目录名（`plugins/` 下的一级子目录），不用包名：包名要从 package.json 读，
 * 而跳过判断发生在读它之前。
 */
export const PAUSED_PLUGINS: ReadonlySet<string> = new Set(['dsh-whale-room'])
