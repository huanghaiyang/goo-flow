# GOOFLOW · 粘粘世界

用 **Vite + Three.js + Rust/WASM + CPU 物理** 实现的 2D 软体物理游戏：拖拽粘粘搭桥、搭三角支架，把黏液池里的粘粘沿纤维送进吸管。**八座手工关卡**、三大新机制（上升气流 / 摆动锚点 / 升降梯锚点），全部美术与音效均由代码实时生成，无外部素材。

![Title](shots/01-title.png)

| 第一章 · 浅滩初醒 | 第二章 · 风蚀峡湾 |
| --- | --- |
| ![L1](shots/30-level1-flow.png) | ![L2](shots/30-level2-flow.png) |
| **第三章 · 浮空菌桥** | **第四章 · 潮汐沉箱** |
| ![L3](shots/30-level3-flow.png) | ![L4](shots/30-level4-flow.png) |
| **第五章 · 天穹之喉** | **第六章 · 暖流云阶** |
| ![L5](shots/30-level5-flow.png) | ![L6](shots/30-level6-flow.png) |
| **第七章 · 摆钟回廊** | **第八章 · 风暴之眼** |
| ![L7](shots/30-level7-flow.png) | ![L8](shots/30-level8-flow.png) |
| **关卡选择（8 座立体模型）** | |
| ![Levels](shots/21-levels.png) | |

## 快速开始

环境：Node 18+（已在 v22 验证）；如需重新编译 Rust 内核，另需 Rust stable + wasm32 目标 + wasm-bindgen-cli 0.2.130（仓库已附带预编译好的 `src/wasm/goo_core_bg.wasm`）。

```powershell
cd D:\sgames\goo-world
npm install                 # 首次
npm run dev                 # http://127.0.0.1:5185
# 或生产构建 + 预览：
npm run build
npm run preview             # http://127.0.0.1:4185
```

推荐使用 Edge / Chrome 桌面浏览器（鼠标 + 键盘）。

### 防白屏首屏

`index.html` 的 `<head>` 内联 16 条关键 CSS：深色底 `#060c14`、全屏径向渐变、`#boot-screen` 引导层、发光 logo、滑块进度条动画、淡出过渡、错误态、内置 `.hidden` 规则与 `prefers-reduced-motion` 降级；`<meta name="color-scheme" content="dark">` 让浏览器原生背景直接为深色。完整样式表不再阻塞渲染，改为非阻塞加载（`media="print"` + `onload` 切回 `all` 并写入 `data-loaded`），因此**网络再慢也不会白屏，也不会卡住首帧**。

- 纯 HTML + 内联 CSS 的最早一帧（禁用 JS、阻断外部 CSS 实测）：深色引导页 + 发光 GOOFLOW + 动画进度条，见 `shots/40-boot-css-delayed.png`。
- 外部 CSS 延迟 2.5 s 实测：内联规则生效、`body` 背景 `rgb(6, 12, 20)`、引导层 `display:flex; z-index:100` 覆盖全屏、`boot-slide` / `boot-glow` 动画运行中、HUD 保持 `display:none`；此时 `link.media` 仍为 `print`，`window.__gooflow.ready` 保持 `false`。
- 交班逻辑：`main.js` 的 `stylesReady` 会等完整样式表到达（`load` / `error`，4 s 超时兜底）后才置 `ready` 并淡出引导层，所以标题页第一次出现就是完整样式（`shots/41-title.png`），不会闪出未排版 DOM；若样式表缺失，引导层错误态也能凭内联 CSS 正常显示。

## 操作

| 输入 | 作用 |
| --- | --- |
| 鼠标左键按住粘粘并拖动 | 抓起粘粘；靠近已有结构 / 锚点时出现预览环与幽灵落点，松开即搭建并自动连到最近的至多两根纤维 |
| 鼠标右键按住（或按 `B` 切换） | 朝光标方向吹气，推开支架、吹散黏液粒子、改变浮空粘粘轨迹 |
| `Z` 或顶栏 ↶ | 撤回上一颗搭建的粘粘（回到入口） |
| `R` 或顶栏 ↻ | 重开当前关卡 |
| `P` / `Esc` | 暂停 / 继续 |
| `M` 或顶栏 ♪ | 静音（偏好写入 localStorage） |
| 顶栏 ⌂ | 返回标题（当前关卡进度保留） |

## 玩法规则

- 每关有一个**源锚点**（带亮环的发光圆盘）和若干**普通锚点**，右侧或上方有一根**吸管**。
- 从源锚点出发，只要已搭建的粘粘把通路接到吸管口，通路上的自由粘粘就会被吸入，沿最短纤维路径**流动**进吸管；回收数量达到 `required` 即过关。
- 每颗新粘粘会自动连向 `buildRange = 4.0` 内最近的 **至多两根**支撑（锚点或已搭建粘粘），因此「一颗同时够到两座锚点 / 两个支撑」可以锁成三角形或直接跳岛桥接。
- 纤维受拉会积热并最终绷断（断链后失去全部连接的粘粘回到自由态）；结构掉入深渊或酸液会损失。
- **浮空粘粘**（青色）抵消重力并带净升力，可当轻质浮标；它们也会汇入黏液流。自由浮空粘粘会被视口顶部的「软云顶」与两侧软墙留住，不会飘出画面。
- 粘粘进入吸管半径即被吸附固定（docking），所以单边挂在管口的桥也能稳定锁住。
- 太靠近入口盆地的自由粘粘不会被场景「吃掉」：滚出盆地边缘的散落粘粘会被水平速度伺服缓慢牵回入口区。

### 三种新机制（第六 ~ 八章）

- **上升气流（暖流柱）**：画面中的上升光带与上升余烬即气流范围（椭圆区域，边缘有柔和光圈）。范围内**自由粘粘**受到的向上加速度等于该柱强度（关卡为 13.0–13.5，相对重力 15.5 相当于**减重约 84%**）：普通自由粘粘会近乎悬停、缓慢下沉，浮空粘粘（额外 ×1.12）则被明显吹上去，可当作垂直电梯把散落粘粘抬到高处；**已搭建的支架**只承受 72% 的托举力（约减重 60%），表现为明显变轻、下沉变慢，跨距最大的那一段放进气流里更容易搭成。导出的 `updraft_view` 供渲染层绘制光带与余烬。
- **摆动锚点**：铜色锚点会沿圆弧来回摆动（`set_anchor_swing`，周期 3.8–4.4 s，幅度 ±0.28–0.30 rad）。已连上它的结构会被带着一起摇，摆动锚点以运动学速度注入物理，会把动量传给整座桥。
- **升降梯锚点**：中段锚点会像升降机一样在两点之间缓入缓出地滑行（`set_anchor_patrol`，行程 1.3 世界单位，周期 5.2 s），站在它上面的支架会随之上下。
- **风致纤维摆动**：所有关卡的风不再只吹散粒子与浮空粘粘——每一根凝胶纤维的**稳态弓起**与**双频阵风颤动**都与实时风速成正比，静风时几乎不可见，狂风时整张桥像水草一样轻微起伏（详见 `docs/PHYSICS.md`）。
- **吞包鼓胀**：流动的粘粘挤过已搭建粘粘时，后者会像被噎了一下似地鼓胀回弹（`jiggle`），让「流动」在结构上也能看见。

### 八座关卡

| # | 关卡 | 回收 | 入口粘粘 | 特色 |
| --- | --- | --- | --- | --- |
| 01 | 浅滩初醒 Shallows | 5 | 14 | 教学关：认识锚点、三角支架与吸管流动 |
| 02 | 风蚀峡湾 Gorge | 5 | 12 | 阵风横吹 + 浮岛跳点 |
| 03 | 浮空菌桥 Spore | 6 | 11 + 3 浮空 | 月夜浮空岛，浮空粘粘托举 |
| 04 | 潮汐沉箱 Cistern | 5 | 11 + 2 浮空 | 底部荧光酸液瞬间溶解结构 |
| 05 | 天穹之喉 Maw | 7 | 11 + 4 浮空 | 极光下最强横风，最后 3 段攀上云端吸管 |
| 06 | 暖流云阶 Updraft | 6 | 11 + 3 浮空 | 晨光峡谷中的上升气流柱：自由粘粘被托举、支架变轻 |
| 07 | 摆钟回廊 Cloister | 5 | 11 | 暮色铜紫回廊，两座钟摆锚点来回摇荡 + 侧风 |
| 08 | 风暴之眼 Tempest | 7 | 11 + 3 浮空 | 极光风暴 + 酸池：上升气流 + 升降梯锚点组合挑战 |

进度、最佳用时与回收数保存在浏览器 `localStorage`。

## 技术架构

```
index.html / src/style.css       HUD、标题、关卡选择（4×2 卡片自适应）、暂停/胜利弹窗（纯 DOM/CSS）
src/main.js                      Three.js Renderer / 正交相机 / 帧循环 / 调试句柄 window.__gooflow
src/game.js                      游戏流程、输入（拖拽/吹气/键盘）、事件→音效/粒子、advance() 快进、锚点环跟随
src/levels.js                    八关数据（岛屿地形、锚点/摆动/升降、吸管、风场、上升气流、酸液、八套调色板）
src/ui.js                        DOM HUD、提示卡、实时统计、胜利结算、关卡卡片
src/audio.js                     WebAudio 程序化音效（抓取/落下/搭建/流动/断链/胜利…，无音频文件）
src/render/                      Three.js 渲染：程序化背景/山脊/太阳/极光、地形（层理岩壁/苔藓滴帘/草叶/垂藤/
                                 上升气流光带）、粘粘(实例化 + F 变形)、纤维与流动包、吸管、粒子、GLSL 黏液场
src/wasm/                        wasm-bindgen 生成胶水 + 编译产物（125,820 bytes）
crates/goo-core/src/sim.rs       CPU 软体网络：XPBD 距离约束、局部 2×2 F 形状匹配（SVD 奇异值夹紧 + 弱轴保体积鼓胀
                                 + 长宽比约束）、纤维双模态弯曲振子 + 风致弓起/阵风颤动、吞包鼓胀 jiggle、挤压弹簧、
                                 热断链、吸管 docking、BFS 流动网络、浮空/风/吹气/酸液、上升气流、移动锚点、入口牵引、撤回栈
crates/goo-core/src/fluid.rs     CPU 黏液流体：Clavet 2005 双密度松弛 + 径向黏性 + XSPH，512 粒子
scripts/build-wasm.ps1           cargo build --release --target wasm32-unknown-unknown + wasm-bindgen
scripts/test-core.ps1            原生 Rust 单测（npm run test:core）
scripts/verify.mjs               Headless Edge 真实指针全流程验证 + 自适应建造规划器 + 机制探查 + 截图（npm run verify）
docs/PHYSICS.md                  公式、参数表、参考论文与开源项目链接
```

### 核心数据流

1. `main.js` 以固定 1/60 s 步长调用 `game.update(dt)`；`game.stepSim()` 调 WASM `GooWorld.step(dt)`，全部物理、碰撞、断链、BFS 流动、上升气流、移动锚点与流体都在 **Rust 编译出的 CPU wasm** 中完成。
2. JS 每帧从 WASM 线性内存读取视图：节点（16 floats：位置/速度/半径/状态/变体/变形梯度 F/应力/挤压/冲击/相位）、纤维（16 floats：端点/长度/应力/应变/热量/流量/相位/端点 id/bend/bend2）、流动包、上升气流列（6 floats：中心/半径/强度/相位）与事件；`clear_events()` 后分发给粒子、音效与 HUD。
3. 渲染层用这些数据驱动实例化粘粘（按 F + jiggle 实时变形）、随风摆动的发光纤维（流量高亮表示粘粘正在流过）、流动包拉丝轨迹、管道吸附光效；黏液流体走 GLSL 场渲染管线（`fluid.renderField` → 主场景 → `fluid.composite`）。

### 地形与美术（`src/render/terrain.js`，全程序化 GLSL）

- **岩壁**：页岩状层理（受 fbm 扭曲的正弦条带）+ 色块切面（posterised 噪声 facet）+ 大裂隙与发丝裂纹两套裂纹网 + 深处脉动发光矿脉 + 底部暗部衰减 + 侧光扫掠；顶缘做湿润高光描边。
- **苔藓盖**：噪声厚度的苔藓帽叠加悬挂苔藓滴帘（两道噪声相乘控制的尖锥垂滴）；苔藓内部有缓慢闪烁的荧光微点。
- **草叶**：InstancedBufferGeometry，每片草叶按实时风向量弯曲（顺风倾斜 + 行进阵风波纹 + 自身相位摇摆），约四分之一是带种穗的芦苇（顶点鼓出穗头 + 片元发光）；陡坡不长草，锚点附近留空。
- **垂藤**：浮空岛底部的悬垂藤蔓（每岛 2–7 条，4 段软摆），随风与时间摆动，末端有脉动发光种珠。
- **孢子**：110 颗漂浮微光粒子，随气流漂移并闪烁。
- **上升气流柱**：椭圆区域内的上行光带（4 条摆动上升的暖色丝带 + 流动断点）与 64 颗上升余烬（竖向拉长的柔和光斑，随气流上升、在两端收束），颜色由关卡调色板 `updraft / updraftGlow` 决定。

### 物理与流体

- **软体（圆润、不扁片）**：XPBD 距离约束（4 子步 × 8 次 Gauss–Seidel 迭代，运行柔度 `0.0002`）+ 局部 2×2 形状匹配变形梯度。已搭建粘粘对协方差做极分解并夹紧奇异值（`[0.85, 1.15]`），共线邻域（单连接悬垂、两锚点桥）弱轴按保体积公式鼓胀，长宽比硬约束 ≤ 1.24；自由/被抓取粘粘的挤压弹簧夹紧 `[-0.15, 0.17]`、形变区间 `[0.83, 1.17]`、长宽比 ≤ 1.26，落地冲击只产生短暂挤压并迅速回弹，任何状态下都不会塌成扁片。
- **凝胶纤维（流体感 + 风摆）**：每根纤维除轴向 XPBD 约束外带**两个横向弯曲模态**。模态 1（拱形 sin πu）：弦中点惯性滞后 + 受拉衰减的重力下垂 + 受压屈曲 + **稳态风压弓起** `clamp(0.022·L·(w·n̂), ±0.11·L)` + **双频阵风颤动**，阻尼振子（`k = 195`，`c = 6.2`）；模态 2（S 形 sin 2πu）：端部沿法向的相对滑动速度差驱动（`k = 420`，`c = 7.6`），同样叠加大风时的 `sin(7.9t)` 扭转颤动。渲染层（`links.js`，20 段丝带）按两模态弯曲中线、法线随切线旋转，中段细腰、两端 meniscus 喇叭口、受拉变细 / 受压变粗；并读取流动包坐标，在**粘粘正挤过的那一段做局部鼓包（×1.62）与内部亮点（`aPulse`）**，同时叠加流动行波、蠕动凸起与热量抖动。
- **流动**：从源锚点沿存活纤维 BFS 最短路；管道接触且连通时，自由粘粘变成 packet 沿路滑向管道（渲染为沿纤维的流量高亮 + 拉丝拖尾），到达即 `collected += 1`，发射量封顶为 `required`。流动包的渲染位置严格按**路径方向**（`nodes[seg] → nodes[seg+1]`）插值，不依赖纤维的存储顺序（新搭建的粘粘总是被存成 `link.a`，若按它插值会让粘团倒着爬）；纤维上的流动光波、蠕动凸起与内部糖浆纹理也会根据流动包速度方向自动对齐，始终朝吸管方向推进。流动包经过的已搭建粘粘会鼓胀蠕动（`jiggle` 阻尼振子）。
- **黏液流体**：Clavet 等 (2005) 双密度松弛（密度核 (1−q)²、近密度核 (1−q)³、静止密度按池内初始堆积标定）+ 径向黏性 + XSPH 速度扩散；支持吹气、断链飞溅、酸液线剔除与喷口补粒。

完整公式、参数与参考文献见 [docs/PHYSICS.md](docs/PHYSICS.md)。

## 验证与测试

```powershell
npm run test:core     # Rust 原生单测（19 项，约 0.5 s）
npm run verify        # 先 npm run build；headless Edge 全流程 + 截图到 shots/
```

- `npm run test:core`：19 项全部通过，除落地稳定、桁架承重、受拉断链、桥接管流动、撤回、浮空浮力、游离回牵、流体池、饱满脸形变、双模态弯曲振子外，本轮新增 `wind_bows_and_flutters_links`（风法向分量使纤维稳态弓起、大风时持续颤动而静风静止）、`flowing_packets_make_built_goo_jiggle`（流动包让已搭建粘粘鼓胀且夹紧在安全区间）、`updraft_lifts_free_goo_and_lightens_built_span`（自由粘粘在气流柱中上升、已搭建 V 形支架被明显托轻）、`swinging_anchor_carries_built_goo`（摆动锚点带着已搭建结构一起摆、升降锚点按行程滑动且不断链）、`flow_packets_travel_from_source_toward_pipe`（在「纤维存储顺序与路径方向相反」的真实搭建场景下，流动包从源锚点单调驶向吸管，不再倒流）。
- `npm run verify`：启动 `vite preview` 与 headless Edge（SwiftShader 软件 WebGL），用**真实鼠标事件**（move / down / move / up）逐关拖拽搭建，自适应规划器根据 WASM 内存里的实时节点/纤维图挑选「桥接未连通锚点 → 靠近吸管」的落点，并在每步后调用 `game.advance(0.55)` 快进物理（软件渲染帧率太低，不适合实时等待）。全流程校验：
  - 标题 → 开始 → **八关**依次通关（Next 按钮切换）→ 胜利面板（最后一关显示「旅程完成」且无下一关按钮）
  - 返回标题 → 关卡选择（8 张卡片、全部解锁、角标 8/8 已通关，卡片数动态取 `LEVELS.length`）
  - 暂停/继续、静音、右键吹气（流体确实被吹动 12 个粒子）
  - 机制探查：第 7 关两座摆动锚点实际位移 > 0.05、第 8 关升降锚点实际位移 > 0.1，第 6/8 关各存在 1 条上升气流柱
  - 全程 `lastError === null`，最终输出 `VERIFY OK`；各关通关时 `collected === required` 且 `broken === 0`。

最近一次全流程结果（本机，2026-12-23，第四轮：上升气流 / 摆动与升降锚点 / 风摆纤维 / 吞包鼓胀 / 地形美术重做版本）：

| 关卡 | 自动化搭建次数 | 回收 | 用时(模拟) | 断链 |
| --- | --- | --- | --- | --- |
| 01 浅滩初醒 | 5 | 5/5 | 12.0s | 0 |
| 02 风蚀峡湾 | 4 | 5/5 | 11.0s | 0 |
| 03 浮空菌桥 | 3 | 6/6 | 10.0s | 0 |
| 04 潮汐沉箱 | 3 | 5/5 | 9.9s | 0 |
| 05 天穹之喉 | 3 | 7/7 | 10.0s | 0 |
| 06 暖流云阶 | 4 | 6/6 | 10.6s | 0 |
| 07 摆钟回廊 | 4 | 5/5 | 10.7s | 0 |
| 08 风暴之眼 | 4 | 7/7 | 11.0s | 0 |

`shots/` 中的截图均由 `verify.mjs` 产出：`01-title.png`、`02-level1-start.png`、`30-levelN-flow.png`（N = 1…8，流动瞬间）、`10-levelN-end.png`、`11-levelN-win.png`（结算）、`20-title-after.png`、`21-levels.png`；另有首屏专项证据 `40-boot-css-delayed.png`（禁用 JS 且阻断外部 CSS 时的纯内联首屏）、`41-title.png`（全流程就绪后的标题页）、`42-l1-fresh.png`（新开局约 3 s，自由粘粘圆润无扁片）。

## 说明与已知边界

- 物理全部在单线程 CPU wasm 上跑（目标 60 Hz）；无 GPU 计算依赖。headless SwiftShader 下渲染帧率较低（约 12 fps），真实 GPU 浏览器不受此限。
- 适配桌面 16:9 及以上视口；窄屏有降级布局，但触屏手势未做专项验证。
- 存档仅为本机 `localStorage`（`gooflow.progress.v1`、`gooflow.muted.v1`），清除站点数据会重置进度。
- 音效由 WebAudio 实时合成，首次点击/按键后解锁音频上下文。

## 参考与致谢

- M. Macklin, M. Müller, N. Chentanez. *XPBD: Position-Based Simulation of Compliant Constrained Dynamics.* MIG 2016. <https://matthias-research.github.io/pages/publications/XPBD.pdf>
- M. Müller et al. *Meshless Deformations Based on Shape Matching.* SIGGRAPH 2005. <https://matthias-research.github.io/pages/publications/meshlessDeformations.pdf>
- S. Clavet, P. Beaudoin, P. Poulin. *Particle-based Viscoelastic Fluid Simulation.* SCA 2005, pp. 219–228. <https://doi.org/10.1145/1073368.1073400>
- *World of Goo*（2D Boy, 2008）— 玩法与美术气质来源：<https://2dboy.com/>
- *OpenGOO* — 开源 World of Goo 克隆（Qt 5 + Box2D），用于对照建造与流体管道玩法：<https://github.com/Mandarancio/OpenGOO> · <https://mandarancio.github.io/OpenGOO/>