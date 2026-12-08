# dsh-deepseek-cost

> DeepSeek Harness 插件：在每轮回答末尾显示本轮用量的 DeepSeek 折算金额（人民币）。

DeepSeek Harness plugin that shows the estimated DeepSeek token charge for each completed answer, priced from the official CNY rate card. No network requests: everything is computed from the Chat snapshot already loaded in the browser.

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![DSH](https://img.shields.io/badge/DSH-0.2.2--rc.5-2f6feb)](https://github.com/deepseek-ai/deepseek-harness)
[![Topic](https://img.shields.io/badge/topic-dsh--plugin-2ea44f)](https://github.com/topics/dsh-plugin)

---

## 效果

每轮回答的操作行末尾新增一个带标签的独立字段：

```text
[复制] [赞] [踩] [分支]   用量 18.5M tok   15:05   · 本轮 ≈¥1.66
                                                       ↑ 悬停看分项
```

- 悬停显示：模型、高峰/空闲价位、缓存读取 / 未缓存输入 / 缓存写入 / 输出四个 token 桶。
- 金额四舍五入到分（两位小数），不足一分的显示为 `≈¥0.00`；无法定价时整块隐藏，不猜测。
- 与宿主的浅色/深色主题一致，只使用 `--dsw-alias-*` 主题变量。

## 安装

### 方式一：在「发现」页添加索引源（推荐）

1. 打开 DSH 的 **插件 → 发现**。
2. 点 **添加索引源**，填入下面任一地址：

   ```text
   https://raw.githubusercontent.com/Theworld7/dsh-deepseek-cost/main/index.json
   ```

   访问 `raw.githubusercontent.com` 受限时用 jsDelivr 镜像：

   ```text
   https://cdn.jsdelivr.net/gh/Theworld7/dsh-deepseek-cost@main/index.json
   ```

3. 搜索 `dsh-deepseek-cost` 或「回答折算金额」，安装并刷新页面。

索引使用 DSH 插件市场的 format 1，`source.type` 为 `git` 并固定到提交，安装不需要构建或安装脚本。

### 方式二：作为本地插件目录

```bash
git clone https://github.com/Theworld7/dsh-deepseek-cost
```

在 **插件 → 添加插件** 中选择该目录，然后刷新页面。

### 方式三：让 DSH 自己装

把下面这段发给 DSH：

```text
从 https://github.com/Theworld7/dsh-deepseek-cost 安装插件（bundle 在仓库根目录）：
用 plugin_manager 的 install_bundle 指向本地 clone 目录，安装后确认 application 为 applied，
再刷新页面查看回答操作行末尾的「本轮 ≈¥金额」。
```

## 计价方式

金额 =（缓存读取 tok × 命中价 + 未缓存输入 tok × 未命中价 + 缓存写入 tok × 未命中价 + 输出 tok × 输出价）÷ 1,000,000，单位为人民币元。

内置价目（元 / 百万 tokens，来源 [DeepSeek 模型 & 价格](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/)）：

| 模型 | 缓存命中（空闲 / 高峰） | 缓存未命中（空闲 / 高峰） | 输出（空闲 / 高峰） |
| --- | --- | --- | --- |
| `deepseek-flash`（含旧名 `deepseek-v4-flash`、`deepseek-v4-flash-vision-exp`） | 0.02 / 0.04 | 1 / 2 | 4 / 8 |
| `deepseek-v4-pro` | 0.15 / 0.30 | 4.5 / 9 | 13.5 / 27 |

- 高峰：北京时间周一至周五 09:00–12:00、14:00–18:00；其余为空闲，价格减半。
- 高峰/空闲按本轮回答的结束时间判定；跨时段的一轮按结束时段计，属于估算。
- **未内置中国法定节假日表**：节假日的高峰时段会被按高峰价计，可能高估，提示中标注「未扣节假日」。
- DeepSeek 没有单独的缓存写入价，缓存写入按未命中价计入；可选桶缺失时用 `总 token − 输出 − 未缓存输入` 的精确残差补齐。
- 一轮内多次模型尝试会合计；跨档价目、未知模型、非 DeepSeek 提供方一律隐藏。
- 只含 token 费，不含 Search/Fetch、文件解析等按次费用。

价目变动时修改 [client.js](client.js) 的 `PRICES` 表并发布新版本即可。

## 兼容性

| DSH 版本 | 状态 |
| --- | --- |
| 0.2.2-rc.5（桌面版） | 已安装并在真实会话中显示 |
| 更早版本 | 未验证 |

`package.json` 声明 `engines.dsh = ">=0.2.2-rc.5 <0.3.0"`；插件市场会据此做安装前兼容性检查。

## 隐私

所有计算都在页面内完成，只读取当前会话已加载的 Chat 快照（`turn-tail` 节点的 `tokenUsage` 与时间）。插件不发网络请求，不上传 token、模型或会话内容。禁用或移除插件后徽标与样式一起消失。

## 已知限制

- 位置在操作行最右端：宿主把「用量」和「时间」包在同一个不可拆的整体里，插件只能整体排到其后；因此用分隔点和「本轮」标签让它成为独立字段，避免被读成「时间 ≈ 金额」。要插进两者之间只能整体替换宿主的轮次尾行，代价高且随版本失效。
- 只按 DeepSeek 官方价目估算；自定义网关/中转的折扣价不适用。
- 估算，不是账单：以 DeepSeek 平台实际扣费为准。

## 开发

```bash
node --check client.js
node tests/cost.test.mjs   # 13 项纯函数测试：价目、时段、残差、格式化、快照索引
```

仓库结构：

| 文件 | 作用 |
| --- | --- |
| `client.js` | 浏览器端：注册 `conversation.chat.assistant-actions`，读快照、计价、渲染 |
| `index.js` | Host 端：本插件不需要 Host 能力，保持为空 |
| `cordis.patch.yml` | 插件行声明 |
| `locale/en.json`、`locale/zh.json` | 插件管理页标题与描述 |
| `icon.svg` | 插件图标 |
| `index.json` | 插件市场 format 1 索引（指向固定提交） |
| `tests/cost.test.mjs` | 纯函数测试 |

## 插件市场收录信息

- GitHub topic：`dsh-plugin`（社区话题市场据此同步）。
- 可安装 bundle 位于**仓库根目录**，`package.json` 声明 `dsh.bundle.patch` 与 `dsh.client`，非 `private`。
- 根目录 `index.json` 为 format 1 索引，`source.type: "git"` 固定到 40 位提交；版本号、包名与 `engines.dsh` 与所指向提交的 `package.json` 一致。
- 发版流程：更新 `package.json` 版本 → 提交 → 打 `vX.Y.Z` 标签 → 更新 `index.json` 的版本、`publishTimestamp` 与提交 SHA。

## License

[MIT](LICENSE)
