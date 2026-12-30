// 写真だけから傾きと遠近を直し、正方形の入力にする(学習しない)。
// 用紙の罫線や字の並びに乗る縁の向きから、表の横と縦の2つの消失点を重み付きの最小二乗で求め、両方の向きが軸にそろうように射影変換する。
// 研究側(aims-lab)の手順の移植である。縁は画素の勾配から求め、画素の抽出は決定的な間引きにする。

// 濃淡の画像。画素は行ごとに左から右へ並ぶ(0〜255)。
export type Gray = { data: Uint8Array; width: number; height: number };

// 3×3の行列(行ごとに9要素)。
type Matrix = number[];
type Vec3 = [number, number, number];

const WORK_SIDE = 640;
const MAX_POINTS = 30000;
const MIN_POINTS = 50;
const MAX_TILT = 22;
const SCALES = [8, 8, 5, 5, 3, 3, 2, 1.5, 1.2, 1, 1, 0.8, 0.8];
const IDENTITY: Matrix = [1, 0, 0, 0, 1, 0, 0, 0, 1];

function multiply(a: Matrix, b: Matrix): Matrix {
  const out = new Array<number>(9).fill(0);
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++)
      for (let k = 0; k < 3; k++) out[i * 3 + j] += a[i * 3 + k] * b[k * 3 + j];
  return out;
}

function inverse(m: Matrix): Matrix {
  const [a, b, c, d, e, f, g, h, i] = m;
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  return [
    (e * i - f * h) / det,
    (c * h - b * i) / det,
    (b * f - c * e) / det,
    (f * g - d * i) / det,
    (a * i - c * g) / det,
    (c * d - a * f) / det,
    (d * h - e * g) / det,
    (b * g - a * h) / det,
    (a * e - b * d) / det,
  ];
}

// 点を射影変換する。
export function transformPoint(
  m: Matrix,
  [x, y]: [number, number],
): [number, number] {
  const w = m[6] * x + m[7] * y + m[8];
  return [(m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w];
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

// 縮小。縮める倍率に応じて、三角の窓を広げて平均する(PILのBILINEARのリサイズと同じ。縮めるときに、細い線が欠けない)。
function resizeBilinear(
  src: Uint8Array | Float32Array,
  sw: number,
  sh: number,
  dw: number,
  dh: number,
): Float32Array {
  const horizontal = resizePass(src, sw, sh, dw, true);
  return resizePass(horizontal, dw, sh, dh, false);
}

// 横(horizontal)または縦に、n画素へ縮める(拡げるときの窓は広げない)。
function resizePass(
  src: Uint8Array | Float32Array,
  w: number,
  h: number,
  n: number,
  horizontal: boolean,
): Float32Array {
  const length = horizontal ? w : h;
  const scale = length / n;
  const support = Math.max(scale, 1);
  const out = new Float32Array(horizontal ? n * h : w * n);
  const others = horizontal ? h : w;
  for (let o = 0; o < n; o++) {
    const center = (o + 0.5) * scale;
    const first = Math.max(0, Math.floor(center - support + 0.5));
    const last = Math.min(length, Math.ceil(center + support - 0.5));
    const weights: number[] = [];
    let total = 0;
    for (let i = first; i < last; i++) {
      const weight = Math.max(0, 1 - Math.abs((i + 0.5 - center) / support));
      weights.push(weight);
      total += weight;
    }
    for (let k = 0; k < others; k++) {
      let sum = 0;
      for (let i = first; i < last; i++) {
        const at = horizontal ? k * w + i : i * w + k;
        sum += weights[i - first] * src[at];
      }
      out[horizontal ? k * n + o : o * w + k] = sum / total;
    }
  }
  return out;
}

// 縦横を2のlevel乗分の1に、平均で縮める(端の余りは捨てる)。
function boxDown(image: Gray, level: number): Gray {
  let { data, width, height } = image;
  for (let l = 0; l < level; l++) {
    const w = width >> 1;
    const h = height >> 1;
    const next = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = 2 * y * width + 2 * x;
        next[y * w + x] =
          (data[i] + data[i + 1] + data[i + width] + data[i + width + 1] + 2) >>
          2;
      }
    }
    data = next;
    width = w;
    height = h;
  }
  return { data, width, height };
}

// 小さい方からk番目(0始まり)の値。配列は並べ替えずに、写しで選ぶ(クイックセレクト)。
function nthSmallest(values: Float32Array, k: number): number {
  const a = Float32Array.from(values);
  let lo = 0;
  let hi = a.length - 1;
  while (lo < hi) {
    const pivot = a[(lo + hi) >> 1];
    let i = lo;
    let j = hi;
    while (i <= j) {
      while (a[i] < pivot) i++;
      while (a[j] > pivot) j--;
      if (i <= j) {
        const tmp = a[i];
        a[i] = a[j];
        a[j] = tmp;
        i++;
        j--;
      }
    }
    if (k <= j) hi = j;
    else if (k >= i) lo = i;
    else break;
  }
  return a[k];
}

// ガウス核(σ=1、半径4)。orderが1なら微分(中心の差で、右が大きいと正)。
function kernel(order: 0 | 1): number[] {
  const radius = 4;
  const weights: number[] = [];
  for (let k = -radius; k <= radius; k++) weights.push(Math.exp(-(k * k) / 2));
  const sum = weights.reduce((s, v) => s + v, 0);
  return weights.map((w, i) =>
    order === 0 ? w / sum : ((i - radius) * w) / sum,
  );
}

// 画像の端は折り返して補う。axisが0なら横(x)、1なら縦(y)に畳み込む。
function convolve(
  src: Float32Array,
  w: number,
  h: number,
  axis: 0 | 1,
  weights: number[],
): Float32Array {
  const out = new Float32Array(w * h);
  const radius = (weights.length - 1) / 2;
  const reflect = (i: number, n: number) => {
    let v = i;
    while (v < 0 || v >= n) v = v < 0 ? -v - 1 : 2 * n - v - 1;
    return v;
  };
  const length = axis === 0 ? w : h;
  const stride = axis === 0 ? 1 : w;
  // 位置ごとの参照元(折り返し済み)を、1本の線ぶんだけ先に用意する。
  const index = new Int32Array((length + 2 * radius) * 1);
  for (let i = 0; i < length + 2 * radius; i++)
    index[i] = reflect(i - radius, length) * stride;
  const taps = weights.length;
  const lines = axis === 0 ? h : w;
  const lineStride = axis === 0 ? w : 1;
  for (let line = 0; line < lines; line++) {
    const base = line * lineStride;
    for (let i = 0; i < length; i++) {
      let sum = 0;
      for (let k = 0; k < taps; k++)
        sum += weights[k] * src[base + index[i + k]];
      out[base + i * stride] = sum;
    }
  }
  return out;
}

// 範囲外は0の双一次の標本。
function sample(
  img: Float32Array,
  w: number,
  h: number,
  x: number,
  y: number,
): number {
  if (x < 0 || y < 0 || x > w - 1 || y > h - 1) return 0;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(x0 + 1, w - 1);
  const y1 = Math.min(y0 + 1, h - 1);
  const tx = x - x0;
  const ty = y - y0;
  return (
    (img[y0 * w + x0] * (1 - tx) + img[y0 * w + x1] * tx) * (1 - ty) +
    (img[y1 * w + x0] * (1 - tx) + img[y1 * w + x1] * tx) * ty
  );
}

// 3×3の対称行列の、最小の固有値の固有ベクトル(ヤコビ法)。
function smallestEigenvector(m: Matrix): Vec3 {
  const a = m.slice();
  const v: Matrix = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  for (let sweep = 0; sweep < 30; sweep++) {
    const off = Math.abs(a[1]) + Math.abs(a[2]) + Math.abs(a[5]);
    if (off < 1e-14) break;
    for (const [p, q] of [
      [0, 1],
      [0, 2],
      [1, 2],
    ]) {
      const apq = a[p * 3 + q];
      if (Math.abs(apq) < 1e-300) continue;
      const theta = (a[q * 3 + q] - a[p * 3 + p]) / (2 * apq);
      const t =
        Math.sign(theta || 1) /
        (Math.abs(theta) + Math.sqrt(theta * theta + 1));
      const c = 1 / Math.sqrt(t * t + 1);
      const s = t * c;
      for (let k = 0; k < 3; k++) {
        const akp = a[k * 3 + p];
        const akq = a[k * 3 + q];
        a[k * 3 + p] = c * akp - s * akq;
        a[k * 3 + q] = s * akp + c * akq;
      }
      for (let k = 0; k < 3; k++) {
        const apk = a[p * 3 + k];
        const aqk = a[q * 3 + k];
        a[p * 3 + k] = c * apk - s * aqk;
        a[q * 3 + k] = s * apk + c * aqk;
      }
      for (let k = 0; k < 3; k++) {
        const vkp = v[k * 3 + p];
        const vkq = v[k * 3 + q];
        v[k * 3 + p] = c * vkp - s * vkq;
        v[k * 3 + q] = s * vkp + c * vkq;
      }
    }
  }
  let best = 0;
  for (let i = 1; i < 3; i++) if (a[i * 4] < a[best * 4]) best = i;
  return [v[best], v[3 + best], v[6 + best]];
}

// 写真の画素を、正位置の座標にする3×3の射影変換。推定できなければ単位行列。
export function estimateHomography(image: Gray): Matrix {
  const { width: w, height: h } = image;
  const shrink = Math.min(1, WORK_SIDE / Math.max(h, w));
  const sw = Math.max(1, Math.round(w * shrink));
  const sh = Math.max(1, Math.round(h * shrink));
  const g = resizeBilinear(image.data, w, h, sw, sh);
  const d1 = kernel(1);
  const d0 = kernel(0);
  const gx = convolve(convolve(g, sw, sh, 1, d0), sw, sh, 0, d1);
  const gy = convolve(convolve(g, sw, sh, 0, d0), sw, sh, 1, d1);
  const n = sw * sh;
  const magnitude = new Float32Array(n);
  for (let i = 0; i < n; i++)
    magnitude[i] = Math.sqrt(gx[i] * gx[i] + gy[i] * gy[i]);
  const threshold = Math.max(
    4,
    nthSmallest(magnitude, Math.floor(0.85 * (n - 1))),
  );
  const ux = new Float32Array(n);
  const uy = new Float32Array(n);
  const xs: number[] = [];
  const ys: number[] = [];
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      const i = y * sw + x;
      ux[i] = gx[i] / (magnitude[i] + 1e-9);
      uy[i] = gy[i] / (magnitude[i] + 1e-9);
      if (x < 3 || y < 3 || x >= sw - 3 || y >= sh - 3) continue;
      if (magnitude[i] <= threshold) continue;
      const ahead = sample(magnitude, sw, sh, x + ux[i], y + uy[i]);
      const behind = sample(magnitude, sw, sh, x - ux[i], y - uy[i]);
      if (magnitude[i] >= ahead && magnitude[i] > behind) {
        xs.push(x);
        ys.push(y);
      }
    }
  }
  if (xs.length < MIN_POINTS) return IDENTITY;
  // 点が多いときは、等間隔に間引く。
  const stride = Math.max(1, Math.ceil(xs.length / MAX_POINTS));
  const px: number[] = [];
  const py: number[] = [];
  for (let i = 0; i < xs.length; i += stride) {
    px.push(xs[i]);
    py.push(ys[i]);
  }
  const m = px.length;
  const half = Math.max(sw, sh) / 2;
  // 点ごとの座標(Px, Py)、縁の向き(Nx, Ny)、接線(同次座標の直線 L0, L1, L2)。
  const Px = new Float64Array(m);
  const Py = new Float64Array(m);
  const Nx = new Float64Array(m);
  const Ny = new Float64Array(m);
  const L2 = new Float64Array(m);
  for (let i = 0; i < m; i++) {
    Px[i] = (px[i] - sw / 2) / half;
    Py[i] = (py[i] - sh / 2) / half;
    Nx[i] = ux[py[i] * sw + px[i]];
    Ny[i] = uy[py[i] * sw + px[i]];
    L2[i] = -(Nx[i] * Px[i] + Ny[i] * Py[i]);
  }
  // 重み: 接線の先にも同じ向きの縁が続く点(直線に乗る点)を重くする。
  const steps = [-24, -16, -8, 8, 16, 24];
  const support = new Float64Array(m);
  for (let i = 0; i < m; i++) {
    const mag = magnitude[py[i] * sw + px[i]];
    let s = 0;
    for (const d of steps) {
      const x = px[i] - d * Ny[i];
      const y = py[i] + d * Nx[i];
      const qx = sample(gx, sw, sh, x, y);
      const qy = sample(gy, sw, sh, x, y);
      const strength = Math.sqrt(qx * qx + qy * qy);
      const cos = Math.min(
        Math.max((qx * Nx[i] + qy * Ny[i]) / (strength + 1e-9), 0),
        1,
      );
      s += cos ** 16 * Math.min(Math.max(strength / (mag + 1e-9), 0), 1);
    }
    support[i] = (s / steps.length) ** 2 + 0.01;
  }
  // 接線の向きの角度(mod 90)のヒストグラム。
  const bins = 180;
  const histogram = new Float64Array(bins);
  for (let i = 0; i < m; i++) {
    const deg = (Math.atan2(Nx[i], -Ny[i]) * 180) / Math.PI;
    const mod = ((deg % 90) + 90) % 90;
    histogram[Math.floor(mod * 2) % bins] += support[i];
  }
  const smooth = new Float64Array(bins);
  const gk = kernelWide(2);
  for (let i = 0; i < bins; i++) {
    let s = 0;
    for (let k = -gk.radius; k <= gk.radius; k++) {
      s +=
        gk.weights[k + gk.radius] * histogram[(((i + k) % bins) + bins) % bins];
    }
    smooth[i] = s;
  }
  let tilt = 0;
  let best = -1;
  for (let i = 0; i < bins; i++) {
    let angle = (i + 0.5) / 2;
    if (angle > 45) angle -= 90;
    if (Math.abs(angle) <= MAX_TILT && smooth[i] > best) {
      best = smooth[i];
      tilt = angle;
    }
  }
  const points: Vec3[] = [];
  for (const base of [tilt, tilt + 90]) {
    let v: Vec3 = [
      Math.cos((base * Math.PI) / 180),
      Math.sin((base * Math.PI) / 180),
      0,
    ];
    for (const scale of SCALES) {
      let m00 = 0;
      let m01 = 0;
      let m02 = 0;
      let m11 = 0;
      let m12 = 0;
      let m22 = 0;
      let weightSum = 0;
      const inverseScale = 1 / Math.sin((scale * Math.PI) / 180);
      for (let i = 0; i < m; i++) {
        const dx = v[0] - v[2] * Px[i];
        const dy = v[1] - v[2] * Py[i];
        const length = Math.sqrt(dx * dx + dy * dy) + 1e-9;
        const residual = (Nx[i] * v[0] + Ny[i] * v[1] + L2[i] * v[2]) / length;
        const r = residual * inverseScale;
        const weight = support[i] * Math.exp(-(r * r));
        const scaled = weight / (length * length);
        weightSum += weight;
        const a0 = scaled * Nx[i];
        const a1 = scaled * Ny[i];
        const a2 = scaled * L2[i];
        m00 += a0 * Nx[i];
        m01 += a0 * Ny[i];
        m02 += a0 * L2[i];
        m11 += a1 * Ny[i];
        m12 += a1 * L2[i];
        m22 += a2 * L2[i];
      }
      const moment = [m00, m01, m02, m01, m11, m12, m02, m12, m22];
      moment[8] += 2e-4 * weightSum;
      v = smallestEigenvector(moment);
    }
    points.push(v);
  }
  return homographyOf(points, [w / 2, h / 2, half / shrink], [w, h]);
}

function kernelWide(sigma: number) {
  const radius = Math.floor(4 * sigma + 0.5);
  const weights: number[] = [];
  for (let k = -radius; k <= radius; k++)
    weights.push(Math.exp(-(k * k) / (2 * sigma * sigma)));
  const sum = weights.reduce((s, v) => s + v, 0);
  return { radius, weights: weights.map((v) => v / sum) };
}

// 2つの消失点を無限遠に送り、その向きを横と縦の軸にする変換。写真が裏返るか無限に伸びる場合は単位行列。
function homographyOf(
  points: Vec3[],
  [cx, cy, half]: [number, number, number],
  [w, h]: [number, number],
): Matrix {
  const normalize: Matrix = [
    1 / half,
    0,
    -cx / half,
    0,
    1 / half,
    -cy / half,
    0,
    0,
    1,
  ];
  const horizon = cross(points[0], points[1]);
  if (Math.abs(horizon[2]) < 1e-9) return IDENTITY;
  const perspective: Matrix = [
    1,
    0,
    0,
    0,
    1,
    0,
    horizon[0] / horizon[2],
    horizon[1] / horizon[2],
    1,
  ];
  const axes = points.map((v, i) => {
    const px =
      perspective[0] * v[0] + perspective[1] * v[1] + perspective[2] * v[2];
    const py =
      perspective[3] * v[0] + perspective[4] * v[1] + perspective[5] * v[2];
    const norm = Math.hypot(px, py);
    const sign = (i === 0 ? px : py) > 0 ? 1 : -1;
    return [(px / norm) * sign, (py / norm) * sign];
  });
  // 基底は列が軸。
  const basis: Matrix = [
    axes[0][0],
    axes[1][0],
    0,
    axes[0][1],
    axes[1][1],
    0,
    0,
    0,
    1,
  ];
  const det = basis[0] * basis[4] - basis[1] * basis[3];
  if (det < 0.5) return IDENTITY;
  const affine = inverse(basis);
  const out = multiply(
    inverse(normalize),
    multiply(affine, multiply(perspective, normalize)),
  );
  for (const [x, y] of [
    [0, 0],
    [w, 0],
    [w, h],
    [0, h],
  ]) {
    if (out[6] * x + out[7] * y + out[8] <= 0.5) return IDENTITY;
  }
  return out;
}

// 写真を正位置に直し、元の長辺を一辺とする正方形の中央に置き、side画素の一辺に縮めた画像(写真の外は0)を返す。
// 外接する全体を収めると字が小さくなるため、はみ出す隅は切る。
export function rectifyToSquare(image: Gray, side: number): Uint8Array {
  const { width: w, height: h } = image;
  const long = Math.max(w, h);
  const upright = estimateHomography(image);
  const middle = transformPoint(upright, [w / 2, h / 2]);
  const homography = multiply(
    [1, 0, long / 2 - middle[0], 0, 1, long / 2 - middle[1], 0, 0, 1],
    upright,
  );
  const back = inverse(homography);
  const out = new Uint8Array(side * side);
  const scale = long / side;
  // 出力より細かい写真は、先に平均で縮めてから標本を取る(標本が荒くならないように)。
  const level = Math.max(0, Math.round(Math.log2(scale)));
  const reduced = boxDown(image, level);
  const factor = 2 ** level;
  const src = reduced.data;
  const rw = reduced.width;
  const rh = reduced.height;
  const [m0, m1, m2, m3, m4, m5, m6, m7, m8] = back;
  for (let v = 0; v < side; v++) {
    const y0 = (v + 0.5) * scale;
    for (let u = 0; u < side; u++) {
      const x0 = (u + 0.5) * scale;
      const wz = m6 * x0 + m7 * y0 + m8;
      const px = (m0 * x0 + m1 * y0 + m2) / wz / factor - 0.5;
      const py = (m3 * x0 + m4 * y0 + m5) / wz / factor - 0.5;
      if (px < -0.5 || py < -0.5 || px > rw - 0.5 || py > rh - 0.5) continue;
      const fx = px < 0 ? 0 : px > rw - 1 ? rw - 1 : px;
      const fy = py < 0 ? 0 : py > rh - 1 ? rh - 1 : py;
      const ix = Math.floor(fx);
      const iy = Math.floor(fy);
      const jx = ix + 1 < rw ? ix + 1 : rw - 1;
      const jy = iy + 1 < rh ? iy + 1 : rh - 1;
      const tx = fx - ix;
      const ty = fy - iy;
      const top = src[iy * rw + ix] * (1 - tx) + src[iy * rw + jx] * tx;
      const bottom = src[jy * rw + ix] * (1 - tx) + src[jy * rw + jx] * tx;
      out[v * side + u] = Math.round(top * (1 - ty) + bottom * ty);
    }
  }
  return out;
}
