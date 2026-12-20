/**
 * 场景适配器注册表（场景接入层的扩展点）。
 *
 * 鲸屋的大多数场景是「数据 → prefab → 3D 世界」（scenes.js + prefabs.js）。
 * 有些场景本身就是一个现成的独立页面 / 独立引擎（如《玻璃海》），不适合拆进
 * 鲸屋渲染器——那就为它写一个适配器，并在 SceneDef 里写 `adapter: '<key>'`，
 * 它就能接入同一套 switchScene 流程（传送门 / 淡入淡出 / 返回）。
 *
 * 适配器接口——工厂函数签名为 `(hooks) => adapter`：
 *   hooks.exit()          离开该场景（回到进入前的场景）
 *   adapter.enter()       进入：挂载并显示，可返回 Promise 等待就绪
 *   adapter.leave()       离开：隐藏 / 暂停（保留状态）
 *   adapter.dispose()     卸载：销毁全部资源
 *
 * 新增一个独立页面场景：
 *   1. 在 src/adapters/<id>.js 写 createXxxAdapter
 *   2. 在这里登记
 *   3. scenes.js 里加一条 SceneDef（adapter: '<key>' + theme.accent）
 *   4. 需要入口的话，在某个场景的 objects 里放一个 switchScene 传送门
 */
import { createGlassWaterAdapter } from './glass-water.js';

export const ADAPTERS = {
  'glass-water': createGlassWaterAdapter,
};