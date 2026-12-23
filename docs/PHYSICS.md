# GOOFLOW 物理与流体内核说明

本文档对应 `crates/goo-core/src/sim.rs`（软体网络）与 `crates/goo-core/src/fluid.rs`（黏液流体）。
所有数值都直接在 Rust 里以 CPU 计算，编译为 WebAssembly；JavaScript / Three.js 只负责输入、渲染与音频。

## 1. 软体网络（XPBD + 局部形状匹配）

- **质点模型**：每颗粘粘、每个锚点都是带半径的二维质点；自由粘粘质量 1.0、半径 0.42，浮空粘粘质量 0.55、半径 0.47。
- **距离约束（XPBD）**：每根纤维是带柔度的距离约束，约束函数 \(C = \lVert p_b - p_a \rVert - L_0\)，按 Macklin 等 (2016) 的 XPBD 形式在子步内做 Gauss–Seidel 迭代：
  \[
  \Delta\lambda = \frac{-C - \tilde\alpha\,\lambda}{w_a + w_b + \tilde\alpha},\qquad \tilde\alpha = \alpha / h^2
  \]
  每帧 4 个子步，每个子步 8 次迭代；运行时通过 `set_compliance(0.0002)` 取很硬的纤维，静态伸长约为 0.003/根。
- **局部 2×2 变形梯度（防扁片 / 保体积）**：每颗已搭建的粘粘用局部形状匹配（Müller 等 2005）从自身与邻居的相对位移恢复协方差
  \(C = \sum_i w_i (p_i - c)(p_i^0 - c^0)^T\)，先做极分解 \(A = C\,F_0^{-1}\) 并沿旋转 \(\theta = \operatorname{atan2}(a_{10}-a_{01},\,a_{00}+a_{11})\) 投影为对称阵再对角化，对奇异值做夹紧：
  \(s_1 \in [0.85, 1.15]\)、\(s_2 \in [0.85, 1.15]\)；当邻域共线（链、单连接、两锚点桥）导致 `iso = 4·det(C)/tr(C)²` 偏低时，弱轴按保体积公式
  \(s_2^{puff} = 1 - 0.42\,(s_1 - 1)\) 鼓胀（权重 `(1-iso)·0.92`），并硬约束长宽比 \(\max(s_1,s_2)/\min(s_1,s_2) \le 1.24\)，再叠加呼吸脉动 `1 + 0.014·sin(3.1t + phase)`。
  这样单连接悬垂、受力桥和落地冲击下粘粘始终圆润，不会塌成扁片。
- **挤压-拉伸弹簧**：自由粘粘带一个受接触冲量激发的阻尼谐振子（`kv = 132`、`cv = 12.5`，浮空粘粘 `80 / 10`），挤压量夹紧在 `[-0.15, 0.17]`；自由 / 被抓取状态下形变同样受奇异值区间 `[0.83, 1.17]` 与长宽比 ≤ 1.26 的硬约束，落地只会短暂压扁并立刻回弹。
- **纤维双模态横向弯曲（粘弹性）**：每根纤维除轴向 XPBD 长度约束外，还带两个垂直于弦的横向位移振子（初始均为 0），法向取 \(\hat n = (-d_y, d_x)/\lVert d\rVert\)。
  - **模态 1（拱形，形状函数 \(\sin\pi u\)）**：每个子步取弦中点横向加速度相对上一帧的增量做惯性激励（增益 0.95，夹紧 ±6）；平衡位置为重力下垂 + 受压屈曲
    \[
    b_{eq} = -\frac{0.075\,L}{1 + 6.5\,\text{tension}}\,\hat n_y \;+\; 0.14\,L\,\max(0,-\text{strain})\,\sigma_{buck},\qquad \sigma_{buck}=\operatorname{sign}\sin(5.3\,\text{phase})
    \]
    即拉紧时变直、松弛时垂成悬链状弧线，受压时向相位决定的固定一侧鼓成软拱；积分阻尼振子 \(\ddot b = k(b_{eq}-b) - c\dot b\)（`k = 195`、`c = 6.2`），夹紧 `±0.30·L`。
  - **模态 2（S 形，形状函数 \(\sin 2\pi u\)）**：两端沿法向的相对速度 `end_dv = (v_a − v_b)·n̂` 的逐帧增量驱动（增益 0.62，夹紧 ±8），积分更高频的阻尼振子 \(\ddot b_2 = -k_2 b_2 - c_2 \dot b_2\)（`k2 = 420`、`c2 = 7.6`），夹紧 `±0.16·L`。
  - 两者在 `flow > 0.04` 时分别叠加 `sin(11t + 1.7·phase)·flow·1.8·dt` 与 `sin(9t + 2.3·phase)·flow·1.5·dt` 的流动微扰。数值经 `link_view[11]`（bend）与 `link_view[15]`（bend2）导出（原 λ 槽位 JS 未消费，已复用）。
  - 渲染层（`links.js`，20 段丝带）按 `bend·sin πu + 0.92·bend2·sin 2πu` 弯曲中线、由弯曲切线求法线，叠加流动行波、中段细腰 / 两端 meniscus 喇叭口、应变拉伸变细 / 压缩变粗、蠕动凸起与热量抖动；再根据流动包坐标把粘粘正挤过的那一段局部鼓包到 1.62× 并在片元里打亮（`aPulse`），配合圆柱凝胶剖面着色器（高光条、暗腹、下缘反光、内部飘动噪声、软晕）形成「流动的糖浆丝」观感。
- **风致纤维摆动**：每帧在弯曲振子更新前取实时风速 \(\mathbf{w}\)（基准风 + 阵风）并记 \(w = \lVert\mathbf{w}\rVert\)。对法向 \(\hat n\) 投影 \(w_n = \mathbf{w}\cdot\hat n\)：
  - **稳态风压弓起**直接加进模态 1 的平衡位置：
    \[
    b_{eq} = -\frac{0.075\,L}{1+6.5\,\text{tension}}\,\hat n_y + 0.14\,L\,\max(0,-\text{strain})\,\sigma_{buck} + \operatorname{clamp}\!\big(0.022\,L\,w_n,\ \pm 0.11\,L\big)
    \]
    所以静风时纤维不受影响，稳定侧风会把弦吹成迎风弓形（幅度线性随风速增长、上限 11% 弦长）。
  - **阵风颤动**：当 \(w > 0.02\) 时，以两个不可通约频率驱动两个模态：\(\text{flutter} = 0.62\sin(6.1t + 1.9\,\text{phase}) + 0.38\sin(10.7t + 3.1\,\text{phase})\)，`bend_v += flutter · w · 1.55 · dt`；模态 2 同步叠加 `bend2_v += sin(7.9t + 2.3·phase) · w · 0.62 · dt`。两者叠加后整张桥在风中呈轻微起伏（振幅 ∝ 风速），且每根纤维相位不同、不会整齐划一。
- **上升气流（Updraft）**：每关可声明若干椭圆气流柱 `{x, y, rx, ry, strength, phase}`（WASM API `add_updraft(x, y, rx, ry, strength)`，重置时清空）。在每个子步中对免费与已搭建节点计算归一化距离平方
  \(r^2 = ((p_x-c_x)/r_x)^2 + ((p_y-c_y)/r_y)^2\)，当 \(r^2<1\) 时令 \(f = (1-r^2)^2\)，则
  \[
  a_y \mathrel{+}= \text{strength}\cdot \text{gain}\cdot f,\qquad a_x \mathrel{+}= 0.075\,\text{strength}\cdot \text{gain}\cdot f\,\sin(1.9t + 2.3\,\text{phase} + \phi_{up})
  \]
  其中 \(\text{gain} = 0.72\)（已搭建）× \(1.12\)（浮空时），重力 \(g = 15.5\)。关卡强度取 13.0–13.5：普通自由粘粘只受 \(g - 13 \approx 2\) 的残余向下加速度（减重约 84%，近乎悬停、缓慢下沉），浮空粘粘受 \(13 \times 1.12 = 14.6\) 托举（自身本就净升空，因此被明显吹上去）；而**已搭建结构只承受 72% 的托举**（\(0.72 \times 13 \approx 9.4\)，减重约 60%），表现为「变轻、下沉变慢」，不会把桥凭空吹飞。横向正弦项让柱内物体左右轻轻打旋。导出视图 `updraft_view`（每项 6 floats：`x, y, rx, ry, strength, phase`，`updrafts_ptr() / updrafts_count()`）供渲染层绘制光带与余烬。
- **移动锚点（Mover）**：`set_anchor_swing(anchor_idx, pivot_x, pivot_y, amp, period, phase)` 让锚点绕支点做钟摆运动：\(\theta = \text{amp}\cdot\sin(2\pi t/\text{period} + \text{phase})\)，位置为初始相对支点向量旋转 \(\theta\)；`set_anchor_patrol(anchor_idx, x0, y0, x1, y1, period, phase)` 让锚点在两点间做余弦缓动滑行：\(k = \tfrac12 - \tfrac12\cos(2\pi t/\text{period} + \text{phase})\)，\(p = (1-k)p_0 + k p_1\)。`update_movers(dt)` 在每帧 `time += dt` 后执行，把锚点设为 `pos = p, prev = 旧位置, vel = (p − 旧位置)/dt, home = p`——速度直接注入约束求解，因此已连接结构会被动量带着一起摆 / 一起升降；渲染层的锚点光环每帧从 `node_view` 读位置跟随。
- **吞包鼓胀（jiggle）**：已搭建节点带一对状态 `(jiggle, jiggle_v)`。`update_shapes` 里统计每颗节点上相邻纤维的流量之和 `flow_load`，已搭建节点积分
  \[
  \ddot j = 150\,(0.085\cdot\text{flow\_load} - j) - 9.5\,\dot j,\qquad j \in [-0.05,\,0.10]
  \]
  并折进呼吸缩放 \(\text{breathe} = 1 + 0.014\sin(3.1t+\text{phase}) + j\)（之后仍受奇异值夹紧 `[0.84, 1.17]` 与长宽比 ≤ 1.24 约束，不会变扁）；物理冲击（`impact > 0.002`）时 `jiggle_v += impact·34`（夹紧 ±2.2）；非已搭建节点每帧 `jiggle *= exp(−8dt)`。效果是流动包经过时粘粘像被噎了一下似的鼓胀回弹，让「流动」在结构上也能看见。
- **自由浮空粘粘的软边界**：视口边界不再硬截断——自由浮空粘粘越过「云顶」`bounds_max.y − 1.15` 后受到向下的软顶力
  \[
  a_y \mathrel{-}= 2.6\,g\cdot \operatorname{clamp}\!\Big(\frac{y - (y_{\max}-1.15)}{0.9},\,0,\,1.4\Big)
  \]
  越过左右边界各 1.0 单位后受线性软墙 \(a_x = \mp 16\,(x - x_{wall})\)，所以它们会悬停在云顶附近（约 y ≈ 6.3）而不是飘出画面。
- **受热断链**：纤维在应变持续超过约 46% 时累积热量，热量 ≥ 0.85 或应变 > 1.65 即断裂；失去全部连接的粘粘回退为自由粘粘。
- **管道吸附（docking）**：已搭建的粘粘进入吸管半径范围后被吸住并固定（`eff_inv_mass` 返回 0，跳过外力与接触投影），因此单边连接的粘粘也能把桥锁在管口。
- **流动网络**：从源锚点出发沿存活纤维做 BFS 最短路；桥接触到管道且存在通路时，自由粘粘被捕获为 `packet`，沿最短路依次滑向管道（对应纤维高亮 `flow`），到达后 `collected += 1`。发射数量封顶为 `required - collected`，界面永远显示整数完成度。
- **其他玩法力**：浮空粘粘抵消重力并保留净升力；风场按关卡的基准风 + 阵风叠加；右键 / B 的吹气是局部径向斥力；黏液池上方的喷口会持续补充可见粒子；掉出危险线（深渊 / 酸液）的粘粘回收到入口。
- **入口牵引**：偏离入口水平范围过远的自由粘粘会被水平速度伺服牵回，避免滚出盆地后横穿画面，同时不影响自由落体。

## 2. CPU 黏液流体（Clavet 双密度松弛）

实现遵循 Clavet、Beaudoin 与 Poulin (2005) 的粒子黏弹性流体方案（`fluid.rs`）：

- 核函数 \(W(q)=(1-q)^2\)，近密度核 \(W_n(q)=(1-q)^3\)，\(q = r/h\)，\(h = 0.66\)。
- 压力 \(P = k(\rho - \rho_0)\)，近压 \(P_n = k_{near}\rho_n\)；位移修正
  \[
  \Delta p = \Delta t^2\left[\tfrac12(P_i+P_j)W'(q) + \tfrac12(P_{ni}+P_{nj})W_n'(q)\right]\hat r
  \]
  \(k = 58,\ k_{near} = 26\)，初始池生成后按实际堆积标定静止密度 \(\rho_0 \approx 3.2\)。
- 径向黏性 \((\sigma u + \beta u^2)\hat r\)（\(\sigma = 30,\ \beta = 2.4\)）与 XSPH 速度扩散共同维持黏聚、拉丝、飞溅的“粘粘”质感。
- 每帧 2 个子步，最多 512 个粒子，纯 CPU 计算；JS 只读取粒子坐标交给 WebGL 场渲染（metaball 场 + 屏幕空间合成）。
- 流体会被地形、酸液线、吹气与爆炸飞溅（断链 / 管道排气）共同驱动，并支撑画面左下角的黏液池与管道喷溅。

## 3. 调参与测试

| 项目 | 数值 |
| --- | --- |
| 固定时间步 | 1/60 s，4 子步 × 8 次迭代 |
| 运行柔度 `compliance` | 0.0002（`GooWorld::set_compliance` 下限保护） |
| 纤维静态阻尼 `link_damp` | 0.11 |
| 已搭建节点积分阻尼 / 速度恢复阻尼 | 0.9 / 0.35 |
| 自由粘粘水平牵引阈值 | 入口范围外 0.9；速度 3.6–7.0 |
| 浮空粘粘升力 | \(3g\)（抵消重力后净升力 \(2g\)），自由态阻尼 4.2 |
| 流动包速度 | 4.2（关卡可调），发射间隔 0.30 s |
| 流体 | Clavet 2005，2 子步，512 粒子上限 |
| 已搭建形变奇异值带 / 长宽比上限 | `[0.85, 1.15]` / 1.24（弱轴保体积鼓胀 `s2 = 1 − 0.42(s1−1)`） |
| 自由 / 抓取形变奇异值带 / 长宽比上限 | `[0.83, 1.17]` / 1.26 |
| 自由挤压弹簧 `kv / cv` · 挤压范围 | 132 / 12.5（浮空 80 / 10）· `[-0.15, 0.17]` |
| 纤维弯曲模态 1（拱形） | `k = 195`、`c = 6.2`、惯性增益 0.95、下垂 `0.075·L/(1+6.5·tension)`、屈曲 `0.14·L·max(0,−strain)`、风压弓起 `clamp(0.022·L·w·n̂, ±0.11·L)`、夹紧 `±0.30·L` |
| 纤维弯曲模态 2（S 形） | `k2 = 420`、`c2 = 7.6`、端部剪切增益 0.62、夹紧 `±0.16·L` |
| 纤维风致颤动（`w > 0.02`） | 模态 1 `flutter·w·1.55·dt`（`0.62 sin(6.1t+1.9φ) + 0.38 sin(10.7t+3.1φ)`）；模态 2 `sin(7.9t+2.3φ)·w·0.62·dt` |
| 上升气流 | \(f=(1-r^2)^2\)，净力 `strength·gain·f`；`gain = 0.72`（已搭建）/ `1.0`（自由）× `1.12`（浮空）；横向打旋 `0.075·strength·gain·f`；视图 6 floats/列 |
| 移动锚点 | 摆动 θ = amp·sin(2πt/T + φ)；升降 k = ½ − ½cos(2πt/T + φ)；速度以 `(p − p_old)/dt` 注入物理 |
| 吞包鼓胀 `jiggle` | `j̈ = 150(0.085·flow_load − j) − 9.5·j̇`，范围 `[-0.05, 0.10]`；冲击 `jiggle_v += impact·34`（±2.2）；衰减 `exp(−8dt)` |
| 自由浮空软边界 | 云顶 `y_max − 1.15` 以上 `a_y −= 2.6g·clamp(over, 0, 1.4)`；左右各 1.0 外 `a_x = ∓16·Δx` |
| 流动高亮 / 丝带 | 20 段丝带；流动包局部鼓包 `×1.62`（σ = 0.075）、高亮 `aPulse`（最多 2 个/纤维） |

原生测试：`cargo test --offline -p goo-core`（或 `npm run test:core`）共 **19 项**，覆盖落地稳定、桁架承重、受拉断链、桥接管触发流动、撤回、浮空浮力、游离粘粘回牵、流体池可见性与守恒、预览预测，以及：
- `jelly_shapes_stay_plump_under_load_and_impact`（负载与冲击下形变奇异值始终落在饱满脸区间、长宽比 ≤ 1.26）
- `link_wobble_responds_to_motion_and_rings_down`（拱形模态被运动激励、静置后阻尼收敛）
- `link_second_bend_mode_rings_down`（S 形模态被端部剪切激励、阻尼收敛且不越界）
- `wind_bows_and_flutters_links`（风法向分量使纤维稳态弓起、大风时持续颤动且静风静止）
- `flowing_packets_make_built_goo_jiggle`（流动包让已搭建粘粘鼓胀且始终夹紧在安全范围）
- `updraft_lifts_free_goo_and_lightens_built_span`（自由粘粘在气流柱内上升、已搭建 V 形支架被显著托轻）
- `swinging_anchor_carries_built_goo`（摆动锚点带着已搭建结构同摆、升降锚点按行程滑动且不断链）
- `flow_packets_travel_from_source_toward_pipe`（流动包渲染位置沿 BFS 路径方向 `nodes[seg] → nodes[seg+1]` 插值：在真实搭建产生的「`link.a` = 新粘粘」反向存储下仍从源锚点单调驶向吸管）

**流动包定向（`packet_position`）**：BFS 返回的 `nodes` 按 `源 → 管` 排列，`edges[k]` 连接 `nodes[k]` 与 `nodes[k+1]`，但 `Link` 的存储顺序是任意的（`add_link(id, support)` 总是把新粘粘记为 `l.a`）。因此渲染位置必须用 `p.nodes[seg]` / `p.nodes[seg + 1]` 取端点，再以 `t ∈ [0,1]` 沿路径方向插值并叠加垂直于路径的摆动 `0.13·sin(πt)·sin(phase + 6.5t + 1.7·distance)`；若直接按 `l.a → l.b` 插值，粘团会在每根纤维上倒着爬。`links.js` 侧用流动包逐帧位移在弦上的投影投票，平滑得到每根纤维的带符号流向 `flowSgn`，并写入 `aStyle.z`，使着色器里的流动光波 `sin(11·u·flowSgn − 9.5t)`、蠕动凸起 `sin(9·u·flowSgn − 8.5t)`、内部糖浆纹理漂移与顶点上的行波全部顺着真实流动方向推进。

## 4. 地形与视觉程序化（`src/render/terrain.js`、`links.js`、`blobs.js`）

全部美术由 GLSL 实时生成，无贴图素材：

- **岩壁** `makeRockMaterial`：fbm 噪声扭结的页岩层理条带（`sin((0.42x + 1.55y)·3.1 + warp·2.4)`）+ 色块切面 facet + 大裂隙 / 发丝裂纹两套裂纹网 + 深部脉动矿脉（`uAccent·vein·veinPulse`）+ 底部暗部 + 侧光扫掠；顶缘 `smoothstep(0.07, 0)` 湿润高光描边。
- **苔藓盖**：噪声厚度帽 + 由 `vnoise(x·4.3)·vnoise(x·13.0)` 控制的悬挂苔藓滴帘（最厚处下探 0.4 单位），内部叠加缓慢闪烁的荧光微点（`pow(noise, 7)`）。
- **草叶 / 种穗**（实例化）：顶点着色器按实时风向量 `uWind` 弯曲——`kick = uWind.x·0.105·gust + uWind.y·0.03`、`bend = aLean·t² + (sway·0.22 + kick)·t²`，`gust` 为沿 x 传播的行进阵风；约 26% 为带种穗的芦苇（顶点鼓出穗头、片元发光）；陡坡不长草、锚点 0.52 内留空。
- **垂藤**：浮空岛底面折线采样 2–7 条，4 段软摆（`sin(uTime·1.35 + aPhase + t·2.6)` 两级摆动 + 风偏置），末端脉动发光种珠。
- **上升气流柱**：椭圆 quad 上的上升丝带（4 条随 `sin(7y − 1.4t)` 摆动的暖色车道 + 沿 y 上滚的断点 `dash`，NormalBlending 保证在亮天空上也清晰）+ 64 颗竖向拉长余烬（`fract(aPhase + t·aSpeed)` 上升、椭圆轮廓收束两端）。
- **纤维渲染** `links.js`：20 段丝带，`bend·sin πu + 0.92·bend2·sin 2πu` 弯曲中线，凝胶剖面着色器（高光条、暗腹、下缘反光、内部噪声、软晕）+ 流动局部鼓包 `aPulse`。
- **粘粘渲染** `blobs.js`：按节点 F（含 jiggle 呼吸）实时形变，实例化圆润绘制 + 光晕/锚点环。锚点环每帧从 `node_view` 同步位置，跟随摆动 / 升降锚点。

## 5. 参考论文与开源项目

- M. Macklin, M. Müller, N. Chentanez. *XPBD: Position-Based Simulation of Compliant Constrained Dynamics.* MIG 2016.
  <https://matthias-research.github.io/pages/publications/XPBD.pdf>
- M. Müller, B. Heidelberger, M. Hennix, J. Ratcliff. *Meshless Deformations Based on Shape Matching.* SIGGRAPH 2005.
  <https://matthias-research.github.io/pages/publications/meshlessDeformations.pdf>
- S. Clavet, P. Beaudoin, P. Poulin. *Particle-based Viscoelastic Fluid Simulation.* SCA 2005, pp. 219–228.
  <https://doi.org/10.1145/1073368.1073400>
- *World of Goo*（2D Boy, 2008）— 玩法与美术气质来源：<https://2dboy.com/>
- *OpenGOO* — 开源 World of Goo 克隆（Qt 5 + Box2D），用于对照建造、流体管道与关卡玩法：
  <https://github.com/Mandarancio/OpenGOO> · <https://mandarancio.github.io/OpenGOO/>