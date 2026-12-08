/**
 * Iterative radix-2 complex FFT on split real/imaginary Float64Arrays.
 *
 * Forward transform: X[k] = Σ x[j] e^{-2πi jk/n} (unscaled).
 * Inverse transform: x[j] = (1/n) Σ X[k] e^{+2πi jk/n}.
 */

interface FftTables {
  /** cos(2πk/n), k = 0..n/2-1 */
  cos: Float64Array;
  /** sin(2πk/n), k = 0..n/2-1 */
  sin: Float64Array;
  /** Bit-reversal permutation of 0..n-1. */
  rev: Uint32Array;
}

const tableCache = new Map<number, FftTables>();

export function isPowerOfTwo(n: number): boolean {
  return Number.isInteger(n) && n >= 1 && (n & (n - 1)) === 0;
}

function getTables(n: number): FftTables {
  let t = tableCache.get(n);
  if (t) return t;
  const half = n >> 1;
  const cos = new Float64Array(half);
  const sin = new Float64Array(half);
  for (let k = 0; k < half; k++) {
    const a = (2 * Math.PI * k) / n;
    cos[k] = Math.cos(a);
    sin[k] = Math.sin(a);
  }
  const rev = new Uint32Array(n);
  const bits = Math.round(Math.log2(n));
  for (let i = 0; i < n; i++) {
    let r = 0;
    for (let b = 0, v = i; b < bits; b++, v >>= 1) r = (r << 1) | (v & 1);
    rev[i] = r;
  }
  t = { cos, sin, rev };
  tableCache.set(n, t);
  return t;
}

/** In-place radix-2 complex FFT. length must be a power of two. inverse => scaled by 1/n. */
export function fft1d(re: Float64Array, im: Float64Array, inverse = false): void {
  const n = re.length;
  if (im.length !== n) throw new Error('fft1d: re and im must have the same length');
  if (!isPowerOfTwo(n)) throw new Error(`fft1d: length ${n} is not a power of two`);
  if (n === 1) return;

  const { cos, sin, rev } = getTables(n);

  // Bit-reversal reordering.
  for (let i = 0; i < n; i++) {
    const j = rev[i];
    if (j > i) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }

  // Twiddle w = e^{∓2πi k/len}; sign flips for the inverse.
  const sgn = inverse ? 1 : -1;
  for (let len = 2; len <= n; len <<= 1) {
    const halfLen = len >> 1;
    const step = n / len;
    for (let start = 0; start < n; start += len) {
      for (let k = 0, ti = 0; k < halfLen; k++, ti += step) {
        const wr = cos[ti];
        const wi = sgn * sin[ti];
        const a = start + k;
        const b = a + halfLen;
        const br = re[b] * wr - im[b] * wi;
        const bi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - br;
        im[b] = im[a] - bi;
        re[a] += br;
        im[a] += bi;
      }
    }
  }

  if (inverse) {
    const s = 1 / n;
    for (let i = 0; i < n; i++) {
      re[i] *= s;
      im[i] *= s;
    }
  }
}

/** Transform rows [rowStart, rowEnd) of an n x n row-major array in place. */
export function fftRows(
  re: Float64Array,
  im: Float64Array,
  n: number,
  rowStart = 0,
  rowEnd = n,
  inverse = false,
): void {
  for (let r = rowStart; r < rowEnd; r++) {
    const o = r * n;
    fft1d(re.subarray(o, o + n), im.subarray(o, o + n), inverse);
  }
}

/** Transform the listed columns of an n x n row-major array in place. */
export function fftColumns(
  re: Float64Array,
  im: Float64Array,
  n: number,
  columns: Iterable<number>,
  inverse = false,
): void {
  const cr = new Float64Array(n);
  const ci = new Float64Array(n);
  for (const c of columns) {
    for (let r = 0, o = c; r < n; r++, o += n) {
      cr[r] = re[o];
      ci[r] = im[o];
    }
    fft1d(cr, ci, inverse);
    for (let r = 0, o = c; r < n; r++, o += n) {
      re[o] = cr[r];
      im[o] = ci[r];
    }
  }
}

function range(n: number): number[] {
  return Array.from({ length: n }, (_, i) => i);
}

/** In-place 2D FFT of an n x n row-major complex array. */
export function fft2d(re: Float64Array, im: Float64Array, n: number, inverse = false): void {
  if (re.length !== n * n || im.length !== n * n) {
    throw new Error(`fft2d: arrays must have length n*n = ${n * n}`);
  }
  if (!isPowerOfTwo(n)) throw new Error(`fft2d: size ${n} is not a power of two`);
  fftRows(re, im, n, 0, n, inverse);
  fftColumns(re, im, n, range(n), inverse);
}
