// The figures of the page. Each scene fills a frame from the time in seconds, so any instant can be drawn on its own.
(function () {
  'use strict';

  const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
  const mix = (a, b, t) => a + (b - a) * t;
  const ease = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2);
  const ramp = (t, start, length) => ease(clamp((t - start) / length));
  const add = (a, b, k = 1) => a.map((x, i) => x + k * b[i]);
  const modulo = (a, n) => ((a % n) + n) % n;
  const noise = (n) => {
    const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return x - Math.floor(x);
  };

  const ISOMETRIC = { yaw: Math.PI / 4, pitch: Math.PI / 6 };
  const PANORAMA = { yaw: 0.42, pitch: 0.46, target: [1.83, 0, -0.82], reach: 13, ground: 0, perspective: true, distance: 16, fog: [14.5, 21.5] };

  // The points of the lattice are pairs of integers over this basis.
  const SHORT = [[1, 0.17], [-0.3, 1.03]];
  const onPlane = ([m, n], y = 0) => [m * SHORT[0][0] + n * SHORT[1][0], y, m * SHORT[0][1] + n * SHORT[1][1]];

  // LLL in two dimensions, on integer coordinates over SHORT. Returns the basis after each operation.
  function reduce(basis) {
    const inner = (a, b) => {
      const [p, q] = [onPlane(a), onPlane(b)];
      return p[0] * q[0] + p[2] * q[2];
    };
    const steps = [basis];
    let [a, b] = basis;
    for (;;) {
      const q = Math.round(inner(a, b) / inner(a, a));
      if (q) steps.push([a, b = add(b, a, -q)]);
      if (inner(b, b) >= 0.99 * inner(a, a)) return steps;
      steps.push([a, b] = [b, a]);
    }
  }

  // Random basis of the same lattice: two long vectors, almost parallel, that point to the right and stay in view.
  function scramble(random) {
    const { yaw } = PANORAMA;
    const inView = (point) => {
      const [x, , z] = onPlane(point);
      const [right, front] = [x * Math.cos(yaw) - z * Math.sin(yaw), x * Math.sin(yaw) + z * Math.cos(yaw)];
      return right > 1.4 && right < 7 && front > -3 && front < 2.2;
    };
    for (;;) {
      const [a, b, c, d] = Array.from({ length: 4 }, () => Math.floor(random() * 15) - 7);
      if (Math.abs(a * d - b * c) !== 1 || ![[a, b], [c, d], [a + c, b + d]].every(inView)) continue;
      const steps = reduce([[a, b], [c, d]]);
      if (steps.length > 4 && steps.length < 8) return steps;
    }
  }

  function seeded(seed) {
    return () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 2 ** 32;
    };
  }

  function pearls(frame, tone, marked = []) {
    for (let m = -30; m <= 30; m++) {
      for (let n = -30; n <= 30; n++) {
        const p = onPlane([m, n], 0.17);
        if (Math.hypot(p[0], p[2]) < 24) frame.ball(p, 0.17, marked.some(([a, b]) => a === m && b === n) ? 1 : tone);
      }
    }
  }

  const scenes = {};

  // A field of lattice points while LLL shortens its basis.
  scenes.field = {
    fit: [9, 4.4],
    camera: { ...PANORAMA, offset: [0, -0.12] },
    HOLD: 1.7,
    deal(random, now = 0) {
      this.steps = scramble(random);
      this.start = now;
    },
    draw(frame, t) {
      if (!this.steps || t - this.start > this.steps.length * this.HOLD + 4) this.deal(this.steps ? Math.random : seeded(4), t);
      const { steps, HOLD } = this;
      const now = t - this.start;
      const index = Math.min(Math.floor(now / HOLD), steps.length - 1);
      const next = steps[Math.min(index + 1, steps.length - 1)];
      const moved = ramp(now - index * HOLD, 0.9, 0.8);
      const swapped = steps[index][0] !== next[0];
      const basis = steps[index].map((b, i) => (swapped ? (moved < 0.5 ? b : next[i]) : add(b, add(next[i], b, -1), moved)));

      pearls(frame, 0.3, [[0, 0], ...(moved > 0 && moved < 1 ? [] : basis)]);
      const [a, b] = basis.map((v) => onPlane(v, 0.004));
      frame.fill([[0, 0.004, 0], a, [a[0] + b[0], 0.004, a[2] + b[2]], b], 0.16);
      frame.above = true;
      for (const v of [a, b]) frame.arrow([0, 0.17, 0], [v[0], 0.17, v[2]], 0.055, this.camera);
      const longest = Math.max(Math.hypot(a[0], a[2]), Math.hypot(b[0], b[2]));
      this.status = `Step ${index} of ${steps.length - 1}. Longest vector ${longest.toFixed(1)}.`;

      // Each label goes beyond the tip, on the side away from the other vector as seen on the screen.
      const [right, up] = window.studio.axes(this.camera);
      const seen = (v) => {
        const [x, y] = [right, up].map((axis) => v[0] * axis[0] + v[2] * axis[2]);
        return [x / Math.hypot(x, y), y / Math.hypot(x, y)];
      };
      this.labels = [[a, b], [b, a]].map(([v, other]) => {
        const [[x, y], [ox, oy]] = [seen(v), seen(other)];
        const side = Math.sign(ox * y - oy * x);
        return add(add([v[0], 0.17, v[2]], right, 0.35 * (x - side * y)), up, 0.35 * (y + side * x));
      });
    },
  };

  scenes.night = {
    fit: [9, 4],
    camera: { ...PANORAMA, offset: [0, -0.1] },
    draw(frame, t) {
      this.camera.yaw = 0.42 + t * 0.012;
      pearls(frame, 0.92);
    },
  };

  // One point falls between the points of the lattice.
  scenes.lost = {
    fit: [9, 4.4],
    camera: { ...PANORAMA, target: [0, 0, 0], offset: [0, -0.12] },
    draw(frame, t) {
      this.camera.yaw = 0.42 + t * 0.012;
      pearls(frame, 0.3);
      frame.ball(onPlane([0.5, 0.5], 0.17), 0.17, 1);
    },
  };

  // Merkle tree. Every new leaf changes the nodes on its path to the root.
  scenes.tree = {
    fit: [9.6, 7.9],
    rest: 13.2,
    camera: { ...ISOMETRIC, target: [0, 2.2, 0], reach: 6.5, ground: 0 },
    draw(frame, t) {
      const CYCLE = 2.8;
      const SPACE = 1.5;
      const FIRST = 4;
      const ORDER = [5, 10, 0, 15, 6, 9, 3, 12, 1, 14, 7, 8, 2, 13, 4, 11];
      const LEVELS = [[4, 4], [2, 4], [2, 2], [1, 2], [1, 1]];
      const now = t % CYCLE;
      const count = FIRST + (Math.floor(t / CYCLE) % (17 - FIRST));
      const full = count === 16;
      const place = (level, x, z) => {
        const [nx, nz] = LEVELS[level];
        return [(((x + 0.5) * 4) / nx - 2) * SPACE, level * 1.2 + 0.32, (((z + 0.5) * 4) / nz - 2) * SPACE];
      };
      const parent = (level, x, z) => (LEVELS[level][0] > LEVELS[level + 1][0] ? [x >> 1, z] : [x, z >> 1]);
      const pathOf = (leaf) => {
        const path = [[leaf % 4, leaf >> 2]];
        for (let level = 0; level < 4; level++) path.push(parent(level, ...path[level]));
        return path;
      };
      const path = pathOf(ORDER[Math.min(count, 15)]);
      const previous = pathOf(ORDER[count - 1]);
      const empty = full ? ramp(now, 1.4, 1) : 0;

      LEVELS.forEach(([nx, nz], level) => {
        for (let x = 0; x < nx; x++) {
          for (let z = 0; z < nz; z++) {
            const p = place(level, x, z);
            const on = (list) => list[level][0] === x && list[level][1] === z;
            const heat = Math.max(
              !full && on(path) ? ramp(now, 0.5 + level * 0.22, 0.4) : 0,
              count > FIRST && on(previous) ? 1 - ramp(now, full ? 1.4 : 0.1 + level * 0.1, 0.5) : 0,
            );
            if (level === 0) {
              const index = ORDER.indexOf(z * 4 + x);
              const fresh = index === count;
              const grow = fresh ? ramp(now, 0, 0.3) : index < count ? 1 - (index < FIRST ? 0 : empty) : 0;
              const drop = fresh ? 1.5 * (1 - ramp(now, 0.05, 0.55)) : 0;
              frame.box([p[0], 0.02, p[2]], [0.6, 0.02, 0.6], 0.02);
              if (grow > 0.01) frame.box([p[0], 0.04 + 0.28 * grow + drop, p[2]], [0.29 * grow, 0.28 * grow, 0.29 * grow], mix(0.2, 1, heat));
            } else {
              const half = 0.19 + level * 0.035;
              frame.box(p, [half, half, half], mix(0.12, 1, heat));
            }
            if (level < 4) frame.rod(p, place(level + 1, ...parent(level, x, z)), 0.028 + 0.022 * heat, mix(0.14, 1, heat));
          }
        }
      });
    },
  };

  // Folding. A multiple of each new matrix lands on the running one.
  scenes.matrices = {
    fit: [8.6, 7.4],
    begin: 0.6,
    rest: 1,
    camera: { ...ISOMETRIC, target: [0, 1.95, 0], reach: 5.5, ground: 0 },
    draw(frame, t) {
      const CYCLE = 4.8;
      const N = 6;
      const FACTOR = 0.5;
      const step = Math.floor(t / CYCLE);
      const now = t % CYCLE;
      const entry = (m, i, j) => 0.15 + 1.35 * noise(m * 57 + i * 13.7 + j * 3.1);
      const running = (m, i, j) => [0, 1, 2, 3, 4].reduce((sum, k) => sum + entry(m - k, i, j) * 0.5 ** (k + 1), 0);
      const appear = ramp(now, 0, 0.7);
      const scale = mix(1, FACTOR, ramp(now, 1.5, 0.7));
      const fall = ramp(now, 2.4, 0.8);
      const settle = ramp(now, 3.6, 0.8);
      for (let i = 0; i < N; i++) {
        for (let j = 0; j < N; j++) {
          const [x, z] = [(i - (N - 1) / 2) * 0.8, (j - (N - 1) / 2) * 0.8];
          const height = running(step, i, j) * mix(1, 0.5, settle);
          const added = entry(step + 1, i, j) * scale;
          frame.box([x, height / 2, z], [0.36, height / 2, 0.36], 0.08);
          if (appear > 0.01) {
            frame.box([x, mix(2.75, height, fall) + added / 2, z], [0.36 * appear, added / 2, 0.36 * appear], mix(0.62, 0.08, settle));
          }
        }
      }
    },
  };

  // A sheet of sixteen panels folds in half four times.
  scenes.sheet = {
    fit: [7, 5.2],
    rest: 1.2,
    camera: { ...ISOMETRIC, target: [0, 0.6, 0], reach: 5, ground: 0 },
    draw(frame, t) {
      const FOLD = 1.25;
      const PAUSE = 0.4;
      const THICK = 0.085;
      const LENGTH = 4 * (FOLD + PAUSE);
      const time = t % (LENGTH + 5);
      const clock = time < LENGTH + 1.4 ? time : LENGTH * (1 - ramp(time, LENGTH + 1.4, 2.8));
      const folds = [[0, 2], [2, 2], [0, 1], [2, 1]].map(([axis, hinge], k) => {
        const done = ramp(clock, k * (FOLD + PAUSE) + PAUSE, FOLD);
        return { axis, hinge, done, height: THICK * 2 ** k, cos: Math.cos(Math.PI * done), sin: Math.sin(Math.PI * done) };
      });
      const progress = folds.reduce((sum, { done }) => sum + done / 4, 0);
      this.fit = [mix(7, 3.9, progress), mix(5.2, 2.9, progress)];
      const center = [2, 0, 2];
      for (const { axis, hinge, done } of folds) center[axis] = mix(center[axis], hinge / 2, done);

      // The half beyond the hinge turns over the other one and lands on top.
      const fold = (panel, { axis, hinge, height, cos, sin }) => {
        if (panel[0][axis] < hinge) return panel;
        const turn = (v) => {
          const r = v.slice();
          r[axis] = v[axis] * cos - v[1] * sin;
          r[1] = v[axis] * sin + v[1] * cos;
          return r;
        };
        const origin = [0, height, 0];
        origin[axis] = hinge;
        const [p, ...axes] = panel;
        return [add(turn(add(p, origin, -1)), origin), ...axes.map(turn)];
      };
      for (let i = 0; i < 4; i++) {
        for (let j = 0; j < 4; j++) {
          const flat = [[i + 0.5, THICK / 2, j + 0.5], [0.485, 0, 0], [0, THICK * 0.42, 0], [0, 0, 0.485]];
          const [p, u, v, w] = folds.reduce(fold, flat);
          const at = add(p, center, -1);
          frame.slab(at, u, v, w, 0.05);
          frame.slab(at, u.map((x) => x * 0.17), v.map((x) => x * 1.1), w.map((x) => x * 0.17), 1);
        }
      }
    },
  };

  // Three bars lock around a token. If one of them leaves, there is no token.
  scenes.token = {
    fit: [6, 5.6],
    rest: 1,
    camera: { ...ISOMETRIC, pitch: 0.6, target: [0.25, 0.1, 0.25], reach: 5.5, ground: -1.62 },
    draw(frame, t) {
      const CYCLE = 5;
      const h = 0.43;
      const now = t % CYCLE;
      const leaving = Math.floor(t / CYCLE) % 3;
      const out = ramp(now, 1.9, 0.8) * (1 - ramp(now, 3.3, 0.8));
      const token = 1 - ramp(now, 1.6, 0.35) + ramp(now, 4.1, 0.4);
      [[[0, h, -h], 0.04], [[-h, 0, h], 0.3], [[h, -h, 0], 0.55]].forEach(([center, tone], axis) => {
        const half = [h * 0.99, h * 0.99, h * 0.99];
        half[axis] = 1.6;
        if (axis === leaving) center[axis] += out * 1.25;
        frame.box(center, half, tone);
      });
      if (token > 0.02) frame.ball([h, h, h], 0.41 * token, 1);
    },
  };

  // The vote is where the curve meets the axis. The points of one party fit many curves, all of them fit only one.
  scenes.vote = {
    fit: [10.6, 7.6],
    begin: 9,
    rest: 11,
    fixed: true,
    camera: { yaw: 0, pitch: 0, target: [0.1, 0, 0], reach: 8 },
    draw(frame, t) {
      const [START, END] = [-4.6, 4.8];
      const FRONT = [0, 0, 1];
      const PARTIES = [[1, 3], [2], [0, 4]];
      const TURN = 2.8;
      const xs = [-3.5, -1.55, 0.35, 2, 3.75];
      const now = t % (3 * TURN + 5);
      const shown = PARTIES.map((_, i) => ramp(now, i * TURN, 0.5) * (1 - ramp(now, (i + 1) * TURN - 0.4, 0.5)));
      const all = ramp(now, 3 * TURN, 0.7) * (1 - ramp(now, 3 * TURN + 4.3, 0.6));

      // Chebyshev polynomials keep every curve of degree four inside the frame.
      const curve = (weights) => (x) => {
        const u = x / 5;
        const terms = [1, u, 2 * u * u - 1, 4 * u ** 3 - 3 * u, 8 * u ** 4 - 8 * u * u + 1];
        return terms.reduce((sum, value, i) => sum + value * weights[i], 0);
      };
      const vote = curve([0.1, 0.5, -0.35, -0.75, 1.35]);
      const sample = (f) => Array.from({ length: 95 }, (_, i) => mix(START, END, i / 94)).map((x) => [x, f(x), 0]);

      frame.stroke([[START, -3.4, 0], [START, 3.4, 0]], 0.04, 0.35, FRONT);
      PARTIES.forEach((party, i) => {
        if (shown[i] < 0.01) return;
        for (let k = 0; k < 28; k++) {
          const other = curve([0, 0.9, 0.9, 1.1, 1.1].map((size, j) =>
            size * 1.5 * (noise(k * 9 + j * 3 + i) - 0.5) + 0.16 * Math.sin(t * 0.7 + k * 1.7 + j)));
          const [a, b] = [xs[party[0]], xs[party[party.length - 1]]];
          const [da, db] = [vote(a) - other(a), vote(b) - other(b)];
          const slope = a === b ? 0 : (db - da) / (b - a);
          frame.stroke(sample((x) => other(x) + da + slope * (x - a)), 0.036, 0.3 * shown[i], FRONT);
        }
      });
      if (all > 0.01) {
        frame.stroke(sample(vote), 0.1, all, FRONT);
        frame.ball([START, vote(START), 0.4], 0.17 * all, 1);
      }
      xs.forEach((x, m) => {
        const owner = PARTIES.findIndex((party) => party.includes(m));
        const size = Math.max(shown[owner], all);
        if (size > 0.02) frame.ball([x, vote(x), 0.4], 0.25 * size, [0.95, 0.5, 0.1][owner]);
      });
      this.labels = [[START + 0.75, vote(START) + 0.35, 0]];
      this.labelled = all;
    },
  };

  // Shor's algorithm on a discrete logarithm of order 23. The height is the probability of each outcome.
  scenes.quantum = {
    fit: [34, 24],
    begin: 6.6,
    rest: 7.4,
    camera: { ...ISOMETRIC, target: [0, 2.2, 0], reach: 18, ground: 0 },
    draw(frame, t) {
      const ORDER = 23;
      const KEY = 5;
      const CYCLE = 12;
      const now = t % CYCLE;
      const restart = 1 - ramp(now, 10.6, 1.2);
      const terms = 1 + (ORDER - 1) * ramp(now, 0.8, 5.6) * restart;
      const measured = ramp(now, 8.4, 0.6) * restart;
      const outcome = 5 + Math.floor(noise(Math.floor(t / CYCLE) + 1) * 13);
      const probability = Array.from({ length: ORDER }, (_, k) => {
        let [re, im] = [0, 0];
        for (let j = 0; j < terms; j++) {
          const weight = Math.min(1, terms - j);
          re += weight * Math.cos((2 * Math.PI * j * k) / ORDER);
          im += weight * Math.sin((2 * Math.PI * j * k) / ORDER);
        }
        return (re * re + im * im) / (terms * ORDER);
      });
      for (let c = 0; c < ORDER; c++) {
        for (let d = 0; d < ORDER; d++) {
          const seen = c === outcome && d === (KEY * c) % ORDER;
          const p = probability[modulo(KEY * c - d, ORDER)] * (seen ? 1 : 1 - measured);
          const height = 0.25 + p * 6.4;
          const tone = 0.02 + p * (seen ? mix(0.62, 0.98, measured) : 0.62);
          frame.box([c - (ORDER - 1) / 2, height / 2, d - (ORDER - 1) / 2], [0.47, height / 2, 0.47], clamp(tone));
        }
      }
    },
  };

  const HILLS = [[-5, -4, 2, 3.4], [5.5, -6, 1.6, 3.6], [-6.5, 6, 1.8, 3.8], [2, 1.5, 1.5, 3], [8, 5, 1.5, 3.2], [0, -9, 1.4, 3]];
  const VALLEYS = [[4.6, 6.8, -2.7, 2.2], [-1.5, -2.5, -1.1, 2.4], [-8.5, 0.5, -1, 2.2], [9, -1, -1.2, 2.2]];
  // Height of the terrain and its gradient.
  function relief(x, z) {
    let [y, dx, dz] = [2.7, 0, 0];
    for (const [cx, cz, height, spread] of [...HILLS, ...VALLEYS]) {
      const part = height * Math.exp(-((x - cx) ** 2 + (z - cz) ** 2) / (2 * spread * spread));
      y += part;
      dx -= (part * (x - cx)) / (spread * spread);
      dz -= (part * (z - cz)) / (spread * spread);
    }
    return [Math.max(0.2, y), dx, dz];
  }

  // Many searches start at random and run downhill. Few of them reach the deepest valley.
  scenes.search = {
    fit: [34, 24],
    begin: 0.6,
    rest: 3.4,
    camera: { ...ISOMETRIC, target: [0, 2.2, 0], reach: 18, ground: 0 },
    N: 23,
    descend(id) {
      let [x, z, vx, vz] = [noise(id * 3.3) * 19 - 9.5, noise(id * 7.7 + 2) * 19 - 9.5, 0, 0];
      return Array.from({ length: 260 }, () => {
        const [, dx, dz] = relief(x, z);
        vx = vx * 0.86 - dx * 0.03;
        vz = vz * 0.86 - dz * 0.03;
        x = clamp(x + vx, -9.8, 9.8);
        z = clamp(z + vz, -9.8, 9.8);
        return [x, z];
      });
    },
    draw(frame, t) {
      const CYCLE = 9;
      const COUNT = 24;
      const { N } = this;
      const middle = (N - 1) / 2;
      const round = Math.floor(t / CYCLE);
      const now = t % CYCLE;
      const show = ramp(now, 0, 0.7) * (1 - ramp(now, CYCLE - 0.8, 0.7));
      this.heights ??= Float32Array.from({ length: N * N }, (_, k) => relief((k % N) - middle, Math.floor(k / N) - middle)[0]);
      if (this.round !== round) {
        this.round = round;
        this.paths = Array.from({ length: COUNT }, (_, i) => this.descend(round * COUNT + i));
      }
      const cell = ([x, z]) => Math.round(z + middle) * N + Math.round(x + middle);
      const trail = new Float32Array(N * N);
      this.paths.forEach((path, i) => {
        const age = clamp((now - 0.6 - noise(i) * 1.6) * 44, 0, path.length - 1);
        for (let k = 0; k <= age; k++) trail[cell(path[k])] = Math.max(trail[cell(path[k])], clamp(1 - (age - k) / 110) * 0.5 * show);
        const at = path[Math.floor(age)];
        if (show > 0.02) frame.ball([at[0], this.heights[cell(at)] + 0.42, at[1]], 0.42 * show, 1);
      });
      this.heights.forEach((y, k) => {
        frame.box([(k % N) - middle, y / 2, Math.floor(k / N) - middle], [0.48, y / 2, 0.48], clamp(0.36 - y * 0.09) + trail[k]);
      });
    },
  };

  // One noisy point rounded to the lattice with a given basis. The grey tile holds the points that round to its center.
  function decoder(basis) {
    return {
      fit: [4.7, 4.1],
      still: true,
      fixed: true,
      camera: { yaw: 0, pitch: 1.05, target: [0, 0, 0], reach: 6, ground: 0 },
      draw(frame) {
        const angle = (slider.valueAsNumber * Math.PI) / 180;
        const noisy = [0.42 * Math.cos(angle), 0, 0.42 * Math.sin(angle)];
        const [a, b] = basis.map((v) => onPlane(v));
        const det = a[0] * b[2] - a[2] * b[0];
        const u = Math.round((noisy[0] * b[2] - noisy[2] * b[0]) / det);
        const v = Math.round((noisy[2] * a[0] - noisy[0] * a[2]) / det);
        const at = (s, r, y = 0.002) => [a[0] * s + b[0] * r, y, a[2] * s + b[2] * r];
        frame.fill([at(u - 0.5, v - 0.5), at(u + 0.5, v - 0.5), at(u + 0.5, v + 0.5), at(u - 0.5, v + 0.5)], 0.22);
        for (let i = -12; i <= 12; i++) {
          frame.stroke([at(i - 0.5, -14), at(i - 0.5, 14)], 0.016, 0.35);
          frame.stroke([at(-14, i - 0.5), at(14, i - 0.5)], 0.016, 0.35);
        }
        for (let m = -7; m <= 7; m++) {
          for (let n = -7; n <= 7; n++) frame.ball(onPlane([m, n], 0.12), 0.12, m || n ? 0.12 : 1);
        }
        const decoded = at(u, v, 0.003);
        const ring = Array.from({ length: 33 }, (_, i) => add(decoded, [0.25 * Math.cos((i * Math.PI) / 16), 0, 0.25 * Math.sin((i * Math.PI) / 16)]));
        frame.stroke(ring, 0.04, 1);
        frame.stroke([[0, 0.003, 0], [noisy[0], 0.003, noisy[2]]], 0.03, 1);
        frame.ball([noisy[0], 0.07, noisy[2]], 0.07, 1);
        this.result = u || v ? 'Wrong point' : 'Right point';
      },
    };
  }
  scenes.short = decoder([[1, 0], [0, 1]]);
  scenes.long = decoder([[2, 1], [1, 1]]);

  const slider = document.getElementById('noise');
  const root = document.documentElement;
  if (!window.studio) {
    root.classList.add('stills');
    return;
  }

  const FPS = 30;
  const MOST_PIXELS = 450000;
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  let playing = !still.matches;

  const figures = [...document.querySelectorAll('[data-scene]')].map((stage) => {
    const canvas = document.createElement('canvas');
    const label = stage.querySelector('img')?.alt ?? stage.dataset.label;
    if (label) {
      canvas.setAttribute('role', 'img');
      canvas.setAttribute('aria-label', label);
    } else {
      canvas.setAttribute('aria-hidden', 'true');
    }
    stage.prepend(canvas);
    const box = stage.closest('figure') ?? stage;
    const scene = scenes[stage.dataset.scene];
    return {
      stage,
      canvas,
      scene,
      context: canvas.getContext('2d', { alpha: false }),
      labels: [...stage.querySelectorAll('.tag')],
      output: box.querySelector('[data-status]') ?? stage.parentElement.querySelector('output'),
      time: (still.matches ? scene.rest : scene.begin) ?? 0,
      turn: 0,
      visible: false,
    };
  });

  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

  function paint(figure) {
    const { scene, canvas, context, labels, output } = figure;
    if (!figure.cell || !figure.visible) return;
    const frame = new window.studio.Frame();
    scene.draw(frame, figure.time);
    const camera = {
      ...scene.camera,
      yaw: scene.camera.yaw + figure.turn,
      unit: Math.max(scene.fit[0] / canvas.width, scene.fit[1] / canvas.height),
    };
    window.studio.render(context, frame, camera, figure.colors);
    labels.forEach((label, i) => {
      const [x, y] = window.studio.project(scene.labels[i], camera, canvas.width, canvas.height);
      label.style.transform = `translate(${Math.round(x * figure.cell)}px, ${Math.round(y * figure.cell)}px) translate(-50%, -50%)`;
      label.style.opacity = scene.labelled ?? 1;
    });
    const text = scene.status ?? scene.result;
    if (output && text && output.textContent !== text) output.textContent = text;
  }

  function repaint(figure) {
    const style = getComputedStyle(figure.stage);
    const [paper, ink] = ['--paper', '--ink'].map((name) => rgb(style.getPropertyValue(name).trim()));
    figure.colors = { paper, ink, dark: paper[0] < 0.5 };
    paint(figure);
  }

  function resize(figure) {
    const { clientWidth, clientHeight } = figure.stage;
    if (!clientWidth) return;
    const ratio = window.devicePixelRatio || 1;
    const area = clientWidth * clientHeight * ratio * ratio;
    const fine = clientWidth < 240 ? 1 : 1.5;
    const size = Math.max(Math.ceil(fine), Math.round(fine * ratio), Math.ceil(Math.sqrt(area / MOST_PIXELS)));
    figure.cell = size / ratio;
    figure.canvas.width = Math.floor(clientWidth / figure.cell);
    figure.canvas.height = Math.floor(clientHeight / figure.cell);
    figure.canvas.style.width = `${figure.canvas.width * figure.cell}px`;
    repaint(figure);
  }

  // Moving the window to another screen changes the size of the pixels, but not the size of the page.
  function watchRatio() {
    matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`).addEventListener('change', () => {
      figures.forEach(resize);
      watchRatio();
    }, { once: true });
  }

  let last = 0;
  let request = 0;
  let cost = 0;

  // On slow devices the figures take at most a third of the time.
  function tick(now) {
    request = 0;
    if (now - last < Math.max(1000 / FPS, 3 * cost) - 4) {
      schedule();
      return;
    }
    const seconds = Math.min((now - last) / 1000, 0.1);
    last = now;
    const start = performance.now();
    for (const figure of figures) {
      if (!figure.visible) continue;
      const { scene } = figure;
      const turning = Math.abs(figure.turn) > 0.001 && !figure.drag;
      if (turning) figure.turn *= 0.02 ** seconds;
      if (playing && !scene.still) figure.time += seconds;
      if ((playing && !scene.still) || turning || figure.drag) paint(figure);
    }
    cost = mix(cost, performance.now() - start, 0.2);
    if (figures.some((f) => f.visible && ((playing && !f.scene.still) || f.drag || Math.abs(f.turn) > 0.001))) schedule();
  }

  function schedule() {
    if (!document.hidden) request ||= requestAnimationFrame(tick);
  }

  const watcher = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      const figure = figures.find(({ stage }) => stage === target);
      figure.visible = isIntersecting;
      if (isIntersecting) repaint(figure);
    }
    schedule();
  }, { rootMargin: '80px' });
  const sizes = new ResizeObserver((entries) => {
    for (const { target } of entries) resize(figures.find(({ stage }) => stage === target));
  });

  for (const figure of figures) {
    const { canvas, stage, scene } = figure;
    watcher.observe(stage);
    sizes.observe(stage);
    if (scene.fixed) continue;
    canvas.classList.add('turns');
    canvas.addEventListener('pointerdown', (event) => {
      figure.drag = event.clientX;
      canvas.setPointerCapture(event.pointerId);
      schedule();
    });
    canvas.addEventListener('pointermove', (event) => {
      if (figure.drag === undefined) return;
      figure.turn = clamp(figure.turn + (event.clientX - figure.drag) * 0.006, -0.9, 0.9);
      figure.drag = event.clientX;
    });
    for (const type of ['pointerup', 'pointercancel']) {
      canvas.addEventListener(type, () => {
        figure.drag = undefined;
        schedule();
      });
    }
  }

  watchRatio();
  document.getElementById('decode')?.removeAttribute('hidden');

  const motion = document.getElementById('motion');
  function setPlaying(value) {
    playing = value;
    motion.setAttribute('aria-pressed', String(!playing));
    schedule();
  }
  motion.hidden = false;
  motion.addEventListener('click', () => setPlaying(!playing));
  still.addEventListener('change', () => setPlaying(!still.matches));
  setPlaying(playing);

  const field = figures.find(({ scene }) => scene === scenes.field);
  const again = document.querySelector('[data-again]');
  if (field && again) {
    again.hidden = false;
    again.addEventListener('click', () => {
      scenes.field.deal(Math.random, field.time);
      paint(field);
    });
  }

  slider?.addEventListener('input', () => figures.filter(({ scene }) => scene.result).forEach(paint));
  document.addEventListener('themechange', () => figures.forEach(repaint));
  window.studio.restored = () => figures.forEach(repaint);
  document.addEventListener('visibilitychange', schedule);
})();
