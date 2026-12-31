# ggpt

基于 [Paradise Web](https://github.com/syoukyokuto/tamagotchi/tree/2836c5688a0505fa27df01d5a0a3af28b7605e1d) 的独立版本。更改了名称并隔离本地存储与缓存。

一个在浏览器里运行你自己拥有的 **Tamagotchi Paradise** ROM 的非官方粉丝 PWA。
模拟器核心基于最新 [Capybara](https://github.com/infinition/capybara)
（H717 / Sonix SNC73410 端口），所有 ROM、存档和设备密钥都只留在你的设备上。

- 源代码：<https://github.com/syoukyokuto/ggpt>
- 在线站点：<https://syoukyokuto.github.io/ggpt/>

> 本项目与 Bandai 没有任何关联。Tamagotchi 是 Bandai 的商标。
> 本仓库和部署站点不包含 ROM、固件、存档或设备密钥。

## 功能

- 浏览器本地导入 **16 MiB 原始 ROM 备份**（需要 8 位十六进制设备密钥），
  或已准备好的 **H717ROM1 包**（不需要密钥）。
- 使用真实 Capybara CPU/外设核心运行 H717 固件；不是重写的游戏逻辑。
- 128×128 游戏画面、A/B/C、旋钮左右/按下、长按、键盘映射、双指缩放、全屏。
- PWM 蜂鸣器音频、音量控制、暂停、0.5×/1×/2×/4× 速度。
- 本地 IndexedDB 多存档、自动保存、复制、从原始 ROM 进度新建、重命名、删除、
  导出/导入 JSON 存档；关闭页面后自动补偿离线 RTC 时间，重新打开时提示离线推进了多久。
- PWA：Service Worker 离线缓存、manifest、主屏幕安装。
- 本地高级存档修改器（设置面板中的 10 个分类标签：宠物状态、角色外观、星座遗传、
  场景生态、DNA Cell、图鉴收集、金钱道具、成长进化、存档备份、高级设置）：
  - 时间跳跃（+1 小时、+6 小时、+1 天、+7 天；通过 RTC 和离线补偿实现）。
  - 金币（Tamapoints）读取、自定义 0–99,999 和一键最大。
  - 已有道具数量修改、全部已有道具补满（15）、添加 ROM 道具目录中缺失的普通道具
    （跳过固定道具）；道具名称从你自己的 ROM 运行时扫描。
  - 宠物角色、成长阶段、眼睛、身体颜色、年龄；角色改动会同步更新角色自己的
    Tama File。旧原版外观代码使用经过验证的 ParaLab 独立外观重建补丁；V9 H717
    自带原生重建路径时只写存档标记，不覆盖固件（所有 ROM 写入都只发生在当前
    存档的模拟器 Flash 覆盖层，原始 ROM 文件不变）。
  - 本地预览：从你自己的 ROM 解码真实角色、眼睛、嘴巴、16 个调色板和 Tama File
    缩略图，实时显示“修改前 / 修改后”Tama、17 个颜色色块（16 色 + 原色）。V9.1
    新增真实大图动作姿势（最多 20 个姿势，147 条可清理角色记录）和 11 个可用
    区域背景（原版/共享地图为 512×512 图集，5 张 V2 系重制图的可用地形画面
    为 128×128）。
    完全离线、不上传，图片只在内存中解码，不写入本仓库、IndexedDB 或 Service
    Worker 缓存。
  - 饱腹、幸福、健康/生病、维生素、清洁度、燃料、便便、失误次数、喂食/照顾计数。
  - 等级/星球等级 0–10；当前 ROM 可用的 field DNA / Cell（基因/Cell 区域）数量。
  - 当前 Tama 的区域切换（Tropical / Glacier / Forest）：直接改写当前区域，并把当前形态/眼睛映射到目标区域的同位置角色（例：MEOWTCHI → WOLFTCHI / HORHOTCHI）、清空 field DNA/Cell、更新当前 Tama File 和解锁对应图鉴；自动备份。原版在星球等级 4、青年期前通过游戏 care 菜单 Fields 切换，成体后锁定；这里是明确绕过限定的“当前 Tama”切换，不是 Paramix 的“每区域独立存档”。
  - 图鉴（Tama File）逐项解锁/锁定、22 个任务完成/重置、年龄/喂食/照顾/失误等养成记录。
  - **V9 适配**：90 条 Tama File（原生 26×3 + 独立 Zodiac 12，登记位不再冲突）；
    星座血统 `q+0xFC4` 与 36 个 Kid/Young/Adult 形态；11 个区域及新区访问/
    成熟度进度；11 个区域DNA/Cell；按 V9 固件规则预测下一成长阶段。V9.1 在
    这之上增加成长条件面板、169 个目标的可解释路线规划（默认写入只改达成条件，
    不改角色/阶段/身体/眼睛/颜色/图鉴）、星座成长树、区域初始化/修复和原生
    生态交换。
  - **存档安全中心（V9.1）**：严格校验 H717SAV1 容器/CRC32/设置页 CRC16；对
    容器、ROM Flash、宠物字段、V9 区域初始化、90 条 Tama File、星座血统/身体
    一致性等做 8 类检查。每个存档保留最近 30 条修改历史，可展开字节级差异、
    撤销最近一次修改；支持独立恢复点、恢复前自动备份，以及需要确认的兼容性
    导入（不覆盖现有存档、不自动迁移旧进度）。
  - 写入前自动保存并创建“修改前备份”；设置页 CRC-16/ARC 重新计算；
    写入后重启模拟器让游戏重新读取。原始 ROM 文件、备份和未改动的存档页保留。
  - **V9.1 手机体验与双语**：10 个既有分类保持顺序，改为单行横向滑动并记住
    各分类滚动位置；底部应用条固定在安全区域，显示待应用修改数量；长按角色/
    动作/星座/场景图可放大或打开地图预览（五张重制图只显示实际 128×128 地形，
    不显示图集填充帧）。V9.1 新增界面已覆盖中文/日文。
  - 详细实现、分析结论和仍不能安全实现的项见 [修改器说明](docs/MODIFIER.md)。
  - V9.1 的范围、测试与限制见 [V9.1 修复与增强报告](docs/V9.1-REPORT.md)；
    V9.0 的偏移、测试记录和回退方法见 [V9 适配报告](docs/V9-ADAPTER.md)。
  - V10 容量只读分析（未实施的提案）见 [V10 容量分析](docs/V10-CAPACITY.md)。

## 先读：iOS 27 上必须使用 HTTPS

iOS 27 Safari 的 **Enhanced Security** 会对非安全上下文（`http://` 局域网地址、
`.local` 主机名）关闭 JavaScript/WebAssembly JIT。实际测试中，同一个 ROM
通过 HTTP 运行时只有约 **0.17×** 原机速度；换成 HTTPS 后实测：

- 1× 目标：**1.00×**（96 MHz）
- 2× 目标：**2.00×**（192 MHz）

这是 WebKit 已确认的预期行为，不是本应用的性能 bug：

- WebKit bug 324968：<https://bugs.webkit.org/show_bug.cgi?id=324968>
- 相关 Enhanced Security 说明：<https://github.com/mariokresic/webkit-ios27-jit-sms-repro>

因此：

- **正式使用请打开部署后的 HTTPS 地址**（GitHub Pages 默认 HTTPS）。
- `http://localhost`、`http://127.0.0.1` 在 iOS/macOS Safari 中属于安全上下文，
  本地开发可以直接用 `localhost`。
- 在普通 HTTP 局域网地址打开时，应用会显示醒目提示，并且 PWA 离线安装也不可用。
- 这个限制从 iOS 26 到 iOS 27 有变化；iOS 27.x 上尤其明显。

## 快速开始

直接打开已部署的 HTTPS 站点（本项目自带 GitHub Pages 工作流，见下文），或：

```bash
# 本地开发：localhost 属于安全上下文
cd web
python3 -m http.server 8080
# macOS: 打开 http://127.0.0.1:8080/
```

第一次打开会要求导入 ROM：

1. **原始备份**：选择正好 16 MiB 的 Sonix 原始 Flash `.bin/.rom/.dump`，
   填入你自己设备的 8 位十六进制密钥，然后“导入并开始”。
   密钥只用于在浏览器内解密启动代码；不会上传。
2. **H717 包**：选择 `.h717rom` 或内部是 H717 包的 `.bin`；不需要密钥。
3. ROM 初始化完成后会进入原机固件画面。后续从“存档”管理多个进度。

ROM 和存档在浏览器的 IndexedDB 中；清除网站数据会清除它们，请使用“导出当前存档”
保留备份。

## 在 iPhone 上安装

1. 使用 **HTTPS** 地址在 iOS Safari 中打开。
2. 点击分享按钮 → “添加到主屏幕” → “添加”。
3. 从主屏幕打开独立应用。
4. **iOS 的主屏幕 Web App 与 Safari 使用独立的存储**，所以即使 Safari 里已经导入过
   ROM，独立应用第一次打开仍会显示导入界面，需要在独立应用里再导入一次。
5. 成功加载一次后，Service Worker 会缓存应用壳；之后即使没有网络，也可以从主屏幕
   离线启动（只依赖本机 ROM/存档）。

“设置 → 安装”里的文字也会提醒这一点。若想彻底移除测试数据，请删除主屏幕应用，
并在 Safari 的网站数据中清除对应站点数据。

## 存档修改器

修改器基于最新 **Paramix Studio 1.7.8** 与 **ParaLab 0.3.37** 的源码分析实现，主要复用它们经过验证的存档模型、角色/道具目录读取和外观重建补丁。完整分析报告见：

- [Paramix Studio 分析](docs/analysis/Paramix-Studio.md)
- [ParaLab 分析](docs/analysis/ParaLab.md)
- [修改器功能矩阵与限制](docs/MODIFIER.md)

核心行为：

- 只处理本机当前存档；解析并校验设置页 CRC-16/ARC。
- 写入前自动保存，并创建“修改前备份”存档；不从原始 ROM 文件推断或覆盖未请求字段。
- 高级修改只改用户明确提交的字段；角色/眼睛必须是用户 ROM 角色表中同阶段角色；图鉴 bit、任务索引、Cell 数量均验证。
- 非 Neon 主机同时写 `0xEFE000`/`0xEFF000` 两份设置页；Neon 使用五页代次环（代码已实现；实体 Neon 尚未逐台验证）。
- 写入后从最新存档重建模拟器，相当于让原机固件重新读取 Flash；不是热改运行中的 RAM。
- 写入失败时从“修改前备份”恢复。

已实现：

- 金币自定义/一键 99,999；道具数量、补满、添加全部缺失普通道具。
- 宠物角色/阶段/眼睛/颜色/年龄（外观需写入 ParaLab 54 字节重建补丁；仅写入当前存档的 H717SAV1 Flash 覆盖层）。
- 饱腹、幸福、健康、维生素、清洁度、燃料、便便、失误、喂食/照顾计数。
- 等级/星球等级；当前 ROM 的 field DNA/Cell（基因/Cell 区域）数量。
- Tama File 图鉴逐项解锁/锁定（gen1/Jade/gen3 三标准区域；6 区域与 Neon 高级图鉴未实现）；22 个任务（gen1/Jade/gen3）；年龄/喂食/照顾/失误等养成记录。
- 每次应用有备份；PWA 自身多存档/导出/导入/原始进度新建继续保留。

未安全实现（不会被猜测或伪造）：

- **无限金币（运行时锁）**：Paramix 无此功能；ParaLab 的设备菜单 POINTS NEVER DROP 是 stub 页 + RAM 标志 + 两处 4 字节分支 + 44 字节 helper 的固件 hook。只改 `+0xFD2=0xBA` 不够，本修改器不安装该设备菜单。
- **持续自动照顾**：需要 care tick 固件 hook/stub/菜单安装器；本修改器只提供表单式状态修改和“填入满值”，不安装 hook。
- **商店解锁/改价/买旗标**：两个项目都没有通用存档字段；Paramix 只有六区域 ROM 的 12 个菜谱 ROM 物品表修正，不是存档商店解锁。
- **六区域切换**：原版 Tropical/Glacier 只有 Tropical/Glacier/Forest；六区域必须用 Land/Water/Sky donor ROM 合并并打补丁。本修改器已支持当前 Tama 在已有三区域间切换，但不合并 ROM，也不实现 Paramix 的“每区域独立存档”。
- **原版游戏内区域切换的精确效果**：原版只在星球等级 4、青年期前开放，成体后锁定；本修改器的成人绕过是近似实现（按同阶段同位置映射形态，清空 field DNA/Cell），不会模拟原版 1 小时后的儿童形态变化。使用前会自动备份。
- **独立嘴巴/基因字段**：存档没有；嘴巴属于角色精灵，最接近基因的是 field DNA/Cell 列表。
- **Past Tama（星星）创建/删除**：图像是 5 × 16 KiB ghost 记录，暂未提供 UI；图鉴、任务、年龄/喂食/照顾/失误记录已提供。
- **Neon 的 Tama File、任务、Cell 高级编辑**：Neon 使用独立布局/位图；本项目只实现 Neon 当前星球/访问位和通用宠物/道具/金币字段。

真实 Tropical H717 包、Chromium 测试覆盖：金币/备份/离线、高级表单、图鉴、任务、Cell、角色/外观、Tama File 更新、外观补丁 stock→patched、刷新持久化。不同版本家族仍请先备份后测试。

## 设备外观与界面

虚拟设备外壳按用户提供的蓝色猫咪 Tamagotchi Paradise 实机照片重做：猫耳（黄色内耳）、左右侧爪、彩色星点屏幕框、底部爪子/爱心按钮、右侧红黑旋钮、顶部 `duoXiaoHEI` 猫标、屏幕下方 `Meow or never`，以及整套深蓝/霓虹黄界面主题。页面图标、PWA 图标、favicon、当前存档卡片和修改器配色也同步为同一套蓝猫主题。

这些只是网页外观：模拟器的游戏画面、A/B/C 与旋钮的全部功能、存档/修改器逻辑和所有元素 ID 均未改变。照片中的屏幕内容（Tama 名称、天数、G）属于游戏画面/存档数据，不是外壳主题；模拟器屏幕仍然显示实际游戏画面。

## 可视化预览

“角色外观”“图鉴收集”“场景生态”中的预览由 `web/romart.js`、
`web/character-actions.js` 和 `web/region-scenes.js` 在模拟器 Worker 内从用户
自己的 ROM 解码，完全离线。角色预览会合成 body/eyes/mouth 并按游戏调色板着色；
V9 星座形态使用 ROM 自带的完整固定立绘。V9.1 的动作图来自 64×64 大图姿势组的
真实图层，语义名来自 Paramix Studio 1.7.8 的 `BODY_POSE_MAP`，播放节奏由本工具
定义，不是原版时序；ROM 没有时长/循环/状态机数据，缺失的命名动作用禁用项明示。
区域背景验证到 11 个可用图集；所有区域卡片显示 128×128 地形层预览，原版图的
可查看完整图集为 512×512。Sakura、Ocean、Star Forest、Snow Village、Future
City 五张 V2 系重制图由 128×128 原图打包，它们的 512×512 瓦片表中只有
`(0,173)` 起的 128×128 是游戏使用的地形；其余帧是构建时生成的重复/占位数据，
网页不把它们当作地图显示。上述预览都不是含宠物/天气/HUD 的实机截图。
Tropical/Glacier/Forest 为原版图集；Land/Water/Sky 使用原版共享地图载荷，
读取前会校验共享组的范围与头部一致性；Sakura 至 Future City 是 V9 ROM 内的
V2 系重制。

派生图片只存在于内存和 Canvas：不上传、不写入 IndexedDB，也不进入 Service
Worker 缓存。仓库不包含 ROM 或提取出的游戏图片。角色的声音、运行和修改器在
离线状态下仍可正常使用。

## 已验证内容

- Mac Chrome 与 Mac Safari：真实 ROM 导入、日期/时间设置、原始进度继续、
  A/B/C、旋钮、保存、离线重载、PWA 缓存。
- **实体 iPhone**（iPhone 19,4 / iOS 27.3.1 / Safari 27.3.1，Tropical ROM）：
  - HTTPS 导入 H717 包并进入真实游戏画面；
  - 1× 实测 1.00×、2× 实测 2.00×；
  - 音频 AudioContext running，A/B/C/旋钮正常，蜂鸣器可听见；
  - “添加到主屏幕”成功，独立应用确认与 Safari 存储隔离；
  - HTTP 局域网地址下确认只有约 0.17×，与 JIT 禁用结论一致。
- 修改器：Chromium 自动化测试覆盖金币/备份/离线、道具/添加缺失/补满、时间跳跃、
  高级表单、图鉴、任务、Cell、角色/外观、Tama File 更新、外观 54 字节补丁和刷新持久化。
- **V9（本地 ROM + Chromium，2026-12-31）**：90 条 Tama File 及唯一登记位、
  血统/Zodiac 修改与刷新、11 区域及新区进度、11 项 DNA、宠物保留、90 个图鉴
  缩略图与 11 个区域缩略图、原生外观路径、备份恢复、390×844 触控布局、
  日语模式、V8 回退提示和完全离线重载均已验证。截图不提交仓库；详细矩阵见
  [V9 适配报告](docs/V9-ADAPTER.md)。
- **V9.1（2026-12-31，分层验证）**：
  - 静态检查全部 `web/*.js`；Node/真实 ROM 测试覆盖 H717SAV1、区域初始化、
    V9 修改器、成长预测、169 目标路线、动作和区域场景（11/11 可用，含共享地图
    组边界与损坏输入测试）；V7/V8 回归通过。
  - 12 个 V9 星座 ROM 与 V9 Story 的成长、目标、动作、区域场景共 52 项测试通过；
    V9 Story 额外通过修改器测试，V9/V8 的 romart 回归通过。
  - Chromium E2E 覆盖区域初始化/修复、成长规划/应用、星座树、动作/场景预览、
    安全中心（历史/撤销/恢复点/导入确认）、日语流程，以及 390×844 触控下的横滑
    分类、滚动记忆、修改数量、长按放大和导入确认。它们属于浏览器自动化，
    **不等同于实体 iPhone 或 H717 全链路实测**。
- 区域切换：真实 Tropical 包中 MEOWTCHI（Tropical, #4096）→ Glacier WOLFTCHI（#4118）/ Forest HORHOTCHI（#4074）；
  设置页当前区域、当前 Tama File、图鉴对应条目标记、field DNA/Cell 清空、反向切回、自动备份和游戏重启均已验证。
- 视觉预览：真实 ROM、Chromium 中验证本地角色解码、17 个真实颜色色块
  （16 色 + 原色）、修改前/后预览联动和图鉴缩略图；离线刷新后仍可解码。
- 界面：Chromium 桌面/Phone 尺寸验证蓝猫外壳、猫耳、侧爪、屏幕框、爪子/爱心按钮、右侧旋钮、
  当前存档卡片和蓝黄修改器主题；A/B/C、旋钮、手势缩放、音频与模拟器启动均回归通过；PWA 图标已随 v12 更新。
- iPhone Duo 折叠态：修改器/设置等弹窗的右上角关闭按钮可能被右侧状态胶囊遮挡；v13 将手机宽度下的关闭按钮
  移到标题左侧，并给弹窗标题/底部操作区加 safe-area inset，桌面布局仍保持右侧关闭。
- 右侧旋钮（尤其长按连续旋转）：v14 把左右/中键触控目标增大到 44/46 px、把旋钮从手机右边缘向内移、
  给 A/B/C 与旋钮增加按下视觉状态，并补齐旋钮区域的 touch-action/长按菜单抑制；长按连续旋转改由
  模拟器 Worker 自行定时，Web 主线程在首帧/画布上传时卡顿也不会吞掉长按重复；音频上下文提前预热。
- PWA/Service Worker：
  - 在 Chromium 中用 503 导航响应和真正离线模式验证回退；
  - 旧版本（v4）曾在临时隧道关闭、Cloudflare 返回 HTTP 530 时把 530 错误页
    当作导航结果，导致主屏幕 PWA 离线重开失败；
  - v5 起改为对“网络异常或任何非成功导航响应”都回退缓存；V9.1 当前缓存版本为 v27；
    此修复在 Chromium 中验证过，临时隧道对应的旧 PWA 无法自更新，需要在最终
    HTTPS 部署地址重新安装后复测。

## 当前限制

- 仅 H717/SNC73410 固件。不支持 Capybara 的 My Lab 模式或桌面端全部功能。
- 物理机测试覆盖 Tropical（gen3）。其他版本家族按同一套已验证布局实现，但尚未
  逐台测试；Neon 尤其请先备份。
- 4× 目标速度受设备 CPU 限制，实际可达速度以设置里的滚动实测为准。
- 原始 ROM 导入要求正好 16 MiB；H717 包支持到 32 MiB。
- HTTP 局域网在 iOS 27 上会禁用 JIT（见上）；这不是可通过页面脚本绕过的限制。
- 修改器不改变商店/价格/买旗标，不安装 Paramix/ParaLab 设备菜单固件 hook，
  不提供持续无限金币/自动照顾；它提供存档级金币/道具/宠物/状态/进度修改和外观重建补丁。
- 预览完全从用户自己的 ROM 解码，不在仓库或 Service Worker 中保存游戏素材。
  V9 ROM 中 Land/Water/Sky 使用原版共享地图数据（读取前校验共享组边界），
  Sakura 至 Future City 是 V2 系重制而非独立官方美术；其 512×512 图集里未使用
  的填充帧不属于游戏画面，网页只展示实际的 128×128 地形。动作是单姿势组而不是
  带时长的原版动画。详见 V9.1 报告。
- V9 成长预测基于当前存档的固化规则，不能预测外部成长事件还要多久触发；
  本轮没有做数小时自然成长或实体 iPhone/iPad 的真机回归。
- 六区域切换、Neon 高级图鉴/任务/Cell、Past Tama ghost 记录创建/删除尚未实现。
- 本应用是 PWA，不是原生应用；iOS 主屏幕 Web App 与 Safari 存储隔离是系统行为。

## 目录结构

```text
web/                      可直接部署的静态 PWA（含已构建的 web/pkg）
wasm/                     wasm-bindgen 封装和构建配置
vendor/capybara/          精简后的 Capybara 模拟器源码（GPL-3.0-only）
vendor/capybara/ports/h717/core/
                            H717/SNC73410 端口、H717 包/存档和本项目的修改
LICENSE                    GPL-3.0 全文
THIRD_PARTY_NOTICES.md     第三方归属和许可说明
docs/MODIFIER.md           修改器实现/限制与功能矩阵
docs/V9.1-REPORT.md        V9.1 范围、测试、限制与回退
docs/V10-CAPACITY.md       V10 容量只读分析（未实施）
docs/analysis/             最新 Paramix Studio / ParaLab 技术分析报告
tools/build-wasm.sh        重新构建 wasm
.github/workflows/pages.yml GitHub Pages 部署工作流
```

## 从源码构建

需要 Rust、`wasm32-unknown-unknown` 和 `wasm-pack`：

```bash
rustup target add wasm32-unknown-unknown
cargo install wasm-pack
./tools/build-wasm.sh
```

构建会直接写入 `web/pkg/`。`web/pkg` 已包含构建产物，因此 GitHub Pages 工作流
不需要在 CI 中重新编译。修改了 `web/` 中任何缓存资源或重新构建 wasm 后，请提升
`web/sw.js` 的 `VERSION`，否则已安装的 PWA 仍会使用旧 Service Worker 缓存。

Capybara 来源、提交号和精简范围见
[vendor/capybara/VENDORED.md](vendor/capybara/VENDORED.md)。

## 部署到 GitHub Pages

1. 把本仓库推送到 GitHub（建议公开仓库；GPL 要求提供对应源码）。
2. 在仓库 **Settings → Pages** 中把 Source 设为 **GitHub Actions**。
3. 推送到 `main`（或手动运行 “Deploy PWA to GitHub Pages” 工作流）。
4. 工作流只上传 `web/` 目录，站点自动获得 HTTPS。
5. 最终在实体 iPhone 上用部署后的 HTTPS 地址重新安装一次 PWA，并复测离线启动。

GitHub Pages 站点不包含 `wasm/`、`vendor/` 或测试数据；仓库本身提供 GPL 对应源码。
不要把开发工作目录里的 `test/`、`test-profile/`、`test-private/`、`desktop-home/`
或任何 ROM、存档、设备密钥发布出去。

## 许可与归属

本项目以 **GNU GPL v3.0 only** 发布，完整许可见 [LICENSE](LICENSE)。

- **Capybara**（infinition/capybara，GPL-3.0-only）：CPU/外设模拟器核心和
  H717 端口。来源提交 `071802bf754fc0440b7aa0769201f152852f89fa`。
- **Tama Paradise Modifier**（GPL-3.0-or-later）：已验证的存档设置页布局、
  CRC、版本/家族识别、金币/道具偏移和道具目录扫描。本项目的 `web/modifier.js`
  是其 JavaScript 移植。
- **Paramix Studio**（mameise/Paramix-Studio，1.7.8，commit
  `8f7c6a61a9eedf2d5f9b7ceba197385dd153255f`，GPL-3.0-or-later）：存档
  角色/Tama File 页扫描、设备菜单与六区域/商店 ROM 级能力分析；本项目只移植
  已验证的存档字段和独立外观重建补丁，并参考 ParamixCore 的精灵/打包解码
  行为实现本地 ROM 图像读取，不安装其设备菜单。完整报告见
  `docs/analysis/Paramix-Studio.md`。
- **ParaLab**（x43x61x69/ParaLab，0.3.37，commit
  `e1b3e447f8885df759acb65d354033b1351e89b8`，GPL-3.0-or-later）：最新
  Save Editor 的完整存档字段模型、Tama File/任务/Cell、角色表/文本表解析与
  54 字节外观重建补丁。`web/modifier.js`、`web/worker.js` 中新增的高级字段
  移植自 ParaLab；完整报告见 `docs/analysis/ParaLab.md`。
- **TamaParaGenerator v2**（iceomort/tamaparageneratorv2，2026-12-22，commit
  `11275185`）：此前在线角色预览的数据来源，并在本次本地解码中作为角色
  合成/偏移的对照验证参考；现在运行时不加载它的素材，不分发角色图片。
  来源：<https://github.com/iceomort/tamaparageneratorv2>。
- `wasm-bindgen`（MIT/Apache-2.0）、`console_error_panic_hook`（MIT）、
  `serde`（MIT/Apache-2.0）。

详细第三方声明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
本项目为社区粉丝工具，不包含任何游戏 ROM、固件、存档或设备密钥。
