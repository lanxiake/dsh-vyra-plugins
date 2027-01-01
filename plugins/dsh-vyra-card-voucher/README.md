# dsh-vyra-card-voucher

> DeepSeek Harness 插件：**卡券管理**。对接 卡易信 / 云鲲卡券站（商户 API 3.0），做到和「阿奇索」一样的自动发货：
> 站内商品 → 闲鱼草稿 → 发布 → 自动绑定 → 买家拍下自动下单取卡密 → 发消息 → 确认发货；
> 并持续同步 价格 / 利润 / 销量 / 分类 / 上下架状态。

## 功能截图

![卡券管理功能截图 1](./assets/screenshots/01-product-picker.jpg)
![卡券管理功能截图 2](./assets/screenshots/02-drafts.jpg)
![卡券管理功能截图 3](./assets/screenshots/03-listed.jpg)
![卡券管理功能截图 4](./assets/screenshots/04-orders.jpg)
![卡券管理功能截图 5](./assets/screenshots/05-pricing.jpg)

## 功能

- **选品**：拉取卡券站商品，按 关键词 / 分类 / 售价 / 拿货价 / 销量 / 站内状态 / 上架状态 / 类型 筛选；列里直接看 售价、拿货价、**利润**、销量、分类。
- **上架**：勾选 → 生成草稿（按加价规则算价）→ **合规预检** → 人工点「发布」→ 闲鱼商品 + 自动绑定。
- **合规**：内置闲鱼社区规范校验（外挂/破解/代练/代充/VPN/账号租售/刷量/违规会员代充/站外引流/绝对化用语等），硬违规直接拦截，不可跳过。
- **自动发货**：轮询待发货订单 → 匹配绑定 → 向卡易信下单取卡密（`outerNumber`=闲鱼单号，幂等；重复则回查）→ 发买家 → 确认发货；失败重试 + 人工事件。
- **延迟发货**：设置下单后延迟分钟（0=立即，最大 7 天）；按闲鱼真实下单时间计时，等待期间状态为「等待发货」且不采购卡密，到点自动发货。
- **收到订单 IM 通知**：可开启并通过模板给买家发闲鱼消息（订单号/商品/买家/数量/金额/延迟文案占位符）；每单只发一次，记录在订单详情。
- **注册引导**：设置页检测到未配置或连接失败时，引导去 `https://cardshop.im01.cn` 注册，并提供“已注册，填写配置”定位到商户 ID 输入框。
- **价格/利润同步**：站内改价 → 改价预览 → 应用改价（真实写闲鱼）+ 价格历史；每个订单/商品都算利润；销售数量 = 站内销量 + 本地成交。
- **下架同步**：站内下架/无货 → 自动下架对应闲鱼商品；也可手动上下架。
- **数据**：全部落 `~/.dsh/card-voucher/data.sqlite`（商品快照/草稿/绑定/订单/价格历史/销售/事件/设置）。
- **数据同步（跨设备）**：设置 → 数据同步，把业务数据导出成一份 JSON（草稿/绑定/订单/改价历史/上游调价/规范规则/销售/事件/加价模板/设置，不含商户密钥与上游商品快照），在另一台设备选文件预览后按「合并」或「整体替换」导入；替换前自动备份当前库。AI 侧对应工具 `voucher_data_export` / `voucher_data_import`。
- **面板**：侧栏「卡券管理」，六个页签（选品/草稿/已上架/订单/价格/设置）。
- **AI 工具**：`voucher_*` 系列（商品/草稿/发布/绑定/合规/价格/订单/统计），写操作需 `confirm=true`。

## 依赖

- **DSH** — 当前版本以 DSH `0.4.0-rc.1` 为验证基线（`engines.dsh: ^0.4.0-rc.1`）；旧版宿主请安装对应的历史版本
- 同仓库 `vyra-xianyu-delivery`（闲鱼客服插件）已安装：复用它的 `vendor/worker.py`（登录态/发布/改价/下架/发消息/确认），与 `dsh-vyra-fishshop` 同款做法。
- 卡易信商户凭据：`appId` / `appSecret` / API 域名——凭据不随包提供，请在面板「设置」填写（存入本地数据库）；API 域名默认 `https://cardshop.im01.cn`。

## 目录

```
index.js            Host：工具注册 / RPC 路由 / 轮询
client.js           Web 面板
lib/cardshop.js     卡易信 API 3.0 客户端（签名/MD5）
lib/store.js        SQLite 存储（全部数据表）
lib/worker.js       复用 worker.py
lib/compliance.js   闲鱼社区规范校验
lib/publisher.js    草稿/发布/下架/改价
lib/fulfill.js      自动发货编排
lib/sync.js         价格/销售/分类同步
controllers/data-sync.js  数据同步（导出/导入）
controllers/tools.js     AI 工具
docs/               需求与设计文档
prototype/index.html 可点击原型
test/selfcheck.mjs  自检（假 shop/cli，不碰真实账号）
```

## 自检

```bash
node test/selfcheck.mjs   # → selfcheck OK
```

## 注意

- 卡易信 API 的 `goodsId` 与前端商品号 `Gid` **实测是同一套编号**，绑定/下单直接用 `Gid`。
- 回调需要公网地址，当前用轮询兜底；回调接口已预留（`/api/card-voucher/notify`）。
- 发布是真实写操作：默认「草稿 + 人工确认」，工具需 `confirm=true`，面板发布前会弹确认。
- 合规校验是规则表，不是法律意见；硬违规拦截不可降级。

## 交流群

有问题、想提功能、或者想看看别人怎么用，欢迎加 QQ 群（群号 1121362543）。

![QQ 交流群二维码，群号 1121362543](./assets/qq-group.png)
