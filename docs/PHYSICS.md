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
| 纤维弯曲模态 1（拱形） | `k = 195`、`c = 6.2`、惯性增益 0.95、下垂 `0.075·L/(1+6.5·tension)`、屈曲 `0.14·L·max(0,−strain)`、夹紧 `±0.30·L` |
| 纤维弯曲模态 2（S 形） | `k2 = 420`、`c2 = 7.6`、端部剪切增益 0.62、夹紧 `±0.16·L` |
| 流动高亮 / 丝带 | 20 段丝带；流动包局部鼓包 `×1.62`（σ = 0.075）、高亮 `aPulse`（最多 2 个/纤维） |

原生测试：`cargo test --offline -p goo-core`（或 `npm run test:core`）共 14 项，覆盖落地稳定、桁架承重、受拉断链、桥接管触发流动、撤回、浮空浮力、游离粘粘回牵、流体池可见性与守恒、预览预测，以及本轮新增的 `jelly_shapes_stay_plump_under_load_and_impact`（负载与冲击下形变奇异值始终落在饱满脸区间、长宽比 ≤ 1.26）、`link_wobble_responds_to_motion_and_rings_down`（拱形模态被运动激励、静置后阻尼收敛）和 `link_second_bend_mode_rings_down`（S 形模态被端部剪切激励、阻尼收敛且不越界）。

## 4. 参考论文与开源项目

- M. Macklin, M. Müller, N. Chentanez. *XPBD: Position-Based Simulation of Compliant Constrained Dynamics.* MIG 2016.
  <https://matthias-research.github.io/pages/publications/XPBD.pdf>
- M. Müller, B. Heidelberger, M. Hennix, J. Ratcliff. *Meshless Deformations Based on Shape Matching.* SIGGRAPH 2005.
  <https://matthias-research.github.io/pages/publications/meshlessDeformations.pdf>
- S. Clavet, P. Beaudoin, P. Poulin. *Particle-based Viscoelastic Fluid Simulation.* SCA 2005, pp. 219–228.
  <https://doi.org/10.1145/1073368.1073400>
- *World of Goo*（2D Boy, 2008）— 玩法与美术气质来源：<https://2dboy.com/>
- *OpenGOO* — 开源 World of Goo 克隆（Qt 5 + Box2D），用于对照建造、流体管道与关卡玩法：
  <https://github.com/Mandarancio/OpenGOO> · <https://mandarancio.github.io/OpenGOO/>