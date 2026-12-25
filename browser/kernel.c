/* The heavy part of the face finder for the browser: four numbers at once instead of one.
   Compiled into src/kernel.js by build_kernel.py. Without it nets.js does the same in plain JavaScript, only slower.
   Images are floats, all channels of one pixel next to each other. Weights: for every 4 outputs, for every input, 4 numbers. */
typedef float v4 __attribute__((vector_size(16)));
typedef float u4 __attribute__((vector_size(16), aligned(4)));
#define ALL(v) ((v4){(v), (v), (v), (v)})
#define LOAD(p) ((v4)*(const u4 *)(p))
#define SAVE(p, v) (*(u4 *)(p) = (u4)(v))
static inline v4 positive(v4 a) { return (v4)((__attribute__((vector_size(16))) int)a & (a > ALL(0.f))); }

/* 1 x 1: one pixel, `in` channels -> `out` channels (a multiple of 4) */
static inline void mix(const float *x, int in, const float *w, const float *b, int out, float *o) {
  int c = 0;
  for (; c + 16 <= out; c += 16, w += 16 * in) {
    v4 s0 = LOAD(b + c), s1 = LOAD(b + c + 4), s2 = LOAD(b + c + 8), s3 = LOAD(b + c + 12);
    for (int j = 0; j < in; j++) {
      v4 k = ALL(x[j]); const float *q = w + 4 * j;
      s0 += k * LOAD(q); s1 += k * LOAD(q + 4 * in); s2 += k * LOAD(q + 8 * in); s3 += k * LOAD(q + 12 * in);
    }
    SAVE(o + c, s0); SAVE(o + c + 4, s1); SAVE(o + c + 8, s2); SAVE(o + c + 12, s3);
  }
  for (; c < out; c += 4, w += 4 * in) {
    v4 s = LOAD(b + c);
    for (int j = 0; j < in; j++) s += ALL(x[j]) * LOAD(w + 4 * j);
    SAVE(o + c, s);
  }
}

/* 1 x 1, then 3 x 3 inside every channel with zeros outside. rows: room for 4 rows of (w + 2) pixels. d: 9 x out weights */
__attribute__((export_name("pair")))
void pair(const float *x, int h, int w, int in, const float *m, const float *mb, int out, const float *d, const float *db, int relu, float *rows, float *o) {
  const int n = (w + 2) * out;
  for (int i = 0; i < 4 * n; i++) rows[i] = 0;
  const float *zero = rows + 3 * n;
  for (int z = 0; z < w; z++) mix(x + z * in, in, m, mb, out, rows + (z + 1) * out);
  for (int y = 0; y < h; y++) {
    if (y + 1 < h) for (int z = 0; z < w; z++) mix(x + ((y + 1) * w + z) * in, in, m, mb, out, rows + (y + 1) % 3 * n + (z + 1) * out);
    const float *r[3] = {y ? rows + (y - 1) % 3 * n : zero, rows + y % 3 * n, y + 1 < h ? rows + (y + 1) % 3 * n : zero};
    for (int z = 0; z < w; z++, o += out) for (int c = 0; c < out; c += 4) {
      v4 s = LOAD(db + c);
      for (int i = 0; i < 3; i++) for (int j = 0; j < 3; j++) s += LOAD(d + (i * 3 + j) * out + c) * LOAD(r[i] + (z + j) * out + c);
      SAVE(o + c, relu ? positive(s) : s);
    }
  }
}

/* The first layer: 3 x 3 with step 2 on blue, green, red. (h, w) of the result; outside the photo there are zeros. */
__attribute__((export_name("first")))
void first(const unsigned char *rgb, int height, int width, int h, int w, const float *m, const float *b, int out, float *o) {
  float t[27];
  for (int y = 0; y < h; y++) for (int z = 0; z < w; z++, o += out) {
    for (int i = 0, k = 0; i < 3; i++) for (int j = 0; j < 3; j++, k++) {
      const int yy = y * 2 + i - 1, zz = z * 2 + j - 1, in = yy >= 0 && yy < height && zz >= 0 && zz < width;
      const unsigned char *p = rgb + (in ? (yy * width + zz) * 3 : 0);
      t[k] = in ? p[2] : 0; t[k + 9] = in ? p[1] : 0; t[k + 18] = in ? p[0] : 0;
    }
    mix(t, 27, m, b, out, o);
    for (int c = 0; c < out; c += 4) SAVE(o + c, positive(LOAD(o + c)));
  }
}
