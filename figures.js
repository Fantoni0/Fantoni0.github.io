// The figures of the page. A scene draws itself at any time, given in seconds. Most of them also have something to handle:
// `find` returns what is under the pointer, and `hold`, `move`, `drop` and `press` follow what the visitor does with it.
(function () {
  'use strict';

  const { studio } = window;
  const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
  const mix = (a, b, t) => a + (b - a) * t;
  const blend = (a, b, t) => a.map((x, i) => mix(x, b[i], t));
  const ease = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2);
  const ramp = (t, start, length) => ease(clamp((t - start) / length));
  const add = (a, b, k = 1) => a.map((x, i) => x + k * b[i]);
  const dot = (a, b) => a.reduce((sum, x, i) => sum + x * b[i], 0);
  const distance = (a, b) => Math.hypot(...add(a, b, -1));
  const closest = (list, cost) => list.reduce((best, x) => (cost(x) < cost(best) ? x : best));
  const modulo = (a, n) => ((a % n) + n) % n;
  const noise = (n) => {
    const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return x - Math.floor(x);
  };

  // Follows x inside a range, and gives way less and less outside of it.
  function bend(x, [low, high], give = 0.15) {
    const over = x - clamp(x, low, high);
    return x - over + (over * give) / (give + Math.abs(over));
  }

  // A number that travels from one value to another.
  const glide = (from, to, start = 0, length = 0) => ({ from, to, start, end: start + length });
  const follow = ({ from, to, start, end }, t) => (t < end ? mix(from, to, ramp(t, start, end - start)) : to);

  const ISOMETRIC = { yaw: Math.PI / 4, pitch: Math.PI / 6 };
  const corners = (a, b) => Array.from({ length: 8 }, (_, i) => a.map((x, k) => ((i >> k) & 1 ? b[k] : x)));

  // The points of the lattice are pairs of integers over this basis.
  const SHORT = [[1, 0.17], [-0.3, 1.03]];
  const onPlane = ([m, n], y = 0) => [m * SHORT[0][0] + n * SHORT[1][0], y, m * SHORT[0][1] + n * SHORT[1][1]];
  const LATTICE = { cellA: SHORT[0], cellB: SHORT[1] };
  const RADIUS = 0.17;
  const PANORAMA = {
    yaw: 0.42, pitch: 0.46, target: [1.83, 0, -0.82], perspective: true, distance: 16, fog: [14.5, 21.5],
    lattice: { ...LATTICE, radius: RADIUS },
  };

  // LLL in two dimensions, on integer coordinates over SHORT. Returns the basis after each operation.
  function reduce(basis) {
    const inner = (a, b) => dot(onPlane(a), onPlane(b));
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

  const key = ([m, n]) => m * 64 + n;
  function pearls(frame, tone, marks = new Map()) {
    for (let m = -30; m <= 30; m++) {
      for (let n = -30; n <= 30; n++) {
        const p = onPlane([m, n], RADIUS);
        if (Math.hypot(p[0], p[2]) < 24) frame.ball(p, RADIUS, marks.get(key([m, n])) ?? tone);
      }
    }
  }

  const scenes = {};

  // A field of lattice points while LLL shortens its basis. Each arrow can move to any point that still gives a basis.
  scenes.field = {
    fit: [9, 4.4],
    rest: 1.9,
    turn: 0.5,
    tilt: [-0.14, 0.4],
    grip: 1.2,
    camera: { ...PANORAMA, offset: [0, -0.12] },
    HOLD: 1.7,
    focus: glide(0, 0),
    play(steps, t) {
      Object.assign(this, { steps, start: t, end: t + steps.length * this.HOLD });
    },
    deal(t, random = Math.random) {
      this.slide = undefined;
      this.play(scramble(random), t);
    },
    step(t) {
      const { steps, start, HOLD } = this;
      const index = Math.min(Math.floor((t - start) / HOLD), steps.length - 1);
      const [from, to] = [steps[index], steps[Math.min(index + 1, steps.length - 1)]];
      const moved = ramp(t - start - index * HOLD, 0.9, 0.8);
      return { index, from, to, moved, nearest: moved < 0.5 ? from : to };
    },
    draw(frame, t, camera) {
      if (!this.steps) this.deal(0, seeded(4));
      else if (!this.held && t > this.end + 4) this.deal(t);
      const { held, slide, steps } = this;
      const { index, from, to, moved, nearest } = this.step(t);
      const basis = from[0] === to[0] ? from.map((b, i) => blend(b, to[i], moved)) : nearest;
      const tips = basis.map((b) => onPlane(b, RADIUS));
      if (held) tips[held.i] = held.at;
      else if (slide && t < slide.end) tips[slide.i] = blend(slide.from, tips[slide.i], ramp(t, slide.start, slide.end - slide.start));

      const focus = follow(this.focus, t);
      const marks = new Map(this.options?.map((p) => [key(p), mix(0.3, 0.85, focus)]));
      marks.set(key([0, 0]), 1);
      if (held) for (const p of [held.near, held.other]) marks.set(key(p), 1);
      else if (moved === 0 || moved === 1) for (const p of basis) marks.set(key(p), 1);
      pearls(frame, mix(0.3, 0.04, focus), marks);

      const [a, b] = tips.map(([x, , z]) => [x, 0, z]);
      frame.tile([0, 0.004, 0], a, b, 0.16);
      const calm = held ? 1 : Math.abs(2 * moved - 1);
      [a, b].forEach(([x, , z], i) => frame.ring([x, 0.004, z], 0.38, 0.03, ((held ?? this.hover)?.i === i ? 1 : 0.4) * calm));
      frame.above = true;
      for (const tip of tips) frame.arrow([0, RADIUS, 0], tip, 0.055, camera);

      const longest = `Longest vector ${Math.max(...tips.map(([x, , z]) => Math.hypot(x, z))).toFixed(1)}.`;
      if (held) this.status = longest;
      else this.status = `${steps.length > 1 ? `Step ${index} of ${steps.length - 1}.` : 'Already reduced.'} ${longest}`;

      // Each label goes beyond the tip, on the side away from the other vector as seen on the screen.
      const [right, up] = studio.axes(camera);
      const seen = (v) => {
        const [x, y] = [right, up].map((axis) => v[0] * axis[0] + v[2] * axis[2]);
        return [x / Math.hypot(x, y), y / Math.hypot(x, y)];
      };
      this.labels = [tips, [...tips].reverse()].map(([v, other]) => {
        const [[x, y], [ox, oy]] = [seen(v), seen(other)];
        const side = Math.sign(ox * y - oy * x);
        return add(add(v, right, 0.4 * (x - side * y)), up, 0.4 * (y + side * x));
      });
    },
    find(pointer, t) {
      const i = pointer.nearest(this.step(t).nearest.map((b) => onPlane(b, RADIUS)), 0.4);
      return i < 0 ? undefined : { id: i, i, lock: true };
    },
    hold(pointer, { i }, t) {
      const basis = this.step(t).nearest;
      const other = basis[1 - i];
      const visible = (step) => step.every((v) => pointer.sees(onPlane(v, RADIUS)));
      const options = [basis[i]];
      for (let m = -9; m <= 9; m++) {
        for (let n = -9; n <= 9; n++) {
          if (Math.abs(m * other[1] - n * other[0]) !== 1) continue;
          if (reduce(i ? [other, [m, n]] : [[m, n], other]).every(visible)) options.push([m, n]);
        }
      }
      this.held = { i, other };
      this.play([basis], t);
      this.options = options;
      this.focus = glide(0, 1, t, 0.25);
    },
    move(pointer) {
      const { held } = this;
      held.at = pointer.floor(RADIUS);
      held.near = closest(this.options, (p) => distance(onPlane(p, RADIUS), held.at));
    },
    drop(t) {
      const { i, other, near, at } = this.held;
      this.held = undefined;
      this.slide = { i, from: at, start: t, end: t + 0.3 };
      this.focus = glide(1, 0, t, 0.4);
      this.play(reduce(i ? [other, near] : [near, other]), t);
      this.until = this.end;
    },
  };

  scenes.night = {
    fit: [9, 4],
    turn: 0.6,
    tilt: [-0.14, 0.4],
    grip: 1.2,
    drift: 0.012,
    camera: { ...PANORAMA, offset: [0, -0.1] },
    draw: (frame) => pearls(frame, 0.92),
  };

  // One point falls between the points of the lattice. If it moves, it lands on the closest one and jumps out again.
  scenes.lost = {
    fit: [9, 4.4],
    turn: 0.6,
    tilt: [-0.14, 0.4],
    grip: 1.2,
    drift: 0.012,
    camera: { ...PANORAMA, target: [0, 0, 0], offset: [0, -0.12] },
    way: { from: onPlane([0.5, 0.5], RADIUS), to: onPlane([0.5, 0.5], RADIUS), start: 0, end: 0 },
    where(t) {
      const { from, to, start, end } = this.way;
      return this.held ? this.held.at : t < end ? blend(from, to, ramp(t, start, end - start)) : to;
    },
    draw(frame, t) {
      const { cell } = this;
      if (cell && !this.held && t > this.way.end + 2) {
        this.way = { from: this.way.to, to: onPlane(add(cell, [0.5, 0.5]), RADIUS), start: t, end: t + 0.7 };
        this.cell = undefined;
      }
      const at = this.where(t);
      const landed = this.cell && !this.held && t >= this.way.end;
      pearls(frame, 0.3, landed ? new Map([[key(this.cell), 1]]) : undefined);
      if (!landed) frame.ball(at, RADIUS, 1);
      this.camera.lattice = { ...LATTICE, radius: RADIUS, loose: [...at, RADIUS] };
    },
    find(pointer, t) {
      return pointer.nearest([this.where(t)], 0.4) < 0 ? undefined : { id: 0, lock: true };
    },
    hold(pointer, handle, t) {
      this.held = { at: this.where(t) };
    },
    move(pointer) {
      this.held.at = pointer.floor(RADIUS);
    },
    drop(t) {
      const { at } = this.held;
      this.held = undefined;
      const points = Array.from({ length: 1521 }, (_, i) => [(i % 39) - 19, Math.floor(i / 39) - 19]);
      this.cell = closest(points, (p) => distance(onPlane(p, RADIUS), at));
      this.way = { from: at, to: onPlane(this.cell, RADIUS), start: t, end: t + 0.3 };
      this.until = t + 3;
    },
  };

  // The nodes of a binary tree over a square of sixteen leaves.
  const LEVELS = [[4, 4], [2, 4], [2, 2], [1, 2], [1, 1]];
  const node = (level, x, z) => {
    const [nx, nz] = LEVELS[level];
    return [(((x + 0.5) * 4) / nx - 2) * 1.5, level * 1.2 + 0.32, (((z + 0.5) * 4) / nz - 2) * 1.5];
  };
  const parent = (level, x, z) => (LEVELS[level][0] > LEVELS[level + 1][0] ? [x >> 1, z] : [x, z >> 1]);
  const leaf = (slot) => node(0, slot % 4, slot >> 2);
  function pathFrom(slot) {
    const path = [[slot % 4, slot >> 2]];
    for (let level = 0; level < 4; level++) path.push(parent(level, ...path[level]));
    return path;
  }

  // Merkle tree. Every new leaf changes the nodes on its path to the root, and so does a leaf that moves.
  scenes.tree = {
    fit: [9.6, 7.9],
    hull: [...corners([-2.9, 0, -2.9], [2.9, 0.6, 2.9]), [0, 5.6, 0]],
    rest: 13.2,
    camera: { ...ISOMETRIC, target: [0, 2.2, 0], reach: 6.5, ground: 0 },
    ORDER: [5, 10, 0, 15, 6, 9, 3, 12, 1, 14, 7, 8, 2, 13, 4, 11],
    lights: [],
    next: 0,
    light(slot, t, pace) {
      for (const light of this.lights) light.end = Math.min(light.end, t);
      this.lights = this.lights.filter(({ end }) => end > t - 1);
      if (slot !== undefined) this.lights.push({ path: pathFrom(slot), start: t, end: Infinity, pace });
    },
    step(t) {
      this.notes = this.notes.filter(({ gone = Infinity }) => t < gone + 1);
      if (this.notes.length === 12) {
        for (const note of this.notes.slice(4)) note.gone = t;
        this.light(undefined, t, 0);
        this.next = t + 1.8;
      } else {
        const free = this.ORDER.find((slot) => this.notes.every((note) => note.slot !== slot));
        const [x, y, z] = leaf(free);
        this.notes.push({ slot: free, born: t, from: [x, y + 1.5, z], start: t });
        this.light(free, t + 0.5, 0.22);
        this.next = t + (this.notes.length < 12 ? 2.8 : 3.8);
      }
    },
    draw(frame, t) {
      this.notes ??= this.ORDER.slice(0, 4).map((slot) => ({ slot, born: -1, from: leaf(slot), start: -1 }));
      while (!this.held && t >= this.next) this.step(this.next);
      const { held, hover } = this;
      const heat = (level, x, z) => Math.max(0, ...this.lights.map(({ path, start, end, pace }) =>
        path[level][0] === x && path[level][1] === z ? ramp(t, start + level * pace, 0.35) * (1 - ramp(t, end + level * 0.06, 0.4)) : 0));

      LEVELS.forEach(([nx, nz], level) => {
        for (let x = 0; x < nx; x++) {
          for (let z = 0; z < nz; z++) {
            const p = node(level, x, z);
            const warm = heat(level, x, z);
            if (level === 0) frame.box([p[0], 0.02, p[2]], [0.6, 0.02, 0.6], held?.slot === z * 4 + x ? 0.45 : 0.02);
            else frame.box(p, [0.19 + level * 0.035, 0.19 + level * 0.035, 0.19 + level * 0.035], mix(0.12, 1, warm));
            if (level < 4) frame.rod(p, node(level + 1, ...parent(level, x, z)), 0.028 + 0.022 * warm, mix(0.14, 1, warm));
          }
        }
      });
      for (const note of this.notes) {
        const { slot, born, from, start, gone = Infinity } = note;
        const lifted = held?.note === note;
        const size = ramp(t, born, 0.3) * (1 - ramp(t, gone, 1));
        if (size < 0.01) continue;
        const [x, y, z] = lifted ? held.at : blend(from, leaf(slot), ramp(t, start, 0.5));
        const tone = lifted ? 1 : mix(hover?.note === note ? 0.5 : 0.2, 1, heat(0, slot % 4, slot >> 2));
        frame.box([x, y - 0.28 * (1 - size), z], [0.29 * size, 0.28 * size, 0.29 * size], tone);
      }
    },
    find(pointer) {
      const notes = this.notes.filter(({ gone }) => gone === undefined);
      const note = notes[pointer.nearest(notes.map(({ slot }) => leaf(slot)), 0.4)];
      return note && { id: note.slot, note, lock: true };
    },
    hold(pointer, { note }, t) {
      this.held = { note, slot: note.slot };
      this.light(note.slot, t, 0.05);
    },
    move(pointer, t) {
      const { held } = this;
      const [x, , z] = pointer.floor(1);
      held.at = [clamp(x, -2.9, 2.9), 1, clamp(z, -2.9, 2.9)];
      const free = this.ORDER.filter((slot) => slot === held.note.slot || this.notes.every((note) => note.slot !== slot));
      const slot = closest(free, (s) => distance(leaf(s), held.at));
      if (slot === held.slot) return;
      held.slot = slot;
      this.light(slot, t, 0.05);
    },
    drop(t) {
      const { note, slot, at } = this.held;
      this.held = undefined;
      Object.assign(note, { slot, from: at, start: t });
      this.next = Math.max(this.next, t + 4);
      this.until = t + 1.2;
    },
    press(pointer, handle, t) {
      if (!handle) return;
      this.light(handle.note.slot, t, 0.15);
      this.next = Math.max(this.next, t + 4);
      this.until = t + 1.2;
    },
  };

  // Folding. A multiple of each new matrix lands on the running one.
  scenes.matrices = {
    fit: [8.6, 7.4],
    hull: corners([-2.4, 0, -2.4], [2.4, 4, 2.4]),
    first: 0.6,
    rest: 1,
    camera: { ...ISOMETRIC, target: [0, 1.95, 0], reach: 5.5, ground: 0 },
    HOVER: 2.75,
    renew(round, t) {
      Object.assign(this, { round, born: t, fall: glide(0, 1, t + 2.2, 1.1) });
    },
    where(t) {
      return this.held ? this.held.fall : follow(this.fall, t);
    },
    draw(frame, t) {
      const N = 6;
      if (!this.fall) this.renew(0, 0);
      while (!this.held && t > this.fall.end + 1.6) {
        if (this.fall.to) this.renew(this.round + 1, this.fall.end + 1.6);
        else this.fall = glide(0, 1, this.fall.end + 1.6, 1.1);
      }
      const { round, born, held, HOVER } = this;
      const entry = (m, i, j) => 0.15 + 1.35 * noise(m * 57 + i * 13.7 + j * 3.1);
      const running = (i, j) => [0, 1, 2, 3, 4].reduce((sum, k) => sum + entry(round - k, i, j) * 0.5 ** (k + 1), 0);
      const appear = ramp(t, born, 0.7);
      const fall = this.where(t);
      const settle = this.fall.to && !held ? ramp(t, this.fall.end + 0.3, 0.8) : 0;
      for (let i = 0; i < N; i++) {
        for (let j = 0; j < N; j++) {
          const [x, z] = [(i - (N - 1) / 2) * 0.8, (j - (N - 1) / 2) * 0.8];
          const height = running(i, j) * mix(1, 0.5, settle);
          const added = entry(round + 1, i, j) * mix(1, 0.5, clamp(fall));
          frame.box([x, height / 2, z], [0.36, height / 2, 0.36], 0.08);
          if (appear < 0.01) continue;
          const tone = mix(held || this.hover ? 0.78 : 0.62, 0.08, settle);
          frame.box([x, mix(HOVER, height, fall) + added / 2, z], [0.36 * appear, added / 2, 0.36 * appear], tone);
        }
      }
    },
    find(pointer, t) {
      const fall = this.where(t);
      if (fall > 0.9 || t < this.born + 0.7) return undefined;
      return pointer.hits([0, mix(this.HOVER, 0.7, fall) + 0.6, 0], [2.4, 0.75, 2.4]) < Infinity ? { id: 0 } : undefined;
    },
    hold(pointer, handle, t) {
      const fall = this.where(t);
      this.held = { fall, from: fall, y: pointer.along([0, 0, 0], [0, 1, 0]) };
    },
    move(pointer) {
      const { held } = this;
      held.fall = Math.min(1, bend(held.from + (held.y - pointer.along([0, 0, 0], [0, 1, 0])) / 2, [0, 1], 0.12));
    },
    drop(t) {
      const { fall } = this.held;
      this.held = undefined;
      this.fall = fall > 0.3 ? glide(fall, 1, t, 0.15 + 0.7 * (1 - fall)) : glide(fall, 0, t, 0.4);
      this.until = this.fall.end + (this.fall.to ? 2.4 : 0);
    },
    press(pointer, handle, t) {
      if (!handle) return;
      this.fall = glide(this.where(t), 1, t, 0.9);
      this.until = this.fall.end + 2.4;
    },
  };

  // A sheet of sixteen panels folds in half four times. The clock counts the folds, and its fraction is the angle of the next one.
  scenes.sheet = {
    fit: [7, 5.2],
    rest: 1.2,
    camera: { ...ISOMETRIC, target: [0, 0.6, 0], reach: 5, ground: 0 },
    FOLDS: [[0, 2], [2, 2], [0, 1], [2, 1]],
    clock: glide(0, 0),
    next: 0.4,
    shown: 0,
    last: 0,
    center: [2, 0, 2],
    step(t) {
      const n = this.clock.to;
      this.clock = n < 4 ? glide(n, n + 1, t, 1.25) : glide(4, 0, t, 2.8);
      this.next = this.clock.end + [0.4, 0.4, 0.4, 1.6, 2][n];
    },
    draw(frame, t) {
      const THICK = 0.085;
      while (!this.held && t >= this.next) this.step(this.next);
      const clock = this.held ? this.held.clock : follow(this.clock, t);

      // The view closes in as the sheet gets smaller, but it stays still while the sheet is held.
      if (!this.held) this.shown = mix(clock, this.shown, Math.exp(-7 * Math.max(t - this.last, 0)));
      this.last = t;
      this.center = [2, 0, 2];
      this.FOLDS.forEach(([axis, hinge], k) => {
        this.center[axis] = mix(this.center[axis], hinge / 2, clamp(this.shown - k));
      });
      this.fit = [mix(7, 3.9, this.shown / 4), mix(5.2, 2.9, this.shown / 4)];
      const half = [0, 2].map((axis) => 2 * this.FOLDS.reduce((size, [a], k) => (a === axis && this.shown > k + 0.5 ? size / 2 : size), 1));
      this.half = half;
      this.hull = corners([-half[0], 0, -half[1]], [half[0], 0.4, half[1]]);

      // The half beyond the hinge turns over the other one and lands on top.
      const folds = this.FOLDS.map(([axis, hinge], k) => {
        const angle = Math.PI * clamp(clock - k);
        return { axis, hinge, height: THICK * 2 ** k, cos: Math.cos(angle), sin: Math.sin(angle) };
      });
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
          const at = add(p, this.center, -1);
          frame.slab(at, u, v, w, this.held || this.hover ? 0.12 : 0.05);
          frame.slab(at, u.map((x) => x * 0.17), v.map((x) => x * 1.1), w.map((x) => x * 0.17), 1);
        }
      }
    },
    find(pointer) {
      const [x, , z] = pointer.floor(0.1);
      return Math.abs(x) < this.half[0] + 0.1 && Math.abs(z) < this.half[1] + 0.1 ? { id: 0 } : undefined;
    },
    // Folds the next half or opens the last one, whichever goes in the direction of the drag.
    hold(pointer, handle, t, from) {
      const clock = follow(this.clock, t);
      let k = Math.floor(clock);
      const pull = (n, sign) => {
        const step = [0, 0, 0];
        step[this.FOLDS[n][0]] = sign;
        const [[ax, ay], [bx, by]] = [[0, 0, 0], step].map((p) => pointer.place(p));
        return ((pointer.x - from.x) * (bx - ax) + (pointer.y - from.y) * (by - ay)) / Math.hypot(bx - ax, by - ay);
      };
      if (clock === k && k > 0 && (k === 4 || pull(k - 1, 1) > pull(k, -1))) k--;
      const [axis, hinge] = this.FOLDS[k];
      const spot = from.floor(0.1);
      const radius = clamp(Math.abs(spot[axis] + this.center[axis] - hinge), hinge * 0.4, hinge);
      this.held = { k, clock, axis, hinge, spot, radius };
    },
    // Finds the angle that leaves the held spot closest to the pointer.
    move(pointer) {
      const { k, axis, hinge, spot, radius } = this.held;
      const gap = (angle) => {
        const p = spot.slice();
        p[axis] = hinge + radius * Math.cos(angle) - this.center[axis];
        p[1] = radius * Math.sin(angle);
        return pointer.to(p);
      };
      let angle = closest(Array.from({ length: 61 }, (_, i) => (i * Math.PI) / 60), gap);
      for (let step = Math.PI / 120; step > 1e-3; step /= 2) {
        angle = closest([angle, clamp(angle - step, 0, Math.PI), clamp(angle + step, 0, Math.PI)], gap);
      }
      this.held.clock = k + angle / Math.PI;
    },
    drop(t) {
      const { clock } = this.held;
      this.held = undefined;
      this.clock = glide(clock, Math.round(clock), t, 0.2 + 0.8 * Math.abs(clock - Math.round(clock)));
      this.next = this.clock.end + 3;
      this.until = this.clock.end + 0.8;
    },
    press(pointer, handle, t) {
      if (!handle) return;
      if (t >= this.clock.end) this.step(t);
      this.next = this.clock.end + 3;
      this.until = this.clock.end + 0.8;
    },
  };

  // Three bars lock around a token. If one of them leaves, there is no token.
  scenes.token = {
    fit: [6, 5.6],
    hull: [0, 1, 2].flatMap((i) => [-1.75, 1.75].map((end) => [0, 1, 2].map((k) => (k === i ? end : 0)))),
    rest: 1,
    camera: { ...ISOMETRIC, pitch: 0.6, target: [0.25, 0.1, 0.25], reach: 5.5, ground: -1.62 },
    H: 0.43,
    BARS: [[[0, 0.43, -0.43], 0.04], [[-0.43, 0, 0.43], 0.3], [[0.43, -0.43, 0], 0.55]],
    RANGE: [[-1.4, 1.4], [0, 1.4], [-1.4, 1.4]],
    slides: [glide(0, 0), glide(0, 0), glide(0, 0)],
    back: [Infinity, Infinity, Infinity],
    count: 0,
    next: 1.9,
    whole: true,
    token: glide(1, 1),
    where(i, t) {
      return this.held?.i === i ? this.held.at : follow(this.slides[i], t);
    },
    pull(i, to, t, length, stay) {
      this.slides[i] = glide(this.where(i, t), to, t, length);
      this.back[i] = to ? t + length + stay : Infinity;
    },
    bar(i, t) {
      const [center] = this.BARS[i];
      const at = center.slice();
      const half = [this.H * 0.99, this.H * 0.99, this.H * 0.99];
      at[i] += this.where(i, t);
      half[i] = 1.6;
      return [at, half];
    },
    draw(frame, t) {
      const { held, hover, H } = this;
      while (t >= this.next) {
        if (!held) this.pull(this.count++ % 3, 1.25, this.next, 0.8, 1.2);
        this.next += 5;
      }
      this.BARS.forEach(([, tone], i) => {
        if (held?.i !== i && t >= this.back[i]) this.pull(i, 0, this.back[i], 0.8, 0);
        frame.box(...this.bar(i, t), (held ?? hover)?.i === i ? tone + 0.12 : tone);
      });
      const whole = this.BARS.every((_, i) => Math.abs(this.where(i, t)) < 0.2);
      if (whole !== this.whole) Object.assign(this, { whole, token: glide(follow(this.token, t), Number(whole), t, 0.35) });
      const size = follow(this.token, t);
      if (size > 0.02) frame.ball([H, H, H], 0.41 * size, 1);
    },
    find(pointer, t) {
      const i = closest([0, 1, 2], (k) => pointer.hits(...this.bar(k, t)));
      return pointer.hits(...this.bar(i, t)) < Infinity ? { id: i, i } : undefined;
    },
    axis: (i) => [0, 1, 2].map((k) => Number(k === i)),
    hold(pointer, { i }, t) {
      const at = this.where(i, t);
      this.held = { i, at, from: at - pointer.along(this.BARS[i][0], this.axis(i)) };
    },
    move(pointer) {
      const { i, from } = this.held;
      this.held.at = bend(from + pointer.along(this.BARS[i][0], this.axis(i)), this.RANGE[i], 0.12);
    },
    drop(t) {
      const { i, at } = this.held;
      this.held = undefined;
      const home = Math.abs(at) < 0.35;
      this.slides[i] = glide(at, home ? 0 : clamp(at, ...this.RANGE[i]), t, 0.25);
      this.back[i] = home ? Infinity : t + 4;
      this.next = Math.max(this.next, t + 7);
      this.until = t + 0.8;
    },
    press(pointer, handle, t) {
      if (!handle) return;
      this.pull(handle.i, Math.abs(this.where(handle.i, t)) < 0.35 ? 1.25 : 0, t, 0.6, 4);
      this.next = Math.max(this.next, t + 7);
      this.until = t + 1;
    },
  };

  // The vote is where the curve meets the axis. The points of one party fit many curves, all of them fit only one.
  scenes.vote = {
    fit: [10.6, 7.6],
    turn: 0.5,
    tilt: [-0.1, 0.5],
    rest: 3,
    camera: { yaw: 0, pitch: 0, target: [0.1, 0, 0] },
    START: -4.6,
    END: 4.8,
    XS: [-3.5, -1.55, 0.35, 2, 3.75],
    PARTIES: [[1, 3], [2], [0, 4]],
    WHOLE: 7,
    TURN: 2.4,
    start: 0,
    vote: -0.39,
    fan: glide(0, 0),
    // Chebyshev polynomials keep every curve of degree four inside the frame.
    curve: (weights) => (x) => {
      const u = x / 5;
      const terms = [1, u, 2 * u * u - 1, 4 * u ** 3 - 3 * u, 8 * u ** 4 - 8 * u * u + 1];
      return dot(terms, weights);
    },
    // Curve for a given vote. The points of the first two parties stay in place, and those of the third one follow the vote.
    through(vote) {
      const { START, XS } = this;
      const base = this.curve([0.1, 0.5, -0.35, -0.75, 1.35]);
      const change = (x) => (x - XS[1]) * (x - XS[2]) * (x - XS[3]);
      return (x) => base(x) + ((vote - base(START)) * change(x)) / change(START);
    },
    draw(frame, t) {
      const { START, END, XS, PARTIES, WHOLE, TURN, held, vote } = this;
      const FRONT = [0, 0, 1];
      if (held || (this.near && t - this.start > 2)) this.start = t - 2;
      const now = (t - this.start) % (WHOLE + 3 * TURN);
      const all = ramp(now, 0, 0.7) * (1 - ramp(now, WHOLE - 0.6, 0.6));
      const shown = PARTIES.map((_, i) => ramp(now, WHOLE + i * TURN, 0.5) * (1 - ramp(now, WHOLE + (i + 1) * TURN - 0.5, 0.5)));
      const curve = this.through(vote);
      const sample = (f) => Array.from({ length: 95 }, (_, i) => mix(START, END, i / 94)).map((x) => [x, f(x), 0]);

      for (const side of [-1, 1]) {
        frame.stroke([[START, vote + side * 0.5 * all, 0], [START, side * 3.4, 0]], 0.04, 0.35, FRONT);
      }
      PARTIES.forEach((party, i) => {
        if (shown[i] < 0.01) return;
        for (let k = 0; k < 28; k++) {
          const other = this.curve([0, 0.9, 0.9, 1.1, 1.1].map((size, j) =>
            size * 1.5 * (noise(k * 9 + j * 3 + i) - 0.5) + 0.16 * Math.sin(t * 0.7 + k * 1.7 + j)));
          const [a, b] = [XS[party[0]], XS[party[party.length - 1]]];
          const [da, db] = [curve(a) - other(a), curve(b) - other(b)];
          const slope = a === b ? 0 : (db - da) / (b - a);
          frame.stroke(sample((x) => other(x) + da + slope * (x - a)), 0.03, 0.3 * shown[i], FRONT);
        }
      });
      const fan = follow(this.fan, t) * all;
      if (fan > 0.01) for (let k = -4; k <= 4; k++) frame.stroke(sample(this.through(k * 0.65)), 0.03, 0.3 * fan, FRONT);
      if (all > 0.01) {
        frame.stroke(sample(curve), 0.09, all, FRONT);
        frame.ball([START, vote, 0], 0.17 * all, 1);
        for (const sign of [-1, 1]) {
          const at = (y, half) => [[START, vote + sign * y, 0], [1, 0, 0], half];
          frame.band([at(0.32, 0.11), at(0.5, 0)], (held || this.hover ? 1 : 0.55) * all);
        }
      }
      XS.forEach((x, m) => {
        const owner = PARTIES.findIndex((party) => party.includes(m));
        const size = Math.max(shown[owner], all);
        if (size > 0.02) frame.ball([x, curve(x), 0], 0.25 * size, [0.95, 0.5, 0.1][owner]);
      });
      this.labels = [[START + 0.85, vote + 0.1, 0]];
      this.labelled = all;
    },
    enter(t) {
      if ((t - this.start) % (this.WHOLE + 3 * this.TURN) > this.WHOLE - 0.6) this.start = t;
    },
    find(pointer) {
      return pointer.nearest([[this.START, this.vote, 0]], 0.7) < 0 ? undefined : { id: 0, lock: true };
    },
    hold(pointer, handle, t) {
      this.held = true;
      this.fan = glide(follow(this.fan, t), 1, t, 0.3);
    },
    move(pointer) {
      this.vote = bend(pointer.along([this.START, 0, 0], [0, 1, 0]), [-2.6, 2.6], 0.2);
    },
    drop(t) {
      this.held = undefined;
      this.fan = glide(1, 0, t + 1, 0.8);
      this.until = t + 1.8;
    },
  };

  // Shor's algorithm on a discrete logarithm of order 23. The height is the probability of each outcome.
  scenes.quantum = {
    fit: [34, 24],
    hull: corners([-11.5, 0, -11.5], [11.5, 6.6, 11.5]),
    first: 4.4,
    rest: 7.4,
    camera: { ...ISOMETRIC, target: [0, 2.2, 0], reach: 18, ground: 0, seam: 0.035 },
    ORDER: 23,
    KEY: 5,
    round: 0,
    fading: glide(0, 0),
    renew(t) {
      this.round++;
      const c = 1 + Math.floor(noise(this.round) * 22);
      Object.assign(this, { start: t, seen: t + 9.4, end: t + 12.4, outcome: c });
    },
    draw(frame, t) {
      const { ORDER, KEY } = this;
      if (this.start === undefined) this.renew(0);
      while (t >= this.end + 1.3) this.renew(this.end + 1.3);
      if (this.near && t > this.seen - 0.5 && t < this.seen) Object.assign(this, { seen: t + 0.5, end: t + 3.5 });
      const closing = 1 - ramp(t, this.end, 1.2);
      const terms = 1 + (ORDER - 1) * ramp(t, this.start + 0.6, 5.6) * closing;
      const measured = Math.max(ramp(t, this.seen, 0.5), follow(this.fading, t)) * closing;
      const probability = Array.from({ length: ORDER }, (_, k) => {
        let [re, im] = [0, 0];
        for (let j = 0; j < terms; j++) {
          const weight = Math.min(1, terms - j);
          re += weight * Math.cos((2 * Math.PI * j * k) / ORDER);
          im += weight * Math.sin((2 * Math.PI * j * k) / ORDER);
        }
        return (re * re + im * im) / (terms * ORDER);
      });
      this.height = 0.25 + probability[0] * 6.4;
      this.measured = measured;
      for (let c = 0; c < ORDER; c++) {
        for (let d = 0; d < ORDER; d++) {
          const peak = d === (KEY * c) % ORDER;
          const seen = peak && c === this.outcome;
          const p = probability[modulo(KEY * c - d, ORDER)] * (seen ? 1 : 1 - measured);
          const height = 0.25 + p * 6.4;
          const tone = 0.02 + p * (seen ? mix(0.62, 0.98, measured) : 0.62) + (peak && this.hover?.c === c ? 0.3 : 0);
          frame.box([c - (ORDER - 1) / 2, height / 2, d - (ORDER - 1) / 2], [0.5, height / 2, 0.5], clamp(tone));
        }
      }
      const { outcome } = this;
      const other = (KEY * outcome) % ORDER;
      if (measured < 0.5) this.status = `${Math.round(terms)} of ${ORDER} amplitudes added.`;
      else if (outcome) this.status = `Outcome (${outcome}, ${other}). The key is ${other} / ${outcome} = ${KEY} mod ${ORDER}.`;
      else this.status = 'Outcome (0, 0). It says nothing about the key.';
    },
    find(pointer) {
      const { ORDER, KEY, height } = this;
      if (this.measured > 0.5) return { id: -1, only: 'press' };
      if (height < 2) return undefined;
      const hit = (c) => pointer.hits([c - 11, height / 2, ((KEY * c) % ORDER) - 11], [0.6, height / 2, 0.6]);
      const c = closest(Array.from({ length: ORDER }, (_, i) => i), hit);
      return hit(c) < Infinity ? { id: c, c, only: 'press' } : undefined;
    },
    // Measures a column. The next press brings the others back.
    press(pointer, handle, t) {
      if (!handle) return;
      if (handle.id < 0) Object.assign(this, { fading: glide(1, 0, t, 0.5), seen: t + 5, end: t + 8 });
      else Object.assign(this, { outcome: handle.c, seen: t, end: t + 5 });
      this.until = t + 0.6;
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
    hull: corners([-11.5, 0, -11.5], [11.5, 4.6, 11.5]),
    first: 0.6,
    rest: 3.4,
    camera: { ...ISOMETRIC, target: [0, 2.2, 0], reach: 18, ground: 0, seam: 0.035 },
    N: 23,
    LIFT: 1.4,
    round: 0,
    descend(x, z) {
      let [vx, vz] = [0, 0];
      return Array.from({ length: 260 }, (_, i) => {
        if (i) {
          const [, dx, dz] = relief(x, z);
          vx = vx * 0.86 - dx * 0.03;
          vz = vz * 0.86 - dz * 0.03;
          x = clamp(x + vx, -10.6, 10.6);
          z = clamp(z + vz, -10.6, 10.6);
        }
        return [x, z];
      });
    },
    renew(t) {
      this.searches = Array.from({ length: 24 }, (_, i) => {
        const id = this.round * 24 + i;
        return { path: this.descend(noise(id * 3.3) * 19 - 9.5, noise(id * 7.7 + 2) * 19 - 9.5), start: t + 0.6 + noise(i) * 1.6 };
      });
      Object.assign(this, { start: t, end: t + 9, round: this.round + 1 });
    },
    // Height of the columns, joined into a smooth surface for the spheres to roll on.
    surface(x, z) {
      const middle = (this.N - 1) / 2;
      const [i, j] = [clamp(Math.floor(x + middle), 0, this.N - 2), clamp(Math.floor(z + middle), 0, this.N - 2)];
      const [u, v] = [x + middle - i, z + middle - j];
      const at = (a, b) => this.heights[(j + b) * this.N + i + a];
      return mix(mix(at(0, 0), at(1, 0), u), mix(at(0, 1), at(1, 1), u), v);
    },
    where({ path, start, lifted = 0 }, t) {
      const age = clamp((t - start) * 44, 0, path.length - 1.001);
      const [x, z] = blend(path[Math.floor(age)], path[Math.floor(age) + 1], age % 1);
      return [x, this.surface(x, z) + 0.42 + lifted * (1 - ramp(t, start - 0.25, 0.25)), z];
    },
    draw(frame, t) {
      const { N, held, hover } = this;
      const middle = (N - 1) / 2;
      this.heights ??= Float32Array.from({ length: N * N }, (_, k) => relief((k % N) - middle, Math.floor(k / N) - middle)[0]);
      this.deepest ??= this.descend(4.6, 6.8).pop();
      if (!this.searches) this.renew(0);
      while (!held && t >= this.end + 0.8) this.renew(this.end + 0.8);
      const show = ramp(t, this.start, 0.7) * (1 - ramp(t, held ? t : this.end, 0.7));
      const trail = new Float32Array(N * N);
      let found = 0;
      this.searches.forEach((search, i) => {
        const { path, start } = search;
        const age = held?.i === i ? -1 : clamp(Math.floor((t - start) * 44), 0, path.length - 1);
        for (let k = 0; k <= age; k++) {
          const at = Math.round(path[k][1] + middle) * N + Math.round(path[k][0] + middle);
          trail[at] = Math.max(trail[at], clamp(1 - (age - k) / 110) * 0.5 * show);
        }
        const at = held?.i === i ? held.at : this.where(search, t);
        if (show > 0.02) frame.ball(at, (held?.i === i || hover?.i === i ? 0.55 : 0.42) * show, 1);
        if (held?.i !== i && distance([at[0], at[2]], this.deepest) < 1.6) found++;
      });
      this.heights.forEach((y, k) => {
        const [x, z, tone] = [(k % N) - middle, Math.floor(k / N) - middle, clamp(0.36 - y * 0.09)];
        frame.box([x, y / 2, z], [0.5, y / 2, 0.5], tone);
        if (trail[k] > 0.01) frame.box([x, y, z], [0.5, 0.02, 0.5], tone + trail[k]);
      });
      this.status = `${found} of ${this.searches.length} in the deepest valley.`;
    },
    // Place of the terrain under the pointer.
    under(pointer) {
      let p = pointer.floor(2);
      for (let i = 0; i < 8; i++) p = pointer.floor(relief(p[0], p[2])[0]);
      return p;
    },
    find(pointer, t) {
      const i = pointer.nearest(this.searches.map((search) => this.where(search, t)), 0.6);
      return i < 0 ? undefined : { id: i, i, lock: true };
    },
    hold(pointer, { i }) {
      this.held = { i };
    },
    move(pointer) {
      const [x, , z] = this.under(pointer).map((c) => clamp(c, -10.6, 10.6));
      this.held.at = [x, this.surface(x, z) + 0.42 + this.LIFT, z];
    },
    launch(x, z, t) {
      this.end = Math.max(this.end, t + 7);
      this.until = t + 6;
      return { path: this.descend(x, z), start: t + 0.25, lifted: this.LIFT };
    },
    drop(t) {
      const { i, at } = this.held;
      this.held = undefined;
      this.searches.splice(i, 1, this.launch(at[0], at[2], t));
    },
    press(pointer, handle, t) {
      const [x, , z] = this.under(pointer);
      if (handle || Math.max(Math.abs(x), Math.abs(z)) > 11) return;
      this.searches.push(this.launch(x, z, t));
      if (this.searches.length > 40) this.searches.shift();
    },
  };

  const slider = document.getElementById('noise');
  const message = {
    LIMIT: 0.42,
    set(x, z) {
      const length = Math.hypot(x, z);
      const scale = Math.min(1, this.LIMIT / length);
      [this.x, this.z] = [x * scale, z * scale];
      if (length > 0.05) slider.value = modulo((Math.atan2(z, x) * 180) / Math.PI, 360);
    },
    turn() {
      const angle = (slider.valueAsNumber * Math.PI) / 180;
      [this.x, this.z] = [this.LIMIT * Math.cos(angle), this.LIMIT * Math.sin(angle)];
    },
  };

  // One noisy point rounded to the lattice with a given basis. The grey tile holds the points that round to its center.
  function decoder(basis) {
    return {
      fit: [4.7, 4.1],
      turn: 0,
      still: true,
      shared: true,
      camera: { yaw: 0, pitch: 1.05, target: [0, 0, 0], lattice: { ...LATTICE, radius: 0.12 } },
      draw(frame) {
        const { x, z } = message;
        const [a, b] = basis.map((v) => onPlane(v));
        const det = a[0] * b[2] - a[2] * b[0];
        const u = Math.round((x * b[2] - z * b[0]) / det);
        const v = Math.round((z * a[0] - x * a[2]) / det);
        const at = (s, r, y = 0.002) => [a[0] * s + b[0] * r, y, a[2] * s + b[2] * r];
        frame.tile(at(u - 0.5, v - 0.5), a, b, 0.22);
        for (let i = -12; i <= 12; i++) {
          frame.stroke([at(i - 0.5, -14), at(i - 0.5, 14)], 0.012, 0.35);
          frame.stroke([at(-14, i - 0.5), at(14, i - 0.5)], 0.012, 0.35);
        }
        for (let m = -7; m <= 7; m++) {
          for (let n = -7; n <= 7; n++) frame.ball(onPlane([m, n], 0.12), 0.12, m || n ? 0.12 : 1);
        }
        frame.ring(at(u, v, 0.003), 0.25, 0.04, 1);
        const radius = this.held || this.hover ? 0.095 : 0.075;
        frame.stroke([[0, 0.003, 0], [x, 0.003, z]], 0.03, 1);
        frame.ball([x, radius, z], radius, 1);
        this.camera.lattice.loose = [x, radius, z, radius];
        this.result = u || v ? 'Wrong point' : 'Right point';
      },
      find: (pointer) => ({ id: 0, lock: pointer.nearest([[message.x, 0.07, message.z]], 0.3) === 0 }),
      hold() {
        this.held = true;
      },
      move(pointer) {
        const [x, , z] = pointer.floor(0.07);
        message.set(x, z);
      },
      drop() {
        this.held = undefined;
      },
      press(pointer) {
        this.move(pointer);
      },
    };
  }

  if (slider) {
    message.turn();
    scenes.short = decoder([[1, 0], [0, 1]]);
    scenes.long = decoder([[2, 1], [1, 1]]);
  }

  const root = document.documentElement;
  if (!studio) {
    root.classList.add('stills');
    return;
  }

  // What the visitor points at. Its place is measured in pixels of the canvas.
  class Pointer {
    constructor({ canvas, camera }, { clientX, clientY, pointerType }, reach = pointerType === 'mouse' ? 12 : 22) {
      const box = canvas.getBoundingClientRect();
      const scale = canvas.width / box.width;
      this.canvas = canvas;
      this.camera = camera;
      this.x = clamp((clientX - box.left) * scale, 0, canvas.width);
      this.y = clamp((clientY - box.top) * scale, 0, canvas.height);
      this.reach = reach * scale;
      [this.eye, this.way] = studio.sight(this.x, this.y, camera, canvas.width, canvas.height);
    }

    place(point) {
      return studio.project(point, this.camera, this.canvas.width, this.canvas.height);
    }

    to(point) {
      return distance(this.place(point), [this.x, this.y]);
    }

    // Index of the closest point, if the pointer is on it. The radius is a length of the scene.
    nearest(points, radius) {
      const [right] = studio.axes(this.camera);
      const gaps = points.map((p) => this.to(p) - Math.max(this.reach, distance(this.place(p), this.place(add(p, right, radius)))));
      const least = Math.min(...gaps);
      return least < 0 ? gaps.indexOf(least) : -1;
    }

    sees(point) {
      const [x, y] = this.place(point).map((c, i) => c / [this.canvas.width, this.canvas.height][i]);
      return x > 0.03 && x < 0.97 && y > 0.06 && y < 0.94;
    }

    // Point of a horizontal plane.
    floor(y) {
      return add(this.eye, this.way, (y - this.eye[1]) / this.way[1]);
    }

    // Position along an axis, where the line of sight passes closest to it.
    along(point, axis) {
      const [gap, b] = [add(point, this.eye, -1), dot(axis, this.way)];
      return (b * dot(this.way, gap) - dot(axis, gap)) / (1 - b * b);
    }

    // Distance to a box, or infinity.
    hits(center, half) {
      let [near, far] = [-Infinity, Infinity];
      for (let i = 0; i < 3; i++) {
        const [a, b] = [-1, 1].map((side) => (center[i] + side * half[i] - this.eye[i]) / this.way[i]);
        near = Math.max(near, Math.min(a, b));
        far = Math.min(far, Math.max(a, b));
      }
      return near <= far ? near : Infinity;
    }
  }

  const FPS = 60;
  const MOST_PIXELS = 6e6;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let playing = !reduced.matches;
  let detail = 1;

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
    const { turn = 0.85, tilt = [-0.35, 0.65] } = scene;
    return {
      stage,
      canvas,
      scene,
      context: canvas.getContext('2d', { alpha: false }),
      labels: [...stage.querySelectorAll('.tag')],
      output: box.querySelector('[data-status]') ?? stage.parentElement.querySelector('output'),
      time: (reduced.matches ? scene.rest : scene.first) ?? 0,
      entrance: turn ? 0 : 1,
      turn: { value: 0, speed: 0, range: [-turn, turn] },
      tilt: { value: 0, speed: 0, range: turn ? tilt : [0, 0] },
      visible: false,
    };
  });

  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

  function view({ scene, canvas, turn, tilt, time, entrance }) {
    const camera = { ...scene.camera };
    camera.yaw += bend(turn.value, turn.range) + (scene.drift ?? 0) * time + turn.range[0] * 0.5 * (1 - entrance) ** 3;
    camera.pitch += bend(tilt.value, tilt.range);
    camera.unit = Math.max(scene.fit[0] / canvas.width, scene.fit[1] / canvas.height);
    // From another side the scene can look larger, so the view moves back until its hull fits.
    const [right, up] = studio.axes(camera);
    for (const point of scene.hull ?? []) {
      const [x, y] = [right, up].map((axis) => 2.08 * Math.abs(dot(add(point, camera.target, -1), axis)));
      camera.unit = Math.max(camera.unit, x / canvas.width, y / canvas.height);
    }
    return camera;
  }

  function paint(figure) {
    const { scene, canvas, context, labels, output } = figure;
    figure.stale = false;
    if (!figure.size || !figure.visible) return false;
    const frame = new studio.Frame();
    scene.draw(frame, figure.time, view(figure));
    // The scene may need more or less room after it is drawn.
    const camera = view(figure);
    const scale = canvas.width / canvas.clientWidth;
    labels.forEach((label, i) => {
      const [x, y] = studio.project(scene.labels[i], camera, canvas.width, canvas.height).map((c) => (c / scale).toFixed(1));
      label.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`;
      label.style.opacity = scene.labelled ?? 1;
    });
    const text = scene.status ?? scene.result;
    if (output && text && output.textContent !== text) output.textContent = text;

    const state = [camera.yaw, camera.pitch, camera.unit, canvas.width, canvas.height, ...figure.colors.ink].join();
    if (state === figure.state && frame.equals(figure.frame)) return false;
    Object.assign(figure, { frame, camera, state });
    studio.render(context, frame, camera, figure.colors);
    return true;
  }

  function repaint(figure) {
    const style = getComputedStyle(figure.stage);
    const [paper, ink] = ['--paper', '--ink'].map((name) => rgb(style.getPropertyValue(name).trim()));
    figure.colors = { paper, ink, dark: paper[0] < 0.5 };
    figure.state = undefined;
    paint(figure);
  }

  // The canvas has one pixel for each pixel of the screen, and more when the visitor zooms in with two fingers.
  function resize(figure) {
    const { canvas, colors, size: [width, height] } = figure;
    if (!width || !height) return;
    const zoom = Math.min(window.visualViewport?.scale ?? 1, 2) * detail;
    const scale = Math.min(zoom, Math.sqrt(MOST_PIXELS / (width * height)));
    const [w, h] = [width, height].map((c) => Math.round(c * scale));
    if (colors && w === canvas.width && h === canvas.height) return;
    Object.assign(canvas, { width: w, height: h });
    repaint(figure);
  }

  let last = 0;
  let request = 0;
  let slow = 0;
  let steady = false;

  const runs = ({ scene, time, drag }) => !scene.still && (playing || drag?.held || time < (scene.until ?? 0));
  const spins = ({ turn, tilt, entrance, shown }) => (playing && shown && entrance < 1)
    || [turn, tilt].some(({ value, speed, range }) => speed || value !== clamp(value, ...range));
  const moves = (figure) => figure.visible && (runs(figure) || figure.drag || figure.stale || spins(figure));

  // After the visitor lets go, the figure keeps turning for a moment and returns to its limits.
  function swing(axis, seconds) {
    const { range } = axis;
    axis.value += axis.speed * seconds;
    axis.speed *= Math.exp(-5 * seconds);
    const limit = clamp(axis.value, ...range);
    if (axis.value !== limit) {
      axis.speed *= Math.exp(-20 * seconds);
      axis.value = limit + (axis.value - limit) * Math.exp(-12 * seconds);
    }
    if (Math.abs(axis.speed) < 0.004) axis.speed = 0;
    if (Math.abs(axis.value - limit) < 0.001) axis.value = limit;
  }

  function tick(now) {
    request = 0;
    const interval = now - last;
    if (interval < 800 / FPS && !figures.some(({ drag }) => drag)) {
      schedule();
      return;
    }
    last = now;
    const seconds = Math.min(interval / 1000, 0.1);
    let drawn = false;
    for (const figure of figures) {
      if (!moves(figure)) continue;
      if (runs(figure)) figure.time += seconds;
      if (!figure.drag) [figure.turn, figure.tilt].forEach((axis) => swing(axis, seconds));
      if (playing && figure.shown) figure.entrance = Math.min(figure.entrance + seconds / 1.6, 1);
      drawn = paint(figure) || drawn;
    }
    // Slow devices draw fewer pixels while something moves.
    if (drawn && steady) slow = interval > 45 ? slow + 1 : Math.max(slow - 1, 0);
    if (slow > 30 && detail > 0.5) refine(detail - 0.25);
    steady = figures.some(moves);
    if (steady) schedule();
  }

  function refine(value) {
    detail = value;
    slow = 0;
    figures.forEach((figure) => figure.size && resize(figure));
  }

  function schedule() {
    if (!document.hidden) request ||= requestAnimationFrame(tick);
  }

  function touch(figure) {
    for (const other of figures) if (other === figure || (figure.scene.shared && other.scene.shared)) other.stale = true;
    schedule();
  }

  const watcher = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting, intersectionRatio } of entries) {
      const figure = figures.find(({ stage }) => stage === target);
      // A figure turns to its place the first time that a good part of it is in view.
      figure.shown ||= intersectionRatio > 0.4;
      if (!playing) figure.entrance = 1;
      figure.visible = isIntersecting;
      figure.stale = true;
    }
    schedule();
  }, { rootMargin: '80px', threshold: [0, 0.45] });

  const sizes = new ResizeObserver((entries) => {
    for (const { target, contentRect, devicePixelContentBoxSize: exact } of entries) {
      const figure = figures.find(({ canvas }) => canvas === target);
      figure.size = [contentRect.width, contentRect.height].map((c) => Math.round(c * window.devicePixelRatio));
      // The size given by the browser is exact, but it ignores an emulated screen scale.
      const measured = exact && [exact[0].inlineSize, exact[0].blockSize];
      if (measured && distance(measured, figure.size) < 2) figure.size = measured;
      resize(figure);
    }
  });

  for (const figure of figures) {
    const { canvas, stage, scene, turn, tilt } = figure;
    watcher.observe(stage);
    try {
      sizes.observe(canvas, { box: 'device-pixel-content-box' });
    } catch {
      sizes.observe(canvas);
    }
    canvas.classList.add('turns');

    const point = (event) => new Pointer(figure, event);
    const hover = (handle) => {
      if (handle?.id === scene.hover?.id) return;
      scene.hover = handle;
      canvas.classList.toggle('press', handle?.only === 'press');
      touch(figure);
    };

    canvas.addEventListener('pointerenter', () => {
      scene.near = true;
      scene.enter?.(figure.time);
      touch(figure);
    });
    canvas.addEventListener('pointerleave', () => {
      scene.near = false;
      hover();
    });
    canvas.addEventListener('pointerdown', (event) => {
      if (event.button || figure.drag || !figure.camera) return;
      const from = point(event);
      const { clientX: x, clientY: y, timeStamp: time, pointerId: id } = event;
      figure.drag = { id, from, start: [x, y], x, y, time, handle: scene.find?.(from, figure.time) };
      for (const axis of [turn, tilt]) Object.assign(axis, { value: bend(axis.value, axis.range), speed: 0 });
      canvas.setPointerCapture(id);
      schedule();
    });
    canvas.addEventListener('pointermove', (event) => {
      const { drag } = figure;
      if (!drag) {
        if (figure.camera && event.pointerType === 'mouse') hover(scene.find?.(point(event), figure.time));
        return;
      }
      if (drag.id !== event.pointerId) return;
      const { clientX: x, clientY: y, timeStamp: time } = event;
      if (!drag.moved && Math.hypot(x - drag.start[0], y - drag.start[1]) < (event.pointerType === 'mouse' ? 3 : 8)) return;
      if (!drag.moved && drag.handle && drag.handle.only !== 'press') {
        scene.hold(point(event), drag.handle, figure.time, drag.from);
        drag.held = true;
      }
      drag.moved = true;
      if (drag.held) {
        scene.move(point(event), figure.time);
      } else {
        const grip = (scene.grip ?? 2.6) / canvas.clientWidth;
        const seconds = Math.max(time - drag.time, 4) / 1000;
        for (const [axis, by] of [[turn, (drag.x - x) * grip], [tilt, (y - drag.y) * grip]]) {
          axis.value += by;
          axis.speed = reduced.matches ? 0 : mix(axis.speed, by / seconds, 0.4);
        }
      }
      Object.assign(drag, { x, y, time });
      touch(figure);
    });
    const release = (event) => {
      const { drag } = figure;
      if (drag?.id !== event.pointerId) return;
      figure.drag = undefined;
      if (drag.held) scene.drop(figure.time);
      else if (!drag.moved && event.type === 'pointerup') scene.press?.(point(event), drag.handle, figure.time);
      if (event.timeStamp - drag.time > 80) turn.speed = tilt.speed = 0;
      touch(figure);
    };
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(type, release);
    // A finger right on an object moves the object. Anywhere else it can scroll the page.
    canvas.addEventListener('touchstart', (event) => {
      if (!event.cancelable || !figure.camera) return;
      if (scene.find?.(new Pointer(figure, event.touches[0], 12), figure.time)?.lock) event.preventDefault();
    }, { passive: false });
  }

  // Not every browser reports a change of the screen scale as a change of size.
  function watchRatio() {
    matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`).addEventListener('change', () => {
      for (const { canvas } of figures) {
        sizes.unobserve(canvas);
        sizes.observe(canvas);
      }
      watchRatio();
    }, { once: true });
  }
  watchRatio();

  let zooming = 0;
  window.visualViewport?.addEventListener('resize', () => {
    clearTimeout(zooming);
    zooming = setTimeout(() => refine(detail), 200);
  });

  document.getElementById('decode')?.removeAttribute('hidden');

  const motion = document.getElementById('motion');
  function setPlaying(value) {
    playing = value;
    motion.setAttribute('aria-pressed', String(!playing));
    if (!playing) {
      for (const { scene } of figures) scene.until = 0;
      if (detail < 1) refine(1);
    }
    schedule();
  }
  motion.hidden = false;
  motion.addEventListener('click', () => setPlaying(!playing));
  reduced.addEventListener('change', () => setPlaying(!reduced.matches));
  setPlaying(playing);

  const field = figures.find(({ scene }) => scene === scenes.field);
  const again = document.querySelector('[data-again]');
  if (field && again) {
    again.hidden = false;
    again.addEventListener('click', () => {
      scenes.field.deal(field.time);
      scenes.field.until = scenes.field.end;
      touch(field);
    });
  }

  slider?.addEventListener('input', () => {
    message.turn();
    figures.filter(({ scene }) => scene.shared).forEach(touch);
  });
  document.addEventListener('themechange', () => figures.forEach(repaint));
  studio.restored = () => figures.forEach(repaint);
  document.addEventListener('visibilitychange', schedule);
})();
