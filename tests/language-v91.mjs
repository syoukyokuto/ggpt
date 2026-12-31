// Unit tests for the V9.1 Japanese label table and dynamic rules.
// This test does not need a ROM, a browser, or any game data.
import assert from 'node:assert/strict';
import { v91Labels, v91DynamicLabel } from '../web/language-v91.js';

const signNames = {
  '白羊 / Aries': '牡羊座 / Aries', '金牛 / Taurus': 'おうし座 / Taurus',
  '双子 / Gemini': 'ふたご座 / Gemini', '巨蟹 / Cancer': 'かに座 / Cancer',
  '狮子 / Leo': 'しし座 / Leo', '处女 / Virgo': 'おとめ座 / Virgo',
  '天秤 / Libra': 'てんびん座 / Libra', '天蝎 / Scorpio': 'さそり座 / Scorpio',
  '射手 / Sagittarius': 'いて座 / Sagittarius', '摩羯 / Capricorn': 'やぎ座 / Capricorn',
  '水瓶 / Aquarius': 'みずがめ座 / Aquarius', '双鱼 / Pisces': 'うお座 / Pisces',
};
const helpers = {
  translated: (text) => v91Labels[text] || text,
  signName: (text) => signNames[text] || text,
};
helpers.deep = (text) => v91Labels[text] || v91DynamicLabel(text, helpers) || text;

for (const source of [
  '角色 #4200 不在当前 ROM 的角色目录中',
  '年龄 1000 超出 0–999',
  '外层 CRC32 通过 · 18 个寄存器 · 22 个 Flash 页 · 88.3 KB',
  '存活 #4200（ARIES） · 阶段 5 · 年龄 6 · 饱食 4/6 · 幸福 16/20 · 清洁 3/3。',
  '已找到可应用路线：LEO（#4204） · 狮子座 / しし座。',
  '姿势 1/7 · 待机轮换 · ROM 动作 1（待机 1） · 4 个真实图层 · 已暂停 · 节奏 1×（本工具设定）',
  '已修改 2 项：年龄 6 → 7 天；饱腹度 4 → 5',
  '这是本机 ROM 的 128×128 原始像素静态放大，不会写入表单或存档。',
  '将金币从 1,210 改为 4,321。',
  '已撤销：金币',
  '将把当前存档恢复到“金币”之前的完整状态。',
  '6. Sakura · 完整地形图',
  '完整地形图（128×128）· Sakura。这是 V9 ROM 内重制地图的实际地形画面；五张重制图的 512×512 瓦片表只把这 128×128 区域用于游戏场景，其余帧是打包时生成的重复/占位数据，不属于游戏画面，也不是资源损坏。这里只显示地形层；宠物、天气、互动场景与 HUD 由游戏运行时叠加，因此这不是实机截图。所有像素只在本机内存中解码，不上传、不写入存档。',
]) {
  const translated = v91DynamicLabel(source, helpers);
  assert.ok(translated, `missing dynamic rule for ${source}`);
  assert.notEqual(translated, source, `rule did not change ${source}`);
  assert.doesNotMatch(translated, /[这个们为时说间图长门车东乐买卖对单应开关发变让无从机护记录历览级类总务线层势换动暂节设态宠爱页种样书习实还进运过达选择显现后]/,
    `translated text still looks Chinese: ${source} -> ${translated}`);
}
assert.equal(v91Labels['V9.1 修复与增强报告'], 'V9.1 修正・強化レポート');
assert.equal(v91Labels['恢复点'], '復元ポイント');
assert.equal(v91Labels['完整地形图'], '完全な地形マップ');
assert.equal(v91Labels['星座成长树 · V9'], '星座成長ツリー · V9');
assert.match(v91Labels['Land、Water、Sky 使用原版共享地图数据；读取前会校验共享数据组的边界，异常时不会显示不完整背景。'], /共有マップデータ/);
assert.ok(v91Labels['该区域在当前 ROM 中没有通过背景数据校验；仍可切换用于成长路线。']);
assert.equal(v91DynamicLabel('现在不是已知标签', helpers), null);
console.log('V9.1 Japanese label/dynamic-rule tests OK');
