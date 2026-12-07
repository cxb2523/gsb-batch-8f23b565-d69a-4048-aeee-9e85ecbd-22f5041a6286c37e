/* =====================================================================
   tools/selftest.js —— 春秋蝉回溯 × 召唤物 的本地验证样例（零依赖，Node 直接跑）
   用法：在仓库根目录执行
       node tools/selftest.js
   原理：用最小 DOM 桩把真实的 js/engine.js + manifest 里的全部角色/地图加载进来，
        然后直接构造 Fighter 状态做断言——跑的是游戏真实代码，不是另写的模型。
   覆盖：召唤物与本体回溯一视同仁（位置/血量/护盾/剩余寿命）；
        召唤物身份标记不变（不计入存活判定、随主人进化规则不动）；
        只剩被复活的召唤物仍判负；已退场/回溯后新生的召唤物不得凭空复活；
        方源自身按真实时间累积的成长不被回溯抹掉；普通对局与测试台路径判定一致。
   ===================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');

/* ---------- 1) 最小 DOM / Canvas 桩 ---------- */
function ctxStub(){
  return new Proxy({}, {
    get(t, k){
      if(k === 'measureText') return () => ({ width: 10 });
      if(k === 'canvas') return { width: 400, height: 600 };
      if(k === 'createLinearGradient' || k === 'createRadialGradient')
        return () => ({ addColorStop(){} });
      return () => {};
    },
    set(){ return true; },
  });
}
function elStub(){
  const el = {
    style:{}, value:'', textContent:'', innerHTML:'', checked:false, disabled:false,
    width:400, height:600, files:[],
    appendChild(){}, addEventListener(){}, removeEventListener(){},
    getContext(){ return ctxStub(); },
    classList:{ add(){}, remove(){} },
  };
  return el;
}
const els = {};
const doc = {
  querySelector(sel){ return els[sel] || (els[sel] = elStub()); },
  querySelectorAll(sel){
    // engine 启动时会给三个 .rep 按钮绑事件；给空数组也安全，这里返回桩数组
    if(sel === '.rep') return [elStub(), elStub(), elStub()];
    return [];
  },
  createElement(){ return elStub(); },
  addEventListener(){}, removeEventListener(){},
  documentElement:{ setAttribute(){} },
};

global.document = doc;
global.window = {};
function defineGlobal(name, value){
  try{ Object.defineProperty(global, name, { value, writable:true, configurable:true }); }
  catch(e){ global[name] = value; }
}
defineGlobal('localStorage', { getItem(){ return null; }, setItem(){}, removeItem(){} });
defineGlobal('navigator', { clipboard:{ writeText(){ return Promise.resolve(); } } });
global.requestAnimationFrame = () => 0;
global.cancelAnimationFrame = () => {};
global.confirm = () => false;
global.performance = { now(){ return 0; } };
global.setTimeout = () => 0;          // 结算卡延后执行：桩掉，保持同步可断言的测试

/* ---------- 2) 加载真实游戏代码 ---------- */
function load(rel){
  const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  vm.runInThisContext(src, { filename: rel });
}
load('js/emblems.js');
load('js/engine.js');
load('manifest.js');
const G = global.window.GAME;
for(const n of G.mechanics)  load('mechanics/' + n + '.js');
for(const n of G.maps)       load('maps/' + n + '.js');
for(const n of G.characters) load('characters/' + n + '.js');

/* ---------- 3) 小工具 ---------- */
let pass = 0, fail = 0;
const failures = [];
function ok(name, cond, extra){
  if(cond){ pass++; console.log('  PASS · ' + name); }
  else { fail++; failures.push(name); console.log('  FAIL · ' + name + (extra ? '  [' + extra + ']' : '')); }
}
function hero(id){ return ROSTER.find(c => c.id === id); }
function clearArena(){
  fighters = []; projectiles = []; swords = []; explosions = [];
  meteors = []; bullets = []; bolts = []; pendingSpawns = []; battleT = 0;
}
function mk(id, team, x, y){ return new Fighter(hero(id), team, x, y); }
// 构造一条快照：live 表示快照时该单位是活的还是已经死了
function snapOf(u, live){
  return { u, x:u.x, y:u.y,
           hp: live ? (u.maxHp || u.hp) : 0,
           shield: u.shield, summonLife: u.summonLife };
}

/* =====================================================================
   断言组 A：召唤物与本体一视同仁地恢复位置/血量/护盾/剩余寿命
   ===================================================================== */
console.log('\nA. 回溯恢复：召唤物 = 本体（位置/血量/护盾/剩余寿命）');
(function testParity(){
  clearArena();
  const fy = mk('fangyuan', 'L', 100, 100);           // 本体（春秋蝉持有者）
  const minion = new Fighter(MINION, 'L', 200, 200);   // 召唤物（真实模板）
  registerSummon(minion, fy, 'temporary');
  minion.summonLife = 8;
  const minionMax = minion.maxHp;
  const fyMax = fy.maxHp;
  fighters = [fy, minion];

  battleT = 0;
  fy.sk.hist = [{ t: 0, list: [ snapOf(fy, true), snapOf(minion, true) ] }];

  battleT = 5;                                        // depth[0] = 5 秒，刚好够回溯
  fy.hp = 40;          minion.hp = 10;
  fy.x = 130; fy.y = 140;      minion.x = 250; minion.y = 260;
  minion.shield = 20;  minion.summonLife = 3;

  const r = cicadaRewind(fy, fy.c.skill);
  ok('回溯成功返回 ok', !!(r && r.ok));
  ok('本体位置回到快照 (100,100)', Math.round(fy.x) === 100 && Math.round(fy.y) === 100,
     fy.x + ',' + fy.y);
  ok('召唤物位置回到快照 (200,200)', Math.round(minion.x) === 200 && Math.round(minion.y) === 200,
     minion.x + ',' + minion.y);
  ok('本体血量恢复到快照值', Math.round(fy.hp) === Math.round(fyMax), fy.hp);
  ok('召唤物血量恢复到快照值', Math.round(minion.hp) === Math.round(minionMax), minion.hp);
  ok('本体护盾恢复到快照值(0)', fy.shield === 0, fy.shield);
  ok('召唤物护盾恢复到快照值(0)', minion.shield === 0, minion.shield);
  ok('召唤物剩余寿命一并倒流(回 8s)', Math.round(minion.summonLife) === 8, minion.summonLife);
  ok('召唤物身份标记不变(isSummon)', minion.isSummon === true);
  ok('召唤物主人引用仍在', minion.summonOf === fy);
})();

/* =====================================================================
   断言组 B：召唤物复活后仍不计入存活判定
   ===================================================================== */
console.log('\nB. 身份标记：被复活的召唤物仍不计入存活判定');
(function testIdentity(){
  clearArena();
  const fy = mk('fangyuan', 'L', 100, 100);
  const minion = new Fighter(MINION, 'L', 200, 200);
  registerSummon(minion, fy, 'temporary');
  minion.summonLife = 8;
  fighters = [fy, minion];
  battleT = 5;

  fy.hp = 0;                       // 本体阵亡
  minion.hp = minion.maxHp;        // 召唤物活着
  ok('本体已死 + 召唤物活着 → 该方不算存活', teamAlive('L') === false);
  ok('单位本身 alive() 仍为真（能继续作战）', minion.alive() === true);
  ok('isSummon 标记未被回溯改写', minion.isSummon === true);
})();

/* =====================================================================
   断言组 C：回溯后只剩被复活的召唤物 → 仍判该方失败
   ===================================================================== */
console.log('\nC. 只剩召唤物被复活时，团灭挽救不算成功');
(function testSummonOnlyWipe(){
  clearArena();
  const fy = mk('fangyuan', 'L', 100, 100);
  const minion = new Fighter(MINION, 'L', 200, 200);
  registerSummon(minion, fy, 'temporary');
  const enemy = mk('jishi', 'R', 300, 300);
  fighters = [fy, minion, enemy];
  battleT = 0;
  // 快照时刻：本体早已阵亡（hp 0），召唤物还活着。
  // 现状：本体仍阵亡，召唤物在这之后被打死 → 回溯只能拉回召唤物。
  fy.sk.hist = [{ t: 0, list: [ snapOf(fy, true), snapOf(minion, true) ] }];
  const fySnap = fy.sk.hist[0].list[0];
  fySnap.hp = 0;                    // 覆盖：快照里本体就是死的
  battleT = 5;
  fy.hp = 0; minion.hp = 0;

  const rescued = tryWipeRescue('L');
  ok('只救回召唤物 → 团灭挽救失败', rescued === false);
  ok('召唤物确实被回溯救活了（parity 生效）', minion.alive() === true && minion.hp > 0);
  ok('但该方仍不算存活', teamAlive('L') === false);
  const st = settleSurvival(false);
  ok('统一存活判定：左方 lAlive=false', st.lAlive === false);

  // 正式结算路径 checkEnd 也必须判负（running 置 false）
  teams.L = ['fangyuan']; teams.R = ['jishi'];
  running = true; lastWinSide = null;
  checkEnd();
  ok('普通对局路径：判负并停战', running === false);
})();

/* =====================================================================
   断言组 D：本体被救回 → 团灭挽救成功（对照 C）
   ===================================================================== */
console.log('\nD. 本体被回溯救回时，比赛继续');
(function testBodyRescue(){
  clearArena();
  const fy = mk('fangyuan', 'L', 100, 100);
  const enemy = mk('jishi', 'R', 300, 300);
  fighters = [fy, enemy];
  battleT = 0;
  fy.sk.hist = [{ t: 0, list: [ snapOf(fy, true) ] }];   // 快照里本体活着
  battleT = 5;
  fy.hp = 0;                                            // 现在被打死

  const rescued = tryWipeRescue('L');
  ok('本体被救回 → 挽救成功', rescued === true);
  ok('本体复活后 alive', fy.alive() === true);
  ok('该方重新拥有可计存活的本体', teamAlive('L') === true);

  teams.L = ['fangyuan']; teams.R = ['jishi'];
  running = true; lastWinSide = null;
  checkEnd();
  ok('普通对局路径：比赛继续（running 仍为 true）', running === true);
})();

/* =====================================================================
   断言组 E：已永久退场（寿命到期）的召唤物不得被凭空复活
   ===================================================================== */
console.log('\nE. 已退场的召唤物不被回溯复活');
(function testGoneSummon(){
  clearArena();
  const fy = mk('fangyuan', 'L', 100, 100);
  const minion = new Fighter(MINION, 'L', 200, 200);
  registerSummon(minion, fy, 'temporary');
  minion.summonLife = 0.5;
  fighters = [fy, minion];

  battleT = 0;
  const snap = snapOf(minion, true);                   // 快照里它曾满血在场
  expireSummon(minion, 1);                             // 寿命到期 → 永久退场 isGone
  ok('寿命到期后 isGone=true', minion.isGone === true);
  ok('寿命到期后已阵亡', minion.alive() === false);

  battleT = 5;
  const revived = applyRewindSnapshot(minion, snap, 0);
  ok('回溯不复活已退场召唤物', revived === false && minion.alive() === false, 'hp=' + minion.hp);
  ok('isGone 仍为真（不会二次复活）', minion.isGone === true);
})();

/* =====================================================================
   断言组 F：回溯后新生成 / 快照时尚未出生的召唤物，不被拉回
   ===================================================================== */
console.log('\nF. 快照之后才出生的召唤物，不被回溯到出生前坐标');
(function testBornAfterSnap(){
  clearArena();
  const fy = mk('fangyuan', 'L', 100, 100);
  const minion = new Fighter(MINION, 'L', 200, 200);
  registerSummon(minion, fy, 'temporary');             // spawnT = battleT = 0
  fighters = [fy, minion];
  minion.spawnT = 4;                                   // 模拟：它是在 t=4 才召唤出来的
  const snap = { u:minion, x:50, y:50, hp:minion.maxHp, shield:0, summonLife:8 };
  battleT = 6;

  const applied = applyRewindSnapshot(minion, snap, 2);  // 快照时刻 t=2，早于出生
  ok('出生晚于快照 → 不回溯（不凭空复活到坐标 50,50）',
     applied === false && Math.round(minion.x) === 200 && Math.round(minion.y) === 200,
     minion.x + ',' + minion.y);
})();

/* =====================================================================
   断言组 G：方源自身按真实时间累积的成长不被回溯抹掉
   ===================================================================== */
console.log('\nG. 方源成长以真实时间累积，回溯不倒退');
(function testGrowth(){
  clearArena();
  const fy = mk('fangyuan', 'L', 100, 100);
  fighters = [fy];
  battleT = 5;
  // 先跑一次 tick 让成长量按 battleT 生效
  SKILLS.chronoCicada.tick(fy, 0, fy.c.skill);
  const maxHpBefore = fy.maxHp, dmgBefore = fy.dmgMult, speedBefore = fy.speed;

  fy.sk.hist = [{ t: 0, list: [ snapOf(fy, true) ] }];
  fy.hp = 10;
  const r = cicadaRewind(fy, fy.c.skill);
  ok('回溯执行成功', !!(r && r.ok));
  ok('生命上限不因回溯回退', fy.maxHp === maxHpBefore, fy.maxHp + ' vs ' + maxHpBefore);
  ok('伤害倍率不因回溯回退', fy.dmgMult === dmgBefore, fy.dmgMult + ' vs ' + dmgBefore);
  ok('速度不因回溯回退', fy.speed === speedBefore);
  ok('血量被倒流到快照值(≤当前上限)', fy.hp <= fy.maxHp && fy.hp > 10);

  // 真实时间继续走 → 成长继续
  battleT = 8;
  SKILLS.chronoCicada.tick(fy, 0, fy.c.skill);
  ok('回溯后继续按真实时间变强', fy.maxHp > maxHpBefore, fy.maxHp + ' > ' + maxHpBefore);
})();

/* =====================================================================
   断言组 H：三条路径一致 —— 测试台(runHeadlessMatch) 也走统一存活判定；
   普通对局(checkEnd) 与测试台对同一状态给出相同胜负倾向。
   ===================================================================== */
console.log('\nH. 普通对局 / 锦标赛(checkEnd) 与 测试台(runHeadlessMatch) 判定一致');
(function testPaths(){
  applyMap(MAPS[0]);                                   // 需要 W/H 初始化
  // H1：把同一个"只剩召唤物"的状态分别交给 checkEnd 与 headless 使用的 settleSurvival
  clearArena();
  const fy = mk('fangyuan', 'L', 100, 100);
  const minion = new Fighter(MINION, 'L', 200, 200);
  registerSummon(minion, fy, 'temporary');
  const enemy = mk('jishi', 'R', 300, 300);
  fighters = [fy, minion, enemy];
  battleT = 5;
  fy.hp = 0; minion.hp = minion.maxHp;                 // 本体死、召唤物活
  const st = settleSurvival(false);                    // 测试台每步用的是这个
  ok('测试台判定：召唤物不算存活（lAlive=false）', st.lAlive === false && st.rAlive === true);
  teams.L = ['fangyuan']; teams.R = ['jishi'];
  running = true; lastWinSide = null;
  checkEnd();                                          // 普通对局结算
  ok('普通对局判定：同样停战判负', running === false);

  // H2：种子随机下跑一场真实 1v1（方源 vs 秦牧），结果稳定且不崩溃/不死循环
  const seed = (s => () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648)(12345);
  const realRandom = Math.random;
  const runOnce = () => {
    Math.random = seed;
    const w = runHeadlessMatch('fangyuan', 'qinmu', 1);
    return w;
  };
  let w1, w2;
  try { w1 = runOnce(); Math.random = seed; w2 = runOnce(); }
  finally { Math.random = realRandom; }
  ok('测试台路径可正常结束（有结果）', w1 === 'fangyuan' || w1 === 'qinmu' || w1 === 'draw', String(w1));
  ok('相同随机种子 → 相同结果（判定确定、无残留状态）', w1 === w2, w1 + ' vs ' + w2);

  // H3：无召唤物的普通 1v1 也走同一套结算，结果合法
  Math.random = seed;
  try { const w3 = runHeadlessMatch('shiyu', 'jishi', 1);
    ok('时宇(召唤) vs 基石 测试台结果合法', w3 === 'shiyu' || w3 === 'jishi' || w3 === 'draw', String(w3)); }
  finally { Math.random = realRandom; }
})();

/* =====================================================================
   断言组 I：回溯消耗次数正确（含"未自动施放就阵亡、靠 onWipe 救回"的边界）
   ===================================================================== */
console.log('\nI. 回溯次数计数正确（uses 未初始化时不产生 NaN）');
(function testUses(){
  clearArena();
  const fy = mk('fangyuan', 'L', 100, 100);
  fighters = [fy];
  battleT = 0;
  fy.sk.hist = [{ t: 0, list: [ snapOf(fy, true) ] }];
  battleT = 5;
  fy.hp = 0;
  const r = cicadaRewind(fy, fy.c.skill);               // uses 原先 undefined
  ok('回溯成功', !!(r && r.ok));
  ok('uses 记为整数 1（非 NaN）', fy.sk.uses === 1, String(fy.sk.uses));
  ok('本体被救回', fy.alive() === true);
  // 再用一次，应走到深度 4，uses=2
  fy.sk.hist = [{ t: 5, list: [ snapOf(fy, true) ] }];
  battleT = 9;
  const r2 = cicadaRewind(fy, fy.c.skill);
  ok('第二次回溯成功且 uses=2', !!(r2 && r2.ok) && fy.sk.uses === 2, String(fy.sk.uses));
  // 五次用尽后永久失效
  fy.sk.uses = fy.c.skill.depths.length;
  fy.sk.hist = [{ t: 9, list: [ snapOf(fy, true) ] }];
  battleT = 12;
  ok('用尽后回溯返回 null（永久失效）', cicadaRewind(fy, fy.c.skill) === null);
})();

/* ---------- 汇总 ---------- */
console.log('\n========================================');
console.log('  通过 ' + pass + ' 项，失败 ' + fail + ' 项');
if(fail) console.log('  失败项：' + failures.join(' | '));
console.log('========================================');
process.exit(fail ? 1 : 0);
