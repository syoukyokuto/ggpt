# 修改器：实现范围、分析与限制

本文件记录 ggpt 本地存档修改器的功能、数据来源和边界。V9.1 的范围、分层
测试、限制、容量分析和回退见 [V9.1 修复与增强报告](V9.1-REPORT.md)；V9.0 的
完整变更清单、固件偏移、测试结果和回退方法见 [V9 适配报告](V9-ADAPTER.md)。
Paramix Studio / ParaLab 的原始分析见：

- [Paramix Studio 分析](analysis/Paramix-Studio.md)
- [ParaLab 分析](analysis/ParaLab.md)

分析基线（2026-12）：

- Paramix Studio `main` commit `8f7c6a61a9eedf2d5f9b7ceba197385dd153255f`，
  VERSION `1.7.8`。
- ParaLab `main` commit `e1b3e447f8885df759acb65d354033b1351e89b8`，
  VERSION `0.3.37`。
- 两者都是 GPL-3.0-or-later 项目；本项目按其 GPL-3.0 条款署名。

## 功能概要

修改器在设置面板的 10 个类别中提供编辑：

1. **宠物状态**：角色、阶段、年龄、饱腹/幸福/清洁/燃料、疾病/维生素、
   失误、喂食/照顾计数等。
2. **角色外观**：本机 ROM 解码的修改前/后预览、角色、同阶段眼睛、颜色
   （0–15 或原色）和年龄。V9 星座形态使用固定立绘与配色。V9.1 增加真实
   动作姿势预览：最多 20 个大图姿势组；24 条星座幼年/少年记录只提供静态
   立绘；ROM 没有时长/循环/状态机数据，播放节奏由本工具定义；缺失的命名动作
   以禁用项明示，不用其他姿势替代。
3. **星座遗传**：V9 `q+0xFC4` 的 0–12 读写、清除和身体同步。
4. **场景生态**：当前区域、V9 新区访问/成熟度。V9.1 增加 11 个可用背景图集和
   区域卡上的 128×128 地形层 preview；Land/Water/Sky 使用共享图块，Sakura 至
   Future City 为 V9 ROM 内的 V2 系重制。五张重制图的实际地形画面只有 128×128，
   完整预览只显示这块地形，不显示图集里不参与游戏的填充帧。区域初始化标记可以
   安全建立/补写，切换按原生规则交换生态数据与独立进度。
5. **DNA Cell**：11 个独立区域的 field DNA/Cell 数量，最大总数 11。
6. **图鉴收集**：Tama File 的已获得与已查看分栏、全部解锁/锁定。
7. **金钱道具**：Tamapoints、道具数量、补满和添加 ROM 目录中的缺失普通道具。
8. **成长进化**：V9 成长条件、169 个目标的可解释路线规划、星座成长树、
   22 个任务的完成/重置。目标规划只处理下一次成长和条件字段，不替换角色、
   阶段、身体、眼睛、颜色或图鉴；默认不写成长计时器、不依赖稀有分支。
9. **存档备份**：安全中心、容器/CRC 完整性检查、最近 30 条修改历史（可展开
   字节级差异、撤销未撤销的最近一次修改）、手动恢复点、恢复前自动备份、
   兼容性导入确认、打开存档管理/恢复、导出当前存档。
10. **高级设置**：时间跳跃、快速切换后的实验地图、xBRZ 画质、触控、声音、
    速度、诊断、ROM 与安装、关于。

每次高级表单写入前都会先保存当前游戏状态并创建“修改前备份”；普通金币/道具/
图鉴/任务等快捷操作同样先备份。写入后校验设置页 CRC 和当前存档，再重载游戏。

## V9 关键实现

以下内容只在 `detectModFeatures` 确认 V9 后开放；V7/V8 保留各自的检测和
界面回退。

- **Tama File**：V9 原生三字段各 26 条，另有独立 Zodiac 12 条，共 90 条。
  Kid/Young 不占用原生登记位；Zodiac 使用 `q+0xF98`/`q+0xFB0`。
- **血统**：`q+0xFC4`；星座 Kid/Young/Adult 为 2200/3200/4200 + sign − 1。
- **区域**：11 个区域；新区 6–10 的 `q+0xFC8` 起 5 个 11 字节 bank，
  +9 访问次数（不参与进化表），+10 环境成熟度（0–3）。原生区没有这套 bank。
- **field DNA**：独立 ID 0–10，总和最多 11。
- **成长**：`web/growth.js` 根据 ROM 表、最近 4 次饮食、区域食物分组、
  `q+0x147` 照顾等级和 DNA 多数门槛预测下一阶段，并输出可解释条件。
  `web/growth-target.js` 规划 169 个目标（Kid/Young/Adult/4017），每条自动
  路线再次经过测试校验；默认只改条件字段。预测不修改游戏，也不预测外部成长
  事件的等待时间。
- **区域初始化**：`analyzeV9RegionInitialization` 区分新存档、需要修复、
  已初始化、未知/不支持；修复只补 `0xB7` 标记并保留已有区域进度。
- **存档安全**：`web/save-inspect.js` 严格检查 H717SAV1；IndexedDB v2 保存
  每存档最近 30 条 before/after 快照。撤销/恢复点会先创建自动备份，覆盖当前
  存档自快照后的所有自动保存进度；历史在删除存档/ROM 时一并清理。
- **外观**：V9 H717 自带原生、指针安全的 0xFF000000 重建路径。必须匹配
  flash `0x48A50` 的 78 字节 site 与 `0xC794C` 的 54 字节 helper 后才启用；
  不安装旧的 54 字节 ParaLab 补丁。旧 `stock` ROM 才走经过验证的 54 字节安装器。

## 存档与字段来源

- 设置页识别、CRC-16/ARC、版本/家族、金币/道具、宠物/任务/图鉴：来自
  TamaParadiseModifier、ParaLab 的已验证布局及本项目的真实 ROM 检查。
- gen3 宠物布局从 `pet=0x114` 开始（旧基线）；V9 的 `0xF0F`、`0xFC8` 起
  bank、`0xFC4` 血统等由本次分析补充。
- 设置页写入同时覆盖 A/B 页；Neon 明示暂不支持的高级项不会猜测写入。
- 角色/文本目录、调色板、Tama File 名称和图鉴条目从用户自己的 ROM 运行时
  解析；仓库不含 ROM 和游戏素材。
- V9 的额外区域进度与成长规则来自本地 V9 源码/反汇编/Unicorn 验证，详见
  [V9 适配报告](V9-ADAPTER.md)。

## 本地视觉预览

- 角色预览由 `web/romart.js` 解码本地 ROM 的 ARC2 角色表、动作/帧表、精灵包
  和 16 个调色板。原生角色合成 body/eyes/mouth 并应用颜色；V9 星座形态使用
  完整固定立绘，不叠加眼睛或改配色。
- Tama File 缩略图、外观修改前/后和颜色选择均来自同一本地解码器。多个请求
  合并在同一个 worker 批次中，不请求外部图片。
- V9.1 区域场景不再使用旧缩略图 UI：Tropical、Glacier、Forest 为原版图集；
  Sakura、Ocean、Star Forest、Snow Village、Future City 为 V9 ROM 内的 V2 系
  重制；Land/Water/Sky 按各自的七个共享资源头解析。所有卡片 128×128 是地形层
  crop，不是实机截图。原版图可打开 512×512 完整图集；五张重制图的“完整地形图”
  只显示 128×128 实际地形，因为其 512×512 瓦片表中其余帧是 V2 打包器生成的
  重复/占位数据，不属于游戏画面。所有预览只在本机内存中解码。
- 解码图片只存在于内存和 Canvas 中；不写入 IndexedDB，不进入 Service Worker
  缓存，不上传。Service Worker 只缓存程序代码与静态界面。
- 动作语义名参考 Paramix Studio 1.7.8 的 `BODY_POSE_MAP`，并非固件字符串；
  详情与归属见 [V9.1 报告](V9.1-REPORT.md) 和第三方声明。
- `web/romart.js` 的解码路径参考了 ParamixCore 的精灵/打包解码行为；它的
  反汇编和本地 ROM 测试均在 Node/Chromium 中完成，详见第三方声明。

## 约束与不实现的内容

- 不修改原始 ROM、不生成刷机包，不安装 Paramix/ParaLab 设备菜单。
- 不提供持续“无限金币”、自动照顾、商店通用解锁/改价等需要设备菜单固件
  hook 或没有存档字段的功能。
- 不实现 Past Tama ghost 记录的创建/删除。
- Neon 的独立 Tama File、任务和高级 Cell 布局尚未覆盖；只提供已验证的通用字段。
- 六区域实验仍依赖经过验证的六区域标记和 ROM；V9 的 11 区域是本适配范围，
  不把六区域实验冒充 11 区域。
- 自然成长的外部事件调度没有完整还原为时间预测；本轮没有做长期自然生命周期
  实验，也没有把 H717 特定字段菜单做成完整端到端验证。移动端最终真机回归仍需
  在部署后的 HTTPS 地址上确认；V9.1 的手机体验在 Chromium 设备模拟中验证。
- 不同 ROM 版本请先备份；V9 专属字段遇到未知 ROM/存档结构会拒绝写入。

## 测试

需要在本地提供私用 ROM 时，用环境变量运行（测试会跳过或对未识别的版本报错）：

```bash
V9_ROM="$HOME/private/V9.h717rom" node tests/v9-modifier.mjs
V9_ROM="$HOME/private/V9.h717rom" node tests/v9-growth.mjs
V9_ROM="$HOME/private/V9.h717rom" node tests/v9-growth-target.mjs
V9_ROM="$HOME/private/V9.h717rom" node tests/v9-actions.mjs
V9_ROM="$HOME/private/V9.h717rom" node tests/v9-region-scenes.mjs
V9_ROM="$HOME/private/V9.h717rom" node tests/romart.mjs
node tests/save-inspect.mjs
node tests/v9-region.mjs
node tests/language-v91.mjs
node tests/habitat.mjs "$HOME/private/V9.h717rom"
```

`tests/v9-modifier.mjs` 也会在设置 `V7_ROM`/`V8_ROM` 时验证旧版本图鉴回归；
`tests/romart.mjs` 可选 `V8_ROM`。V9.1 另已在 12 个星座 ROM 与 V9 Story 上
运行成长/目标/动作/场景测试（共 52 项）。浏览器测试不随仓库发布，截图只保存到
本地；本报告中的浏览器 E2E 与 Node 测试是不同层级。
