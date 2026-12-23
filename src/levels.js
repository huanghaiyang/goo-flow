// Five handcrafted dioramas. Coordinates are world units: x in [-12, 12], y in [-6.75, 6.75].
// A 16:9 camera sees exactly 24 x 13.5 units; wider screens reveal more scenery on the sides.

export const BOUNDS = { minX: -12, minY: -6.75, maxX: 12, maxY: 6.75 };
export const DESIGN = { width: 24, height: 13.5 };

/** Construct the closed visual/collision polygon for an island (top polyline + generated underside). */
export function islandPolygon(isl) {
  const top = isl.top.map((p) => [p[0], p[1]]);
  const pts = top.map((p) => [p[0], p[1]]);
  const [xl, yl] = top[0];
  const [xr, yr] = top[top.length - 1];
  const style = isl.style ?? 'cliff';
  if (style === 'float') {
    const th = isl.thickness ?? 1.6;
    const w = Math.abs(xr - xl);
    const midx = (xl + xr) * 0.5;
    pts.push([xr - 0.05, yr - 0.14 * th]);
    pts.push([xr - Math.min(0.6, w * 0.08), yr - 0.5 * th]);
    pts.push([midx + w * 0.16, yr - 0.9 * th]);
    pts.push([midx + w * 0.02, yr - th]);
    pts.push([midx - w * 0.15, yr - 0.88 * th]);
    pts.push([xl + Math.min(0.6, w * 0.08), yl - 0.46 * th]);
    pts.push([xl + 0.05, yl - 0.14 * th]);
  } else {
    const depth = isl.depth ?? 10;
    pts.push([xr, yr - depth]);
    pts.push([xl, yl - depth]);
  }
  return pts;
}

/** Interpolated top-surface height at x (used for moss caps and aTop attribute). */
export function topYAt(top, x) {
  if (x <= top[0][0]) return top[0][1];
  if (x >= top[top.length - 1][0]) return top[top.length - 1][1];
  for (let i = 0; i < top.length - 1; i++) {
    const a = top[i];
    const b = top[i + 1];
    if (x >= a[0] && x <= b[0]) {
      const t = b[0] === a[0] ? 0 : (x - a[0]) / (b[0] - a[0]);
      return a[1] + (b[1] - a[1]) * t;
    }
  }
  return top[top.length - 1][1];
}

function goos(xs, ys) {
  const out = [];
  xs.forEach((row, r) => {
    const y = ys[r];
    row.forEach((x) => out.push({ x, y, floaty: false }));
  });
  return out;
}

function floaties(points) {
  return points.map(([x, y]) => ({ x, y, floaty: true }));
}

// ---------------------------------------------------------------------------------------------
// Palettes
// ---------------------------------------------------------------------------------------------

const P1 = {
  key: 'dawn',
  skyTop: '#102a43', skyMid: '#2b6472', skyLow: '#f0a868', horizon: '#ffe2a8',
  sun: '#fff2cc', sunGlow: '#ff9f5a', sunPos: [0.72, 0.74], sunSize: 0.105, horizonY: 0.42, sunRays: 1.0, starDensity: 0.35,
  cloud: '#ffd2ae', cloudDark: '#425d72', ridgeFar: '#5a7d80', ridgeMid: '#345861', ridgeNear: '#1b3440', fog: '#ffc58a',
  accent: '#ffe28a', moss: '#b6dd6f', mossGlow: '#f0ffb3', rockDark: '#13202c', rockMid: '#2b3b44', rockTop: '#557a55',
  bladeA: '#183a35', bladeB: '#7fae55', bladeGlow: '#e6ff9a',
  pipeBase: '#4a7778', pipeHi: '#c0e7d2', pipeDark: '#112a35', pipeGlow: '#93ffe3',
  goo: '#ffb347', gooHi: '#ffe6a6', gooDark: '#9c3d18', floaty: '#5fe1ff', floatyHi: '#d2f8ff', floatyDark: '#125d8a',
  fluid: '#ffb347', fluidDeep: '#8c3718', fluidHi: '#fff2c4', fluidEdge: '#ffe7a0', spark: '#ffe9a8', hudAccent: '#ffd277',
};

const P2 = {
  key: 'gorge',
  skyTop: '#173853', skyMid: '#397785', skyLow: '#efac5c', horizon: '#ffe8bc',
  sun: '#fff4d0', sunGlow: '#ffae42', sunPos: [0.67, 0.69], sunSize: 0.12, horizonY: 0.42, sunRays: 1.15, starDensity: 0.25,
  cloud: '#ffe3ba', cloudDark: '#48687b', ridgeFar: '#73938c', ridgeMid: '#3e646e', ridgeNear: '#1f3a46', fog: '#ffd196',
  accent: '#ffe08a', moss: '#c9d968', mossGlow: '#fff8ae', rockDark: '#1b2228', rockMid: '#353e3e', rockTop: '#6a7b47',
  bladeA: '#31452d', bladeB: '#a5b850', bladeGlow: '#fff59a',
  pipeBase: '#50726f', pipeHi: '#d8e7c2', pipeDark: '#182b2c', pipeGlow: '#ffe08f',
  goo: '#ffc052', gooHi: '#ffedb2', gooDark: '#a54718', floaty: '#69e3f2', floatyHi: '#d8fbff', floatyDark: '#17607f',
  fluid: '#d8dc68', fluidDeep: '#5f7121', fluidHi: '#fbffd0', fluidEdge: '#f4ffa8', spark: '#fff0b0', hudAccent: '#ffdc82',
};

const P3 = {
  key: 'twilight',
  skyTop: '#090d2c', skyMid: '#27235f', skyLow: '#6d4b9b', horizon: '#e7a1c5',
  sun: '#f7e9ff', sunGlow: '#b78bff', sunPos: [0.76, 0.77], sunSize: 0.17, horizonY: 0.42, sunRays: 0.55, starDensity: 1.35,
  auroraStrength: 0.32, aurora: '#7cf7e7',
  cloud: '#b99fdf', cloudDark: '#35316a', ridgeFar: '#4a467f', ridgeMid: '#2a2957', ridgeNear: '#151631', fog: '#ba95ff',
  accent: '#9ff8ef', moss: '#6ee7dd', mossGlow: '#d4fffa', rockDark: '#0e1027', rockMid: '#242143', rockTop: '#414273',
  bladeA: '#192a55', bladeB: '#5bd9d0', bladeGlow: '#ccfffa',
  pipeBase: '#4d518c', pipeHi: '#d3d6ff', pipeDark: '#151633', pipeGlow: '#86fff1',
  goo: '#ffbd58', gooHi: '#ffedb6', gooDark: '#9e421f', floaty: '#67ecff', floatyHi: '#dcfdff', floatyDark: '#1a5d9d',
  fluid: '#69e4e1', fluidDeep: '#1c5686', fluidHi: '#ddfffb', fluidEdge: '#b5ffff', spark: '#d6fff9', hudAccent: '#9ff8ef',
};

const P4 = {
  key: 'cistern',
  skyTop: '#04151b', skyMid: '#0d3439', skyLow: '#1b5447', horizon: '#d3c558',
  sun: '#f5efb5', sunGlow: '#d8e66c', sunPos: [0.24, 0.82], sunSize: 0.06, horizonY: 0.42, sunRays: 0.75, starDensity: 0.1,
  cloud: '#8fb58b', cloudDark: '#163d3d', ridgeFar: '#1a4745', ridgeMid: '#123534', ridgeNear: '#0a2224', fog: '#d8e07d',
  accent: '#e9ff85', moss: '#a8e25f', mossGlow: '#f3ffa4', rockDark: '#071316', rockMid: '#17332f', rockTop: '#2f5a43',
  bladeA: '#14382b', bladeB: '#7fbf4d', bladeGlow: '#edff92',
  pipeBase: '#576b55', pipeHi: '#e6efba', pipeDark: '#12201b', pipeGlow: '#e7ff82',
  goo: '#ffaf46', gooHi: '#ffe6a8', gooDark: '#9a3a1a', floaty: '#78f0ff', floatyHi: '#e0fcff', floatyDark: '#1a6388',
  fluid: '#b9ee66', fluidDeep: '#3e691b', fluidHi: '#f7ffd2', fluidEdge: '#e7ffa2', acid: '#c9ff4b', acidDeep: '#1c5927', acidHi: '#f6ffc4',
  spark: '#edff9a', hudAccent: '#e9ff85',
};

const P5 = {
  key: 'storm',
  skyTop: '#090720', skyMid: '#2a184d', skyLow: '#782a64', horizon: '#ff8a6b',
  sun: '#ffe8f4', sunGlow: '#ff5c9c', sunPos: [0.8, 0.8], sunSize: 0.085, horizonY: 0.42, sunRays: 0.85, starDensity: 1.25,
  auroraStrength: 0.85, aurora: '#ff6fbf',
  cloud: '#d68bc1', cloudDark: '#352355', ridgeFar: '#5c3977', ridgeMid: '#382251', ridgeNear: '#18112c', fog: '#ff80af',
  accent: '#ffd0e7', moss: '#ff7bc8', mossGlow: '#ffd6f1', rockDark: '#100c24', rockMid: '#2d2246', rockTop: '#513b6b',
  bladeA: '#2a1a48', bladeB: '#d55aa5', bladeGlow: '#ffd3ef',
  pipeBase: '#684a7e', pipeHi: '#ffe2f4', pipeDark: '#1b1233', pipeGlow: '#ff9edb',
  goo: '#ffb650', gooHi: '#ffebb4', gooDark: '#9b3c22', floaty: '#7be8ff', floatyHi: '#e2fdff', floatyDark: '#195b9d',
  fluid: '#ff809f', fluidDeep: '#77214c', fluidHi: '#ffe3ed', fluidEdge: '#ffc4d6', spark: '#ffd9e8', hudAccent: '#ffb6de',
};

const P6 = {
  key: 'meadow',
  skyTop: '#123a66', skyMid: '#2f7e9f', skyLow: '#8fd0c2', horizon: '#fdf3c4',
  sun: '#fffbe2', sunGlow: '#ffe08a', sunPos: [0.28, 0.72], sunSize: 0.10, horizonY: 0.42, sunRays: 0.95, starDensity: 0.05,
  cloud: '#f7fcff', cloudDark: '#5f8ba3', ridgeFar: '#7fada8', ridgeMid: '#4c8085', ridgeNear: '#24495a', fog: '#f3f7c9',
  accent: '#fff09a', moss: '#a6dd66', mossGlow: '#f2ffb8', rockDark: '#122029', rockMid: '#2a444e', rockTop: '#5b8a58',
  bladeA: '#1d4a37', bladeB: '#8ec457', bladeGlow: '#f2ffaa',
  pipeBase: '#4d7d7c', pipeHi: '#d8f3de', pipeDark: '#122d37', pipeGlow: '#9dffd8',
  goo: '#ffb347', gooHi: '#ffe7ab', gooDark: '#9c3d18', floaty: '#5fe1ff', floatyHi: '#d2f8ff', floatyDark: '#125d8a',
  fluid: '#ffb347', fluidDeep: '#8c3718', fluidHi: '#fff2c4', fluidEdge: '#ffe7a0', spark: '#fff3b8', hudAccent: '#ffe58a',
  updraft: '#f5a93c', updraftGlow: '#ffe08a',
};

const P7 = {
  key: 'pendulum',
  skyTop: '#17162f', skyMid: '#3c3159', skyLow: '#a3646a', horizon: '#ffd3a2',
  sun: '#fff1d2', sunGlow: '#ff9c6c', sunPos: [0.56, 0.68], sunSize: 0.115, horizonY: 0.42, sunRays: 1.05, starDensity: 0.9,
  cloud: '#eac4b6', cloudDark: '#4b3a5a', ridgeFar: '#6d5a7c', ridgeMid: '#403257', ridgeNear: '#1f1a33', fog: '#ffb88f',
  accent: '#ffdc8e', moss: '#e3c069', mossGlow: '#fff2b6', rockDark: '#141126', rockMid: '#312a49', rockTop: '#644f68',
  bladeA: '#2b2346', bladeB: '#d6a05f', bladeGlow: '#ffeab2',
  pipeBase: '#5d5284', pipeHi: '#f0e2ff', pipeDark: '#191533', pipeGlow: '#ffd38a',
  goo: '#ffb84d', gooHi: '#ffeab0', gooDark: '#9a3f1c', floaty: '#66e6ff', floatyHi: '#d8fcff', floatyDark: '#155c8c',
  fluid: '#ffb347', fluidDeep: '#87401d', fluidHi: '#fff0c2', fluidEdge: '#ffe3a0', spark: '#ffe9b4', hudAccent: '#ffdc8e',
  updraft: '#f09a4a', updraftGlow: '#ffd9a6',
};

const P8 = {
  key: 'tempest',
  skyTop: '#04111d', skyMid: '#0d2d42', skyLow: '#1c636a', horizon: '#b6efc6',
  sun: '#eafff4', sunGlow: '#63ffd0', sunPos: [0.74, 0.78], sunSize: 0.075, horizonY: 0.42, sunRays: 0.7, starDensity: 0.55,
  auroraStrength: 0.75, aurora: '#6fffd6',
  cloud: '#a5d9cf', cloudDark: '#173a49', ridgeFar: '#2b5d68', ridgeMid: '#173f4f', ridgeNear: '#0a222c', fog: '#9cf2d6',
  accent: '#b9ffdc', moss: '#84e6ab', mossGlow: '#dcfff0', rockDark: '#07141c', rockMid: '#17333c', rockTop: '#3d6e66',
  bladeA: '#103a37', bladeB: '#6fd7a8', bladeGlow: '#d5ffea',
  pipeBase: '#416d73', pipeHi: '#d6f5ec', pipeDark: '#0f262f', pipeGlow: '#8affd2',
  goo: '#ffb44e', gooHi: '#ffe8a9', gooDark: '#993d1c', floaty: '#7df3ff', floatyHi: '#e2feff', floatyDark: '#1a5f92',
  fluid: '#ffb45a', fluidDeep: '#8a3f1f', fluidHi: '#fff1c8', fluidEdge: '#ffe4a8', spark: '#d9fff0', hudAccent: '#b9ffdc',
  acid: '#7dffb8', acidDeep: '#12513f', acidHi: '#e6fff2',
  updraft: '#9dffe2', updraftGlow: '#f4fff9',
};

// ---------------------------------------------------------------------------------------------
// Levels
// ---------------------------------------------------------------------------------------------

export const LEVELS = [
  {
    id: 'shallows',
    number: '01',
    chapter: '第一章 · 泥沼初醒',
    title: '浅滩初醒',
    subtitle: 'Dawn at the Shallows',
    tagline: '把第一座会呼吸的桥，搭过晨雾。',
    hintTitle: '搭一座三角支架',
    hint: '拖拽浅滩里的琥珀粘粘，在发光锚点之间搭建三角支架。每颗新粘粘同时拉住两颗旧粘粘才稳。把支架搭到右侧吸管口，待命的粘粘就会沿着纤维流进管道。',
    objective: '回收 5 颗粘粘',
    palette: P1,
    gravity: 15.5,
    required: 5,
    buildRange: 4.0,
    packetSpeed: 4.2,
    emitInterval: 0.30,
    islands: [
      {
        top: [[-17, -0.9], [-13.6, -1.35], [-11.5, -1.7], [-10.6, -2.15], [-10.3, -2.95], [-5.4, -2.95], [-5.0, -2.3], [-4.55, -1.85], [-4.0, -1.95], [-3.7, -2.25]],
        depth: 11,
      },
      {
        top: [[4.4, -2.15], [5.0, -1.8], [5.45, -1.7], [6.1, -1.62], [7.0, -1.48], [8.4, -1.35], [10, -1.5], [11.6, -1.1], [14, -0.65], [17, -0.85]],
        depth: 11,
      },
      {
        top: [[6.4, -1.42], [6.55, -0.3], [6.75, 0.08], [7.15, 0.3], [7.55, 0.05], [7.75, -0.3], [7.95, -1.42]],
        style: 'float', thickness: 2.2,
      },
    ],
    anchors: [
      { x: -4.55, y: -1.3, source: true },
      { x: 5.45, y: -1.15 },
      { x: 7.15, y: 0.85 },
    ],
    freeGoos: goos(
      [
        [-9.6, -8.9, -8.2, -7.5, -6.8],
        [-9.3, -8.55, -7.8, -7.05, -6.3],
        [-8.9, -8.1, -7.3, -6.5],
      ],
      [-2.48, -1.68, -0.88],
    ),
    pipe: { x: 8.6, y: 3.15, r: 1.3, angle: 0.22 },
    pool: { minX: -9.8, maxX: -6.0, floorY: -2.95, rows: 3, spacing: 0.3, visRadius: 0.34, fluidCap: 230 },
    spouts: [{ x: -7.9, y: -0.95, interval: 1.25, vx: 0.04, vy: -0.35, radius: 0.26, startDelay: 0.7 }],
    hazard: { y: -5.6, enabled: true, type: 'void' },
    wind: { dir: [1, 0.02], base: 0.55, gust: 0.45, period: 6.0 },
    floraSeed: 11, rockSeed: 2.3,
    guide: [[-1.95, -0.55], [-2.15, 1.0], [0.4, 0.45], [0.95, 2.05], [3.4, 1.45], [3.55, -0.1], [5.55, 0.6], [6.25, 0.95], [8.05, 2.25]],
  },
  {
    id: 'gorge',
    number: '02',
    chapter: '第二章 · 长风试炼',
    title: '风蚀峡湾',
    subtitle: 'The Wind-carved Gorge',
    tagline: '风会摇动每一根纤维，三角形却不会轻易低头。',
    hintTitle: '借锚点跳岛',
    hint: '阵风会持续推晃支架。若一颗粘粘同时够到两座发光锚点，它就会把两座锚点锁成一体——先看距离，再落子。',
    objective: '回收 5 颗粘粘',
    palette: P2,
    gravity: 15.5,
    required: 5,
    buildRange: 4.0,
    packetSpeed: 4.2,
    emitInterval: 0.30,
    islands: [
      {
        top: [[-17, 0.2], [-14.5, -0.2], [-12.4, -0.6], [-11.4, -1.1], [-11.0, -2.0], [-7.0, -2.0], [-6.6, -1.1], [-6.0, -0.55], [-5.45, -0.42], [-4.9, -0.6], [-4.3, -1.2]],
        depth: 11,
      },
      { top: [[-2.45, -0.9], [-2.05, -0.12], [-1.6, 0.14], [-1.12, -0.02], [-0.72, -0.75]], style: 'float', thickness: 3.4 },
      { top: [[3.12, -0.95], [3.5, -0.1], [3.9, 0.12], [4.32, -0.06], [4.68, -0.9]], style: 'float', thickness: 2.6 },
      {
        top: [[7.3, -1.4], [7.9, -0.9], [8.45, -0.77], [9.2, -0.82], [10.3, -1.0], [11.5, -0.8], [14, -0.3], [17, -0.5]],
        depth: 11,
      },
      { top: [[9.5, -1.25], [9.75, -0.25], [10.15, 0.1], [10.55, -0.1], [10.8, -0.45], [11.05, -1.25]], style: 'float', thickness: 2.7 },
    ],
    anchors: [
      { x: -5.45, y: 0.13, source: true },
      { x: -1.6, y: 0.7 },
      { x: 3.9, y: 0.67 },
      { x: 8.45, y: -0.22 },
      { x: 10.15, y: 0.65 },
    ],
    freeGoos: goos(
      [
        [-10.5, -9.8, -9.1, -8.4, -7.7],
        [-10.1, -9.3, -8.5, -7.7],
        [-9.5, -8.7, -7.9],
      ],
      [-1.55, -0.78, -0.02],
    ),
    pipe: { x: 10.55, y: 3.15, r: 1.3, angle: 0.28 },
    pool: { minX: -10.6, maxX: -7.4, floorY: -2.0, rows: 3, spacing: 0.3, visRadius: 0.34, fluidCap: 220 },
    spouts: [{ x: -9.0, y: 0.48, interval: 1.35, vx: 0.06, vy: -0.35, radius: 0.26, startDelay: 0.8 }],
    hazard: { y: -5.4, enabled: true, type: 'void' },
    wind: { dir: [1, 0.04], base: 2.4, gust: 2.7, period: 4.2 },
    floraSeed: 23, rockSeed: 4.1,
    guide: [[-3.2, 1.35], [0.95, 1.25], [6.2, 0.95], [9.2, 1.3], [9.75, 2.35]],
  },
  {
    id: 'spore',
    number: '03',
    chapter: '第三章 · 月下浮桥',
    title: '浮空菌桥',
    subtitle: 'Bridge of Floating Spores',
    tagline: '有些粘粘不服从重力，它们带着微光向上飘。',
    hintTitle: '让浮空粘粘托住你',
    hint: '青色浮空粘粘会一直向上飘；把它们接进结构，可以托起沉重的琥珀粘粘。浮空粘粘也能汇入黏液流，只是会排在普通粘粘之后。',
    objective: '回收 6 颗粘粘',
    palette: P3,
    gravity: 15.5,
    required: 6,
    buildRange: 4.0,
    packetSpeed: 4.2,
    emitInterval: 0.30,
    islands: [
      {
        top: [[-17, 1.8], [-14.2, 1.5], [-12.6, 1.0], [-11.5, 0.25], [-10.9, -0.2], [-10.4, -0.9], [-6.8, -0.9], [-6.2, -0.3], [-5.7, 0.25], [-5.0, 0.5], [-4.2, 0.2]],
        style: 'float', thickness: 3.8,
      },
      { top: [[-0.85, 2.5], [-0.35, 2.82], [0.25, 2.8], [0.78, 2.48]], style: 'float', thickness: 1.35 },
      {
        top: [[6.25, 0.2], [6.9, 0.55], [7.35, 0.58], [8.3, 0.35], [9.2, 0.25], [10.2, 0.42], [11.4, 0.15], [13.5, -0.3], [16, -0.2]],
        style: 'float', thickness: 4.4,
      },
    ],
    anchors: [
      { x: -5.35, y: 0.96, source: true },
      { x: -0.05, y: 3.35 },
      { x: 7.2, y: 1.12 },
    ],
    freeGoos: [
      ...goos(
        [
          [-9.8, -9.05, -8.3, -7.55],
          [-9.4, -8.65, -7.9, -7.15],
          [-9.0, -8.25, -7.5],
        ],
        [-0.46, 0.32, 1.1],
      ),
      ...floaties([[-9.9, 3.5], [-8.5, 4.1], [-10.5, 4.7]]),
    ],
    pipe: { x: 8.9, y: 3.2, r: 1.3, angle: 0.32 },
    pool: { minX: -10.2, maxX: -7.0, floorY: -0.9, rows: 3, spacing: 0.3, visRadius: 0.34, fluidCap: 225 },
    spouts: [{ x: -8.6, y: 0.62, interval: 1.35, vx: 0.05, vy: -0.3, radius: 0.26, startDelay: 0.9 }],
    hazard: { y: -4.8, enabled: true, type: 'void' },
    wind: { dir: [0.25, 1], base: 0.5, gust: 0.8, period: 5.5 },
    floraSeed: 37, rockSeed: 7.4,
    guide: [[-3.3, 2.55], [2.35, 2.4], [5.0, 2.25], [4.1, 3.25], [8.2, 2.2]],
  },
  {
    id: 'cistern',
    number: '04',
    chapter: '第四章 · 酸雾深处',
    title: '潮汐沉箱',
    subtitle: 'The Tidal Cistern',
    tagline: '地底荧光酸池之上，每一寸下垂都要算清代价。',
    hintTitle: '别让支架垂进酸池',
    hint: '下方荧光酸池会瞬间溶解碰到它的结构。跨度大的地方加一颗上弦粘粘，把三角形撑起来；浮空粘粘可以帮你分担重量。',
    objective: '回收 5 颗粘粘',
    palette: P4,
    gravity: 15.5,
    required: 5,
    buildRange: 4.0,
    packetSpeed: 4.2,
    emitInterval: 0.30,
    islands: [
      {
        top: [[-17, 1.1], [-14.5, 0.9], [-12.8, 0.6], [-11.8, 0.1], [-11.2, -0.6], [-7.2, -0.6], [-6.7, 0.15], [-6.1, 0.7], [-5.4, 0.85], [-4.6, 0.55], [-3.8, 0.0]],
        depth: 9.8,
      },
      { top: [[-0.9, -0.75], [-0.45, 0.1], [0.15, 0.35], [0.7, 0.15], [1.1, -0.7]], style: 'float', thickness: 4.8 },
      {
        top: [[6.8, -1.2], [7.3, -0.4], [7.85, 0.15], [8.4, 0.3], [9.2, 0.25], [10.2, 0.55], [11.6, 0.4], [14, 0.9], [17, 0.7]],
        depth: 9.8,
      },
      { top: [[9.3, -0.2], [9.55, 0.95], [9.95, 1.3], [10.35, 1.1], [10.6, 0.65], [10.85, -0.2]], style: 'float', thickness: 2.7 },
    ],
    anchors: [
      { x: -5.7, y: 1.34, source: true },
      { x: 0.15, y: 0.9 },
      { x: 7.8, y: 0.82 },
      { x: 9.95, y: 1.85 },
    ],
    freeGoos: [
      ...goos(
        [
          [-9.8, -9.05, -8.3, -7.55],
          [-9.4, -8.65, -7.9, -7.15],
          [-9.0, -8.25, -7.5],
        ],
        [-0.16, 0.62, 1.4],
      ),
      ...floaties([[-9.3, 3.25], [-7.8, 3.95]]),
    ],
    pipe: { x: 10.35, y: 3.85, r: 1.35, angle: 0.36 },
    pool: { minX: -10.1, maxX: -7.1, floorY: -0.6, rows: 3, spacing: 0.3, visRadius: 0.34, fluidCap: 225 },
    spouts: [{ x: -8.7, y: 0.98, interval: 1.4, vx: 0.05, vy: -0.3, radius: 0.26, startDelay: 0.9 }],
    hazard: { y: -3.62, enabled: true, type: 'acid' },
    wind: { dir: [0.55, -0.05], base: 0.9, gust: 0.7, period: 5.0 },
    floraSeed: 53, rockSeed: 9.2,
    guide: [[-2.85, 1.55], [2.7, 1.55], [5.3, 0.95], [4.35, 2.2], [8.8, 2.1], [9.85, 3.3]],
  },
  {
    id: 'maw',
    number: '05',
    chapter: '第五章 · 天穹之喉',
    title: '天穹之喉',
    subtitle: 'Maw of the Sky',
    tagline: '穿过极光与横风，把最后一滴粘粘送上云端。',
    hintTitle: '浮空配重与横风',
    hint: '这一关的横风最强，跨度也最大。青色浮空粘粘会在高处提供升力；先用三角支架扎稳每一段，再一路攀上头顶的吸管。',
    objective: '回收 7 颗粘粘',
    palette: P5,
    gravity: 15.5,
    required: 7,
    buildRange: 4.0,
    packetSpeed: 4.2,
    emitInterval: 0.30,
    islands: [
      {
        top: [[-17, -1.1], [-14.2, -0.8], [-12.6, -0.45], [-11.7, -0.45], [-11.2, -1.4], [-7.4, -1.4], [-6.9, -0.7], [-6.3, -0.2], [-5.6, -0.05], [-4.8, -0.3], [-4.1, -1.0]],
        style: 'float', thickness: 4.6,
      },
      { top: [[0.9, -0.82], [1.3, -0.1], [1.8, 0.1], [2.3, -0.05], [2.7, -0.72]], style: 'float', thickness: 1.5 },
      { top: [[5.5, 1.35], [5.9, 1.62], [6.4, 1.72], [7.0, 1.55], [7.5, 1.2]], style: 'float', thickness: 1.35 },
      { top: [[1.8, 3.42], [2.2, 3.7], [2.6, 3.8], [3.05, 3.68], [3.4, 3.38]], style: 'float', thickness: 1.15 },
    ],
    anchors: [
      { x: -5.9, y: 0.42, source: true },
      { x: 1.8, y: 0.65 },
      { x: 6.4, y: 2.27 },
      { x: 2.6, y: 4.35 },
    ],
    freeGoos: [
      ...goos(
        [
          [-9.8, -9.05, -8.3, -7.55],
          [-9.4, -8.65, -7.9, -7.15],
          [-9.0, -8.25, -7.5],
        ],
        [-0.95, -0.17, 0.62],
      ),
      ...floaties([[-9.5, 2.6], [-8.1, 3.3], [-10.3, 3.9], [-7.6, 4.5]]),
    ],
    pipe: { x: 4.9, y: 4.95, r: 1.35, angle: Math.PI / 2 },
    pool: { minX: -10.2, maxX: -7.0, floorY: -1.4, rows: 3, spacing: 0.3, visRadius: 0.34, fluidCap: 225 },
    spouts: [{ x: -8.6, y: 0.38, interval: 1.35, vx: 0.08, vy: -0.35, radius: 0.26, startDelay: 0.9 }],
    hazard: { y: -4.8, enabled: true, type: 'void' },
    wind: { dir: [1, 0.08], base: 3.0, gust: 2.8, period: 4.0 },
    floraSeed: 71, rockSeed: 12.6,
    guide: [[-3.0, 1.1], [-0.55, 0.25], [-1.85, 2.55], [4.25, 2.55], [4.3, 3.85], [4.35, 4.2]],
  },
  {
    id: 'updraft',
    number: '06',
    chapter: '第六章 · 暖流回廊',
    title: '暖流云阶',
    subtitle: 'Stairway of Warm Air',
    tagline: '乘着上升暖流，把桥搭到云层之上。',
    hintTitle: '暖流会托起结构',
    hint: '中央的暖流柱会持续向上托举：自由粘粘会被吹得上下起伏，已搭建的支架在暖流里也会变轻、下垂更少。把跨度最大的那一段放进暖流里，再一路搭上右侧高台。',
    objective: '回收 6 颗粘粘',
    palette: P6,
    gravity: 15.5,
    required: 6,
    buildRange: 4.0,
    packetSpeed: 4.2,
    emitInterval: 0.30,
    islands: [
      {
        top: [[-17, 0.0], [-14.3, -0.3], [-12.7, -0.65], [-11.8, -1.05], [-11.25, -1.75], [-7.3, -1.75], [-6.8, -1.05], [-6.3, -0.45], [-5.75, -0.25], [-5.15, -0.42], [-4.55, -1.0]],
        depth: 10.5,
      },
      { top: [[-0.95, 1.2], [-0.5, 1.52], [0.05, 1.56], [0.55, 1.3]], style: 'float', thickness: 1.35 },
      {
        top: [[6.35, 0.95], [6.9, 1.42], [7.45, 1.62], [8.2, 1.55], [9.0, 1.7], [9.75, 1.58], [10.6, 1.78], [11.6, 1.5], [14, 1.0], [17, 1.2]],
        style: 'float', thickness: 4.2,
      },
    ],
    anchors: [
      { x: -5.75, y: 0.28, source: true },
      { x: -0.35, y: 2.05 },
      { x: 4.45, y: 2.55 },
      { x: 9.0, y: 2.4 },
    ],
    freeGoos: [
      ...goos(
        [
          [-9.95, -9.2, -8.45, -7.7],
          [-9.6, -8.85, -8.1, -7.35],
          [-9.25, -8.5, -7.75],
        ],
        [-1.28, -0.48, 0.32],
      ),
      ...floaties([[-9.7, 2.7], [-8.4, 3.3], [-10.1, 3.9]]),
    ],
    pipe: { x: 9.55, y: 4.15, r: 1.35, angle: 0.34 },
    pool: { minX: -10.2, maxX: -7.0, floorY: -1.75, rows: 3, spacing: 0.3, visRadius: 0.34, fluidCap: 225 },
    spouts: [{ x: -8.6, y: 0.95, interval: 1.35, vx: 0.05, vy: -0.32, radius: 0.26, startDelay: 0.9 }],
    updrafts: [{ x: 0.3, y: 2.3, rx: 2.5, ry: 3.6, strength: 13.0 }],
    hazard: { y: -5.2, enabled: true, type: 'void' },
    wind: { dir: [0.35, 1], base: 0.9, gust: 1.0, period: 5.2 },
    floraSeed: 89, rockSeed: 15.2,
    guide: [[-2.9, 1.15], [1.9, 2.45], [5.3, 2.3], [8.2, 2.85], [9.3, 3.7]],
  },
  {
    id: 'cloister',
    number: '07',
    chapter: '第七章 · 摆钟回廊',
    title: '摆钟回廊',
    subtitle: 'The Pendulum Cloister',
    tagline: '锚点会像钟摆一样摇晃，让纤维借上它的势。',
    hintTitle: '把支架挂上会摆的锚点',
    hint: '两枚古铜锚点会沿弧线来回摆动。直接落在它们当前所在的位置附近即可连接；连上之后结构会跟着摆动，横风还会让每根纤维轻轻弓起、颤动。搭好三角支架，别让跨度只靠一根纤维硬撑。',
    objective: '回收 5 颗粘粘',
    palette: P7,
    gravity: 15.5,
    required: 5,
    buildRange: 4.0,
    packetSpeed: 4.2,
    emitInterval: 0.30,
    islands: [
      {
        top: [[-17, -0.5], [-14.4, -0.8], [-12.8, -1.15], [-11.9, -1.6], [-11.35, -2.3], [-7.4, -2.3], [-6.9, -1.6], [-6.35, -1.0], [-5.7, -0.85], [-5.05, -1.05], [-4.45, -1.6]],
        depth: 10.5,
      },
      { top: [[-1.8, -0.9], [-1.3, -0.45], [-0.7, -0.33], [-0.05, -0.5], [0.45, -0.95]], style: 'float', thickness: 2.2 },
      {
        top: [[6.0, -1.25], [6.6, -0.85], [7.25, -0.72], [8.15, -0.85], [9.3, -0.68], [10.4, -0.9], [11.6, -0.62], [14, -0.85], [17, -0.65]],
        depth: 10.5,
      },
      { top: [[9.05, -0.95], [9.3, 0.05], [9.7, 0.4], [10.1, 0.2], [10.35, -0.25], [10.6, -0.95]], style: 'float', thickness: 2.4 },
    ],
    anchors: [
      { x: -6.4, y: -0.45, source: true },
      { x: -1.3, y: 1.45, swing: { pivot: [-1.3, 3.0], amp: 0.30, period: 3.8, phase: 0 } },
      { x: 4.35, y: 1.15, swing: { pivot: [4.35, 2.75], amp: 0.28, period: 4.4, phase: 2.1 } },
      { x: 9.7, y: 1.0 },
    ],
    freeGoos: goos(
      [
        [-9.9, -9.15, -8.4, -7.65],
        [-9.5, -8.75, -8.0, -7.25],
        [-9.25, -8.5, -7.75],
      ],
      [-1.84, -1.04, -0.24],
    ),
    pipe: { x: 10.1, y: 3.0, r: 1.35, angle: 0.34 },
    pool: { minX: -10.2, maxX: -7.0, floorY: -2.3, rows: 3, spacing: 0.3, visRadius: 0.34, fluidCap: 225 },
    spouts: [{ x: -8.6, y: -0.32, interval: 1.35, vx: 0.05, vy: -0.3, radius: 0.26, startDelay: 0.85 }],
    hazard: { y: -5.2, enabled: true, type: 'void' },
    wind: { dir: [1, 0.06], base: 1.8, gust: 2.0, period: 4.6 },
    floraSeed: 101, rockSeed: 18.4,
    guide: [[-3.1, 0.5], [0.6, 2.35], [4.35, 2.2], [8.4, 1.6], [9.75, 2.35]],
  },
  {
    id: 'tempest',
    number: '08',
    chapter: '第八章 · 风暴之眼',
    title: '风暴之眼',
    subtitle: 'Eye of the Tempest',
    tagline: '暖流、升降梯、酸池与狂风，全都在这只眼里。',
    hintTitle: '乘上升降锚点穿过风暴',
    hint: '风眼中央有一股暖流，把中段的支架轻轻托起。第二枚锚点是一座垂直升降梯，会带着连上的结构缓缓上下。下方荧光酸池依然致命——在跨度最大的地方利用暖流与升降锚点。',
    objective: '回收 7 颗粘粘',
    palette: P8,
    gravity: 15.5,
    required: 7,
    buildRange: 4.0,
    packetSpeed: 4.2,
    emitInterval: 0.30,
    islands: [
      {
        top: [[-17, 0.35], [-14.3, 0.15], [-12.6, -0.2], [-11.7, -0.65], [-11.1, -1.35], [-7.4, -1.35], [-6.8, -0.7], [-6.2, -0.1], [-5.55, 0.12], [-4.85, -0.1], [-4.1, -0.7]],
        style: 'float', thickness: 3.8,
      },
      { top: [[-1.5, -0.8], [-1.05, -0.4], [-0.5, -0.28], [0.1, -0.42], [0.55, -0.85]], style: 'float', thickness: 1.8 },
      { top: [[4.55, 1.0], [5.0, 1.38], [5.45, 1.52], [5.95, 1.3], [6.3, 0.92]], style: 'float', thickness: 1.25 },
      {
        top: [[7.4, -1.0], [7.95, -0.55], [8.5, -0.35], [9.2, -0.4], [10.2, -0.18], [11.4, -0.38], [14, 0.05], [17, -0.05]],
        style: 'float', thickness: 4.0,
      },
      { top: [[9.4, -0.45], [9.65, 0.6], [10.05, 0.95], [10.45, 0.75], [10.7, 0.3], [10.95, -0.45]], style: 'float', thickness: 2.5 },
    ],
    anchors: [
      { x: -5.7, y: 0.68, source: true },
      { x: 0.05, y: 0.55, patrol: { from: [0.05, 0.55], to: [0.05, 1.85], period: 5.2, phase: 0 } },
      { x: 5.3, y: 2.2 },
      { x: 9.95, y: 1.55 },
    ],
    freeGoos: [
      ...goos(
        [
          [-9.95, -9.2, -8.45, -7.7],
          [-9.6, -8.85, -8.1, -7.35],
          [-9.25, -8.5, -7.75],
        ],
        [-0.89, -0.09, 0.71],
      ),
      ...floaties([[-9.6, 2.9], [-8.2, 3.5], [-10.1, 4.1]]),
    ],
    pipe: { x: 10.35, y: 3.55, r: 1.35, angle: 0.34 },
    pool: { minX: -10.2, maxX: -7.0, floorY: -1.35, rows: 3, spacing: 0.3, visRadius: 0.34, fluidCap: 230 },
    spouts: [{ x: -8.6, y: 0.62, interval: 1.35, vx: 0.06, vy: -0.32, radius: 0.26, startDelay: 0.9 }],
    updrafts: [{ x: 0.2, y: 1.7, rx: 2.4, ry: 3.4, strength: 13.5 }],
    hazard: { y: -4.35, enabled: true, type: 'acid' },
    wind: { dir: [1, 0.1], base: 2.2, gust: 2.4, period: 4.2 },
    floraSeed: 131, rockSeed: 21.7,
    guide: [[-3.0, 1.45], [-1.9, 2.55], [1.9, 2.5], [4.2, 2.65], [8.6, 1.9], [9.95, 2.9]],
  },
];

export function totalGooCount(level) {
  return level.freeGoos.length;
}