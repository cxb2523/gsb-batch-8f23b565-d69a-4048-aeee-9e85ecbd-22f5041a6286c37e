# Crossy Road — 状态链修复与验收样例

本目录包含过马路游戏（`../main.js` + `../game-core.js`）的本地验收样例，覆盖任务要求的
三条路径：**正常行驶、撞击锁定、重开复位**。

## 背景：一条可靠的状态链

游戏的状态链现在集中在无 3D/DOM 依赖的 `../game-core.js` 中，`../main.js` 只负责
构建 WAMR3D/three 场景、把核心状态镜像到对象、绑定 DOM 输入：

| 环节 | 归属 | 不变量 |
| --- | --- | --- |
| 车辆生成 | `game-core.js` 的 `generateRows / generateCarLaneMetadata / …` | 车道方向、速度档（125/156/188）、每车道车辆数（car=3 / truck=2）、初始瓦片间距与原教程一致 |
| 车辆行驶 | `createCrossyGame().tick(dt) → advanceVehicles` | 边界 `(-8-2)*42=-420` 与 `(8+2)*42=420`；方向 `true` 向右、`false` 向左；先判越界再积分，越界下一帧回到对端 |
| 玩家步进 | `tick → startStep/updateLivePosition/completeStep` | 每跳 0.2s；`queue[0]` 为在途步；完成才提交 `row/tile`、加分、按 `row > rows.length-10` 追加 20 行 |
| 碰撞 | `tick → checkCollisions`（每帧、对全部行、用 `live` 动画坐标） | 玩家盒 15×15、车长 60、卡长 105、车宽 33 的 x/y 投影，与原 Box3 判定等价；动画途中即可判撞 |
| 撞击锁定 | `crash()` | `phase='over'`、清空队列与在途步、分数停在最后提交行；`enqueue` 在锁定后一律拒绝；`onCrash` 驱动结算面板 |
| 重开 | `reset()`（Retry 按钮与 `initializeGame` 调用） | 核心替换为全新 20 行数据；`main.js → buildMapViews()` 先 `map.clear()` 移除旧行组再重建；隐藏面板、归零分数/位置/朝向、`phase='playing'` |

关键修复点：

1. **重开旧车残留**：重开同时替换核心行数据（碰撞唯一数据源）并从场景图移除全部旧行组
   （`map.clear()`，WAMR3D 与 three 均会把旧节点 `parent` 置空）。旧车辆既不在
   `game.rows` 中，也不在场景中，不可能再触发碰撞。
2. **动画途中被撞仍走完加分**：碰撞改用玩家当前插值坐标并每帧全量检测；一旦重叠立即
   `crash()`，致命跳不提交、不加分，队列（含已排队的后续移动）全部作废，后续按键/按钮
   全部被 `enqueue` 的锁定守卫拒绝。
3. **重开解除锁定**：Retry 调用同一个 `reset()`，`phase` 恢复 `playing`，输入与碰撞链
   完全恢复，可再次游玩、再次被撞。

## 运行验收样例

### 1. Node 零依赖样例（主验收，推荐）

需要 Node ≥ 18（本机验证使用 Node 24），无需安装任何依赖、无需浏览器或构建引擎：

```sh
node examples/ports/crossy-road/acceptance/run.mjs
# 或在仓库根目录：
npm run test:crossy
```

输出按三条路径分组，共 100+ 条断言，末尾打印 `结果: N 通过, 0 失败`；有失败时进程
退出码为 1。样例使用确定性随机种子与手工构造的行场景（见 `scenarios.mjs`），直接驱动
与浏览器相同的 `game-core.js`，因此结果稳定可复现。

覆盖内容包括：

- **正常行驶（A1/A5/A6）**：两个方向的精确边界回绕分支、20 秒循环无 NaN/不堆叠、
  真实生成器产出的 35 辆车全部行驶、逐跳计分与 HUD 回调、多移动队列每 0.2s 只完成一步、
  前进到第 11 行自动 `addRows`（20→40，rowIndex 21..40）且**新增行车辆能在动画途中撞人**。
- **撞击锁定（A2）**：半程（progress=0.5）撞车后 `phase=over`、队列清空、在途步取消、
  分数冻结为撞击时行数（分别验证 0 分与已得 3 分两种情形）、锁定后四个方向键与
  300 个模拟帧均不能移动/加分、碰撞回调只触发一次、玩家坐标冻结在撞击点。
- **重开复位（A3/A4）**：`reset()` 后全新 20 行、行对象与旧数组完全不同、旧杀手车
  不可达、状态/分数/位置/队列全部归零、锁定解除且可再次入队、可再次撞击锁定。

### 2. 浏览器端到端样例（可选，验证真实页面/DOM/帧循环）

需要 Node ≥ 22（使用内置 WebSocket/fetch）与本机 Chrome 或 Edge；无需 `npm install`：

```sh
node examples/ports/crossy-road/acceptance/browser-check.mjs                # 默认 ?engine=three（CDN 加载 pinned three）
node examples/ports/crossy-road/acceptance/browser-check.mjs --engine=wamr3d # 需先 npm run build
# 或：
npm run test:crossy-browser
```

脚本会在本地起一个静态服务器（无需构建），自动查找本机 Chrome/Edge 并通过 CDP 驱动
真实的 `index.html` + `main.js`：等待出帧后，通过页面暴露的 `window.__crossy` 钩子装载
`scenarios.mjs` 中的确定性场景，再用**真实键盘事件和按钮点击**走完三条路径，并断言
DOM（`#score`、`#final-score`、`#result-container`）与场景图（`map.children`、旧行组
`parent === null`）。截图写入 `acceptance/results/`。

> 说明：在某些 Windows + 新版 Chrome（158+）环境中，`--remote-debugging-port` 会被
> Chrome 拒绝（即使使用全新 `--user-data-dir`）；脚本会自动探测并回退到可用的 Edge，
> 或依次尝试其他浏览器。找不到可用浏览器时以 SKIP 退出（0），Node 样例仍完整覆盖规则。
> `--engine=three` 需要能访问 cdnjs（与仓库既有 `examples/ports/check.mjs --three`
> 相同的参考路径）；`--engine=wamr3d` 使用仓库自带引擎构建产物 `dist/wamr3d`。

## 给人工验证的手动路径

1. 起服务：`npm run serve`（会先构建 WAMR3D）或任意静态服务器指向仓库根目录，打开
   `http://localhost:8080/examples/ports/crossy-road/index.html`。
2. 正常行驶：按方向键前进，观察车辆按各自车道方向/速度循环、出界后从对端出现；持续前进
   到第 11 行后会生成新行。
3. 撞击锁定：迎着车流前进，在跳行动画途中与车重叠 → 立即弹出 Game Over，`#final-score`
   等于撞击时分数；此后按方向键/点按钮玩家不动、分数不增。
4. 重开复位：点 **Retry** → 面板消失、分数归零、玩家回起点、场景中只剩新一局的车辆；
   旧车不再出现也不再碰撞；可继续游玩并再次被撞。
