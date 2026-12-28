// The scenes of the figures. A scene draws itself at any time of its story, given in seconds. What the visitor sets in motion
// is made of parts that move on their own: springs, weights that fall, and membranes that carry waves.
// `find` returns what is under the pointer, and `hold`, `move`, `drop`, `press` and `brush` follow what the visitor does.
(function () {
  'use strict';

  const { studio } = window;
  if (!studio) return;

  const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
  const mix = (a, b, t) => a + (b - a) * t;
  const blend = (a, b, t) => a.map((x, i) => mix(x, b[i], t));
  const smooth = (t) => t * t * (3 - 2 * t);
  const ease = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2);
  const ramp = (t, start, length) => ease(clamp((t - start) / length));
  const add = (a, b, k = 1) => a.map((x, i) => x + k * b[i]);
  const dot = (a, b) => a.reduce((sum, x, i) => sum + x * b[i], 0);
  const distance = (a, b) => Math.hypot(...add(a, b, -1));
  const closest = (list, cost) => list.reduce((best, x) => (cost(x) < cost(best) ? x : best));
  const range = (n, f = (i) => i) => Array.from({ length: n }, (_, i) => f(i));
  const noise = (n) => {
    const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return x - Math.floor(x);
  };

  // Follows x inside a range, and gives way less and less outside of it.
  function bend(x, [low, high], give = 0.15) {
    const over = x - clamp(x, low, high);
    return x - over + (over * give) / (give + Math.abs(over));
  }

  // A number, or a list of them, that travels from one value to another in a given time.
  const glide = (from, to, start = 0, length = 0) => ({ from, to, start, end: start + length });
  const follow = ({ from, to, start, end }, t) => {
    const done = t < end ? ramp(t, start, end - start) : 1;
    return from.map ? blend(from, to, done) : mix(from, to, done);
  };

  // Motion of a damped spring, as a function of the distance to its goal and the velocity. It is exact at any frame rate.
  function pull(speed, damping, seconds) {
    const k = speed * Math.sqrt(1 - damping * damping);
    const [c, s, fade] = [Math.cos(k * seconds), Math.sin(k * seconds), Math.exp(-damping * speed * seconds)];
    return (gap, velocity) => [
      fade * (gap * c + ((velocity + damping * speed * gap) / k) * s),
      fade * (velocity * c - ((speed * speed * gap + damping * speed * velocity) / k) * s),
    ];
  }

  // Numbers pulled towards their goals. The less damping they have, the more they swing before they stop.
  class Springs {
    constructor(now, speed = 18, damping = 0.8) {
      Object.assign(this, { speed, damping });
      this.set(now);
    }

    set(now) {
      Object.assign(this, { now: [...now], goal: [...now], velocity: now.map(() => 0) });
    }

    get moving() {
      return this.now.some((x, i) => x !== this.goal[i] || this.velocity[i] !== 0);
    }

    step(seconds) {
      const { now, goal, velocity } = this;
      const swing = pull(this.speed, this.damping, seconds);
      for (let i = 0; i < now.length; i++) {
        if (now[i] === goal[i] && !velocity[i]) continue;
        const [gap, v] = swing(now[i] - goal[i], velocity[i]);
        const still = Math.abs(gap) < 4e-4 && Math.abs(v) < 4e-3;
        [now[i], velocity[i]] = still ? [goal[i], 0] : [goal[i] + gap, v];
      }
    }
  }

  // Something that hangs at a height, and that falls and bounces when it is let go.
  class Weight {
    speed = 0;

    constructor(height, { gravity = 26, bounce = 0.36, hit = () => {} } = {}) {
      Object.assign(this, { height, hung: height, gravity, bounce, hit });
    }

    get moving() {
      return this.speed !== 0 || this.height !== (this.hung ?? 0);
    }

    fall() {
      this.hung = undefined;
    }

    step(seconds) {
      if (this.hung !== undefined) {
        const [gap, speed] = pull(20, 0.7, seconds)(this.height - this.hung, this.speed);
        const still = Math.abs(gap) < 4e-4 && Math.abs(speed) < 4e-3;
        [this.height, this.speed] = still ? [this.hung, 0] : [this.hung + gap, speed];
        return;
      }
      const { gravity, bounce } = this;
      for (let left = seconds; this.moving && left > 0;) {
        const landing = (this.speed + Math.sqrt(this.speed ** 2 + 2 * gravity * Math.max(this.height, 0))) / gravity;
        const time = Math.min(landing, left);
        this.height += this.speed * time - (gravity * time * time) / 2;
        this.speed -= gravity * time;
        left -= time;
        if (time < landing) return;
        const speed = -this.speed;
        this.height = 0;
        this.speed = speed > 1.2 ? speed * bounce : 0;
        this.hit(speed);
      }
    }
  }

  // A square of points joined by springs. A push travels through them as a wave and fades out.
  class Membrane {
    moving = false;

    constructor(size, { pace = 7, hold = 4, drag = 1.6 } = {}) {
      Object.assign(this, { size, pace, hold, drag });
      this.heights = new Float32Array(size * size);
      this.speeds = new Float32Array(size * size);
    }

    // The middle of the square is the place [0, 0].
    lift([x, z]) {
      const middle = (this.size - 1) / 2;
      return this.heights[(z + middle) * this.size + x + middle];
    }

    // Gives speed to the points around a place.
    push([x, z], speed, reach = 0.8) {
      const middle = (this.size - 1) / 2;
      const span = (c) => [Math.max(Math.ceil(c + middle - 3 * reach), 0), Math.min(Math.floor(c + middle + 3 * reach), this.size - 1)];
      const [[left, right], [back, front]] = [span(x), span(z)];
      for (let j = back; j <= front; j++) {
        for (let i = left; i <= right; i++) {
          const gap = (i - middle - x) ** 2 + (j - middle - z) ** 2;
          this.speeds[j * this.size + i] += speed * Math.exp(-gap / (2 * reach * reach));
          this.moving = true;
        }
      }
    }

    step(seconds) {
      if (!this.moving) return;
      const { size, heights, speeds, hold, pace } = this;
      const rounds = Math.ceil(seconds * 100);
      const h = seconds / rounds;
      const keep = Math.exp(-this.drag * h);
      for (let round = 0; round < rounds; round++) {
        for (let k = 0; k < heights.length; k++) {
          const i = k % size;
          const around = heights[i > 0 ? k - 1 : k] + heights[i < size - 1 ? k + 1 : k]
            + heights[k >= size ? k - size : k] + heights[k + size < heights.length ? k + size : k];
          speeds[k] = keep * (speeds[k] + h * (pace * pace * (around - 4 * heights[k]) - hold * heights[k]));
        }
        for (let k = 0; k < heights.length; k++) heights[k] += h * speeds[k];
      }
      this.moving = heights.some((y) => Math.abs(y) > 1e-3) || speeds.some((v) => Math.abs(v) > 1e-2);
      if (!this.moving) for (const list of [heights, speeds]) list.fill(0);
    }
  }

  // What the scenes share: how far they turn, in radians, and what they do by default.
  class Scene {
    turn = 0.85;
    tilt = [-0.35, 0.65];
    grip = 2.6;
    drift = 0;
    first = 0;
    rest = 0;
    until = 0;

    get parts() {
      return [];
    }

    find() {}

    press() {}

    brush() {}

    leave() {}
  }

  const ISOMETRIC = { yaw: Math.PI / 4, pitch: Math.PI / 6 };
  const corners = (a, b) => range(8, (i) => a.map((x, k) => ((i >> k) & 1 ? b[k] : x)));

  // The points of the lattice are pairs of integers over this basis.
  const SHORT = [[1, 0.17], [-0.3, 1.03]];
  const onPlane = ([m, n], y = 0) => [m * SHORT[0][0] + n * SHORT[1][0], y, m * SHORT[0][1] + n * SHORT[1][1]];
  const inLattice = ([x, , z]) => {
    const [[a, b], [c, d]] = SHORT;
    return [(x * d - z * c) / (a * d - b * c), (z * a - x * b) / (a * d - b * c)];
  };
  const LATTICE = { cellA: SHORT[0], cellB: SHORT[1] };
  const RADIUS = 0.17;
  const HALF = 30;
  const POINTS = range((2 * HALF + 1) ** 2, (i) => [(i % (2 * HALF + 1)) - HALF, Math.floor(i / (2 * HALF + 1)) - HALF])
    .filter((p) => Math.hypot(...onPlane(p)) < 24);
  const key = ([m, n]) => m * 64 + n;

  // A field of lattice points. The pointer and whatever falls on it leave waves behind.
  class Field extends Scene {
    name = 'lattice';
    fit = [9, 4.4];
    turn = 0.6;
    tilt = [-0.14, 0.4];
    grip = 1.2;
    points = new Membrane(2 * HALF + 1);
    rings = [];
    camera = {
      yaw: 0.42, pitch: 0.46, target: [1.83, 0, -0.82], perspective: true, distance: 16, offset: [0, -0.12],
      lattice: { ...LATTICE, radius: RADIUS, lifts: this.points },
    };

    get parts() {
      return [this.points];
    }

    // The field fades out at the front and at the back, right before the edges of the figure cut it.
    fade(camera, { width, height }) {
      const backward = studio.axes(camera)[2];
      const depth = (y, level) => {
        const [eye, way] = studio.sight(0, y, camera, width, height);
        return way[1] < 0 ? ((eye[1] - level) / way[1]) * dot(way, backward) : Infinity;
      };
      const [near, far] = [depth(height, 0), Math.min(depth(0, 2 * RADIUS), 21.5)];
      const middle = mix(near, far, 0.2);
      camera.fog = [near, middle, middle, far];
    }

    // Center of a point. The points rest on the ground, so waves can only lift them.
    seat(p) {
      return onPlane(p, RADIUS + Math.max(0, this.points.lift(p)));
    }

    pearls(frame, tone) {
      for (const p of POINTS) {
        const at = this.seat(p);
        frame.ball(at, RADIUS, clamp(tone(p) + 0.8 * (at[1] - RADIUS)));
      }
    }

    splash(p, t, speed = 3) {
      this.points.push(p, speed);
      this.rings.push({ at: onPlane(p, 0.003), start: t });
    }

    drawRings(frame, t) {
      this.rings = this.rings.filter(({ start }) => t < start + 1);
      for (const { at, start } of this.rings) {
        const age = clamp(t - start);
        frame.ring(at, 0.3 + 1.6 * (1 - (1 - age) ** 3), 0.03, 0.6 * (1 - age));
      }
    }

    brush(pointer) {
      const at = pointer.floor(RADIUS);
      if (this.last) this.points.push(inLattice(at), 2 * Math.min(distance(at, this.last), 0.8));
      this.last = at;
    }

    leave() {
      this.last = undefined;
    }

    press(pointer, handle, t) {
      this.splash(inLattice(pointer.floor(RADIUS)).map(Math.round), t, 5);
      this.until = Math.max(this.until, t + 1);
    }
  }

  // LLL in two dimensions, on integer coordinates over SHORT. Returns the basis after each operation, and how many times
  // the first vector is subtracted from the second one. A swap subtracts nothing.
  function reduce([a, b]) {
    const inner = (u, v) => dot(onPlane(u), onPlane(v));
    const steps = [{ basis: [a, b], times: 0 }];
    for (;;) {
      const q = Math.round(inner(a, b) / inner(a, a));
      if (q) steps.push({ basis: [a, (b = add(b, a, -q))], times: Math.abs(q) });
      if (inner(b, b) >= 0.99 * inner(a, a)) return steps;
      [a, b] = [b, a];
      steps.push({ basis: [a, b], times: 0 });
    }
  }

  // Random basis of the same lattice: two long vectors, almost parallel, that point to the right and stay in view.
  function scramble(random, yaw) {
    const inView = (point) => {
      const [x, , z] = onPlane(point);
      const [right, front] = [x * Math.cos(yaw) - z * Math.sin(yaw), x * Math.sin(yaw) + z * Math.cos(yaw)];
      return right > 1.4 && right < 7 && front > -3 && front < 2.2;
    };
    for (;;) {
      const [a, b, c, d] = range(4, () => Math.floor(random() * 15) - 7);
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

  // LLL shortens the basis of the lattice. A vector hops over the points, once for each multiple that is subtracted from it.
  // Each arrow can move to any point that still gives a basis, and the visitor can go through the steps by hand.
  class Reduction extends Field {
    rest = 2.3;
    turn = 0.5;
    PAUSE = 0.9;
    WAIT = 5;
    hand = new Springs([0, 0, 0], 24, 0.62);
    slips = range(2, () => new Springs([0, 0, 0], 15, 0.62));
    names = range(2, () => new Springs([0, 0, 0], 11, 0.72));
    marks = new Springs([0.4, 0.4], 16, 0.95);
    cursor = new Springs([0], 26, 0.9);

    get parts() {
      return [this.points, this.hand, ...this.slips, ...this.names, this.marks, this.cursor];
    }

    play(steps, t) {
      let end = 0;
      this.steps = steps.map((step, k) => {
        const start = k ? end + this.PAUSE : 0;
        end = start + (k ? 0.25 + 0.5 * Math.max(step.times, 1) : 0);
        return { ...step, start, end };
      });
      Object.assign(this, { start: t, end: t + end, made: 0, sought: false });
    }

    deal(t, random = Math.random) {
      this.play(scramble(random, this.camera.yaw), t);
      this.jumped = true;
    }

    // How many steps are done. The fraction is the part of the next one.
    position(t) {
      if (this.sought) return clamp(this.cursor.now[0], 0, this.steps.length - 1);
      const time = t - this.start;
      const index = Math.max(this.steps.filter(({ start }) => time >= start).length - 1, 0);
      const { start, end } = this.steps[index];
      return time < end ? index - 1 + (time - start) / (end - start) : index;
    }

    // Goes to a step by hand. The reduction goes on from the closest one when the visitor lets go.
    seek(at, t, held) {
      if (!this.sought) this.cursor.set([this.position(t)]);
      this.sought = true;
      this.sliding = held;
      this.cursor.goal = [held ? at : clamp(Math.round(at), 0, this.steps.length - 1)];
    }

    skip(way, t) {
      const at = this.sought ? this.cursor.goal[0] : this.position(t);
      this.seek(way > 0 ? Math.floor(at + 1.01) : Math.ceil(at - 1.01), t);
    }

    // Steps that are done, and all of them. While an arrow is held, the steps that its basis would take.
    timeline(t) {
      const { held, steps } = this;
      const all = held ? held.steps ?? 0 : steps.length - 1;
      return all ? { at: held ? 0 : this.position(t), of: all } : { at: 1, of: 1 };
    }

    // The basis at some position, the place of both tips, and the hops made since the start.
    look(position) {
      const { steps } = this;
      const index = Math.ceil(position);
      const done = index ? position - index + 1 : 1;
      const { basis, times } = steps[index];
      const before = steps[Math.max(index - 1, 0)].basis;
      const nearest = done < 0.5 ? before : basis;
      const hops = Math.floor(done * times);
      const tips = nearest.map((p) => this.seat(p));
      if (times && done < 1) {
        const part = done * times - hops;
        const height = Math.min((0.3 * distance(onPlane(before[1]), onPlane(basis[1]))) / times, 1);
        tips[0] = this.seat(basis[0]);
        tips[1] = onPlane(blend(before[1], basis[1], (hops + smooth(part)) / times), RADIUS + 4 * part * (1 - part) * height);
      }
      const swaps = steps.filter((step, k) => k && !step.times && k <= position + 0.5).length;
      return { tips, basis: nearest, moving: done < 1, step: index, hops, swaps };
    }

    // Each landing sends a wave, and a swap exchanges the names of the vectors.
    react({ step, hops, swaps }, t) {
      const made = step * 16 + hops;
      if (made > this.made && hops && !this.jumped) {
        const [from, to] = [this.steps[step - 1], this.steps[step]].map(({ basis }) => basis[1]);
        this.splash(blend(from, to, hops / this.steps[step].times).map(Math.round), t);
      }
      this.swapped = !this.jumped && swaps !== this.swaps;
      Object.assign(this, { made, swaps });
    }

    draw(frame, t, camera) {
      if (!this.steps) this.deal(0, seeded(4));
      else if (!this.held && !this.sought && t > this.end + this.WAIT) this.deal(t);
      if (this.sought && !this.sliding && !this.cursor.moving) {
        this.sought = false;
        this.start = t - this.steps[this.cursor.goal[0]].end;
        this.end = this.start + this.steps[this.steps.length - 1].end;
      }
      const { held, steps, slips, choice, hover } = this;
      const now = this.look(this.position(t));
      this.react(now, t);
      if (held) now.tips[held.i] = this.hand.now;
      if (this.jumped && this.tips) slips.forEach((slip, i) => (slip.now = add(this.tips[i], now.tips[i], -1)));
      this.jumped = false;
      slips.forEach((slip, i) => (slip.goal = [0, !held && hover?.i === i ? 0.14 : 0, 0]));
      const tips = now.tips.map((tip, i) => (held?.i === i ? tip : add(tip, slips[i].now)));
      this.tips = tips;

      const dark = new Set([key([0, 0]), ...(now.moving ? [] : now.basis.map(key))]);
      if (held) for (const p of [held.near, held.other]) dark.add(key(p));
      // The points where the arrow can go stand out, first the ones around it.
      const chosen = (p) => choice && ramp(t, choice.start + 0.035 * distance(onPlane(p), choice.from), 0.3) * (1 - ramp(t, choice.end, 0.4));
      this.pearls(frame, (p) => {
        if (dark.has(key(p))) return 1;
        return choice ? mix(0.3, choice.options.has(key(p)) ? 0.85 : 0.04, chosen(p)) : 0.3;
      });

      this.drawRings(frame, t);
      this.marks.goal = [0, 1].map((i) => ((held ?? hover)?.i === i ? 1 : 0.4));
      tips.forEach(([x, y, z], i) => {
        const lift = Math.max(y - RADIUS, 0);
        frame.ring([x, 0.004, z], 0.32 + 0.12 * this.marks.now[i] + 0.25 * lift, 0.03, this.marks.now[i] / (1 + 2 * lift));
        frame.arrow(this.seat([0, 0]), tips[i], RADIUS);
      });

      this.labels = this.place(tips, camera);
    }

    // Each name goes beyond its tip, on the side away from the other vector as seen on the screen.
    place(tips, camera) {
      const [right, up] = studio.axes(camera);
      const seen = (v) => {
        const [x, y] = [right, up].map((axis) => v[0] * axis[0] + v[2] * axis[2]);
        return [x / Math.hypot(x, y), y / Math.hypot(x, y)];
      };
      const spots = [tips, [...tips].reverse()].map(([v, other]) => {
        const [[x, y], [ox, oy]] = [seen(v), seen(other)];
        const side = Math.sign(ox * y - oy * x);
        return add(add(v, right, 0.4 * (x - side * y)), up, 0.4 * (y + side * x));
      });
      // The names go around each other when they change places.
      if (this.swapped && this.labels) {
        this.names.forEach((name, i) => {
          name.now = add(this.labels[i], spots[i], -1);
          name.velocity = up.map((c) => (i ? 9 : -9) * c);
        });
      }
      return spots.map((spot, i) => add(spot, this.names[i].now));
    }

    find(pointer) {
      const i = this.tips ? pointer.nearest(this.tips, 0.4) : -1;
      return i < 0 ? undefined : { id: i, i, lock: true };
    }

    hold(pointer, { i }, t) {
      const { basis } = this.look(this.position(t));
      const other = basis[1 - i];
      const visible = ({ basis: vectors }) => vectors.every((v) => pointer.sees(onPlane(v, RADIUS)));
      const options = [basis[i]];
      for (const [m, n] of POINTS) {
        if (Math.max(Math.abs(m), Math.abs(n)) > 9 || Math.abs(m * other[1] - n * other[0]) !== 1) continue;
        if (reduce(i ? [other, [m, n]] : [[m, n], other]).every(visible)) options.push([m, n]);
      }
      this.held = { i, other, options, near: basis[i] };
      this.hand.set(this.tips[i]);
      this.choice = { options: new Set(options.map(key)), from: this.tips[i], start: t, end: Infinity };
      this.play([{ basis, times: 0 }], t);
    }

    // The arrow is drawn to the points where it can land.
    move(pointer) {
      const { held, hand } = this;
      const at = pointer.floor(RADIUS);
      const near = closest(held.options, (p) => distance(onPlane(p, RADIUS), at));
      const gap = distance(onPlane(near, RADIUS), at);
      hand.goal = blend(onPlane(near, RADIUS + 0.12), [at[0], RADIUS + 0.45, at[2]], smooth(clamp((gap - 0.25) / 0.3)));
      if (near !== held.near) this.points.push(near, 1.2);
      held.near = near;
      held.steps = reduce(held.i ? [held.other, near] : [near, held.other]).length - 1;
    }

    drop(t) {
      const { i, other, near } = this.held;
      this.held = undefined;
      this.choice.end = t;
      this.slips[i].velocity = [...this.hand.velocity];
      this.jumped = true;
      this.play(reduce(i ? [other, near] : [near, other]), t);
      this.splash(near, t + 0.1);
      this.until = this.end + 1;
    }
  }

  // One point falls between the points of the lattice. If the visitor moves it to one of them, it jumps out again.
  class Lost extends Field {
    drift = 0.012;
    spot = [0.5, 0.5];
    leaves = Infinity;
    hand = new Springs(onPlane(this.spot, RADIUS), 9, 0.7);

    constructor() {
      super();
      Object.assign(this.camera, { target: [0, 0, 0], yaw: -0.28 });
    }

    get parts() {
      return [this.points, this.hand];
    }

    draw(frame, t) {
      const { hand } = this;
      if (t > this.leaves) {
        this.points.push(this.spot, 2);
        this.spot = add(this.spot, [0.5, 0.5]);
        this.leaves = Infinity;
        Object.assign(hand, { speed: 9, goal: onPlane(this.spot, RADIUS) });
        hand.velocity[1] = 12;
      }
      const taken = this.leaves < Infinity && distance(hand.now, onPlane(this.spot, RADIUS)) < 0.15 ? key(this.spot) : undefined;
      this.pearls(frame, (p) => (key(p) === taken ? 1 : 0.3));
      if (taken === undefined) frame.ball(hand.now, RADIUS, 1);
      this.drawRings(frame, t);
      this.camera.lattice.loose = [...hand.now, RADIUS];
    }

    find(pointer) {
      return pointer.nearest([this.hand.now], 0.4) < 0 ? undefined : { id: 0, lock: true };
    }

    hold() {
      this.leaves = Infinity;
      this.hand.speed = 20;
    }

    move(pointer) {
      const [x, , z] = pointer.floor(RADIUS);
      this.hand.goal = [x, RADIUS + 0.4, z];
    }

    drop(t) {
      const { hand } = this;
      this.spot = closest(POINTS, (p) => distance(onPlane(p), add(hand.now, hand.velocity, 0.08)));
      hand.goal = onPlane(this.spot, RADIUS);
      this.splash(this.spot, t + 0.1, 4);
      this.leaves = t + 2;
      this.until = t + 3;
    }
  }

  // The nodes of a binary tree over a square of sixteen leaves, level by level.
  const LEVELS = [[4, 4], [2, 4], [2, 2], [1, 2], [1, 1]];
  const NODES = LEVELS.flatMap(([nx, nz], level) => range(nx * nz, (i) => {
    const [x, z] = [i % nx, Math.floor(i / nx)];
    return { level, x, z, at: [(((x + 0.5) * 4) / nx - 2) * 1.5, level * 1.2 + 0.32, (((z + 0.5) * 4) / nz - 2) * 1.5] };
  }));
  for (const child of NODES) {
    const halve = child.level < 4 && LEVELS[child.level][0] > LEVELS[child.level + 1][0];
    const [x, z] = halve ? [child.x >> 1, child.z] : [child.x, child.z >> 1];
    child.parent = NODES.findIndex((node) => node.level === child.level + 1 && node.x === x && node.z === z);
  }
  function pathFrom(slot) {
    const path = [slot];
    while (path.length < 5) path.push(NODES[path[path.length - 1]].parent);
    return path;
  }

  // Merkle tree. Every new leaf changes the nodes on its path to the root, and so does a leaf that moves.
  class Tree extends Scene {
    name = 'tree';
    fit = [9.6, 7.9];
    hull = [...corners([-2.9, 0, -2.9], [2.9, 0.6, 2.9]), [0, 5.6, 0]];
    rest = 13.2;
    camera = { ...ISOMETRIC, target: [0, 2.2, 0], ground: 0 };
    ORDER = [5, 10, 0, 15, 6, 9, 3, 12, 1, 14, 7, 8, 2, 13, 4, 11];
    // Height of the top of the pads, and radius and half of the height of a note.
    PAD = 0.12;
    NOTE = [0.42, 0.13];
    lights = [];
    next = 0;
    warm = new Springs(NODES.map(() => 0), 24, 0.95);
    pops = new Springs(NODES.map(() => 0), 20, 0.4);
    tiles = new Springs(range(16, () => 0.02), 16, 0.95);
    pads = new Membrane(4, { pace: 5, hold: 190, drag: 7 });
    // How much the bar of each slot follows the last note that the visitor took.
    ties = new Springs(range(16, () => 0), 26, 0.9);

    get parts() {
      const { warm, pops, tiles, pads, ties, notes } = this;
      return [warm, pops, tiles, pads, ties, ...notes.flatMap(({ body, weight, size, tilt, glow }) => [body, weight, size, tilt, glow])];
    }

    notes = this.ORDER.slice(0, 4).map((slot) => this.note(slot, 0));

    note(slot, height) {
      const [x, , z] = NODES[slot].at;
      const note = {
        slot,
        body: new Springs([x, z], 16, 0.7),
        size: new Springs([1], 14, 0.7),
        tilt: new Springs([0, 0], 26, 0.16),
        glow: new Springs([0], 24, 0.95),
      };
      note.weight = new Weight(height, { bounce: 0.3, hit: (speed) => this.land(note, speed) });
      return note;
    }

    // The pad gives way under the note, and the note rocks.
    land({ slot, tilt }, speed) {
      const { x, z } = NODES[slot];
      this.pads.push([x - 1.5, z - 1.5], -0.12 * speed, 0.5);
      const way = 2 * Math.PI * noise(slot);
      tilt.velocity = add(tilt.velocity, [Math.cos(way), Math.sin(way)], 0.35 * speed);
    }

    // How much the bar of a pad has come up to meet the note that falls on it.
    joined({ weight }) {
      return 1 - smooth(clamp((weight.height - 0.2) / 0.4));
    }

    free(slot) {
      return this.notes.every((note) => note.slot !== slot);
    }

    light(slot, t, pace) {
      for (const light of this.lights) light.end = Math.min(light.end, t);
      this.lights = this.lights.filter(({ end }) => end > t - 1);
      if (slot !== undefined) this.lights.push({ path: pathFrom(slot), start: t, end: Infinity, pace });
    }

    add(slot, t) {
      const note = this.note(slot, 1.6);
      note.weight.fall();
      note.size.now = [0];
      this.notes.push(note);
      this.light(slot, t + 0.35, 0.28);
    }

    progress() {
      return this.gone ? 1 : (this.notes.length - 4) / 8;
    }

    step(t) {
      if (this.gone) {
        this.notes = this.notes.slice(0, 4);
        this.gone = false;
      }
      if (this.notes.length >= 12) {
        this.gone = true;
        this.notes.slice(4).forEach((note, i) => (note.leaves = t + 0.05 * i));
        this.light(undefined, t, 0);
        this.next = t + 1.4;
      } else {
        this.add(this.ORDER.find((slot) => this.free(slot)), t);
        this.next = t + (this.notes.length < 12 ? 2.8 : 3.8);
      }
    }

    draw(frame, t) {
      while (!this.held && t >= this.next) this.step(this.next);
      const { held, hover, taken, warm, pops, tiles, pads, ties, PAD, NOTE: [RADIUS, HALF] } = this;

      // How far the light has gone from each node to its parent.
      const reach = NODES.map(() => 0);
      const goal = NODES.map(() => 0);
      if (hover && !held) for (const id of pathFrom(hover.slot)) [goal[id], reach[id]] = [0.3, 1];
      for (const { path, start, end, pace } of this.lights) {
        path.forEach((id, level) => {
          const way = (t - start) / pace - level;
          if (way < 0) return;
          reach[id] = Math.max(reach[id], smooth(Math.min(way, 1)));
          if (t < end + level * 0.05) goal[id] = 1;
        });
      }
      goal.forEach((x, id) => {
        if (x === 1 && warm.goal[id] < 1) pops.velocity[id] += 5;
      });
      warm.goal = goal;

      tiles.goal = range(16, (slot) => (held?.slot === slot ? 0.45 : hover?.slot === slot ? 0.12 : 0.02));
      ties.goal = range(16, (slot) => Number(slot === (held ?? taken)?.slot));
      // Where the bars end: at the center of a node, on a pad, or on a note.
      const ends = NODES.map(({ level, x, z, at }, id) => {
        const pop = pops.now[id];
        if (level) return [add(at, [0, 0.3 * pop, 0]), (0.21 + 0.04 * level) * (1 + pop), mix(0.12, 1, clamp(warm.now[id]))];
        const top = PAD + Math.max(pads.lift([x - 1.5, z - 1.5]), -0.05);
        return [[at[0], top, at[2]], 0, clamp(tiles.now[id]), [0, 0, 1]];
      });
      const tops = ends.slice(0, 16).map(([at]) => at[1]);
      for (const [at, , tone] of ends.slice(0, 16)) frame.disc(add(at, [0, -0.03, 0]), [0.58, 0.03, 0.03], tone);

      for (const note of this.notes) {
        const { slot, body, weight, tilt, glow } = note;
        if (!held && hover?.note === note) weight.hung = 0.14;
        else if (!held && weight.hung) weight.fall();
        if (t >= note.leaves) Object.assign(note.size, { goal: [0], damping: 0.95 });
        const [size] = note.size.now;
        if (size < 0.01) continue;
        const [x, z] = body.now;
        const lean = body.velocity.map((v, i) => clamp(v * 0.05, -0.45, 0.45) + tilt.now[i]);
        glow.goal = [held?.note === note ? 1 : goal[slot]];
        const tone = mix(0.2, 1, clamp(glow.now[0]));
        // A note that leans stands on its edge.
        const center = [x, tops[slot] + weight.height + RADIUS * Math.hypot(...lean) + HALF * size, z];
        const top = add(center, [lean[0], 1, lean[1]], (HALF * size) / Math.hypot(1, ...lean));
        frame.disc(center, [RADIUS, HALF, 0.07].map((c) => c * size), tone, lean);
        // The bar of a pad goes up to the note.
        const tie = (id, joined) => {
          const [at, , shade] = ends[id];
          const end = blend(at, top, joined);
          const touch = 1 - smooth(clamp(Math.min(distance(end, at), distance(end, top)) / 0.15));
          ends[id] = [end, 0, mix(shade, tone, joined * size), [...lean.map((c) => c * joined), touch]];
        };
        if (note === taken) ties.now.forEach((joined, id) => tie(id, joined));
        else tie(slot, this.joined(note));
      }

      NODES.forEach(({ level, parent }, id) => {
        const [from, to] = [ends[id], ends[parent]];
        if (level) frame.ball(...from);
        if (!to) return;
        const bar = (end, radius, tone) => {
          frame.link(from, end, radius, tone);
          // A bar in the air has a round tip.
          if (from[3]?.[2] < 1) frame.ball(from[0], radius, tone);
        };
        bar(to, 0.028, 0.14);
        const heat = clamp(warm.now[id]);
        if (reach[id] < 0.01 || heat < 0.02) return;
        // The light goes up as a drop, until the parent takes it.
        const tone = mix(0.14, 1, heat);
        const drop = [blend(from[0], to[0], reach[id]), 0.09, tone];
        const arrived = distance(drop[0], to[0]) < to[1];
        if (!arrived) frame.ball(...drop);
        bar(arrived ? to : drop, 0.03 + 0.022 * heat, tone);
      });
    }

    // A note, or a free leaf that can get one.
    find(pointer) {
      if (this.gone) return undefined;
      const { notes, PAD, NOTE: [radius, half] } = this;
      const note = notes[pointer.nearest(notes.map(({ body, weight }) => [body.now[0], PAD + half + weight.height, body.now[1]]), radius)];
      if (note) return { id: note.slot, slot: note.slot, note, lock: true };
      const [x, , z] = pointer.floor(PAD).map((c) => Math.floor(c / 1.5 + 2));
      const slot = z * 4 + x;
      return x >= 0 && x < 4 && z >= 0 && z < 4 && this.free(slot) ? { id: slot, slot, only: 'press' } : undefined;
    }

    hold(pointer, { note }, t) {
      this.held = { note, slot: note.slot };
      if (note !== this.taken) this.ties.set(range(16, (slot) => (slot === note.slot ? this.joined(note) : 0)));
      this.taken = note;
      this.light(note.slot, t, 0.05);
    }

    move(pointer, t) {
      const { held } = this;
      const { note } = held;
      const [x, , z] = pointer.floor(0.8).map((c) => clamp(c, -2.9, 2.9));
      note.body.goal = [x, z];
      note.weight.hung = 0.55;
      const ahead = add(note.body.now, note.body.velocity, 0.06);
      const slot = closest(this.ORDER.filter((s) => s === note.slot || this.free(s)), (s) => distance([NODES[s].at[0], NODES[s].at[2]], ahead));
      if (slot === held.slot) return;
      held.slot = slot;
      this.light(slot, t, 0.05);
    }

    drop(t) {
      const { note, slot } = this.held;
      this.held = undefined;
      note.slot = slot;
      note.body.goal = [NODES[slot].at[0], NODES[slot].at[2]];
      note.weight.fall();
      this.next = Math.max(this.next, t + 4);
      this.until = t + 1.2;
    }

    press(pointer, handle, t) {
      if (!handle) return;
      if (handle.note) this.light(handle.slot, t, 0.15);
      else this.add(handle.slot, t);
      this.next = Math.max(this.next, t + 4);
      this.until = t + 1.6;
    }
  }

  // Folding. A multiple of each new matrix lands on the running one, column by column.
  class Folding extends Scene {
    name = 'matrices';
    fit = [8.6, 7.4];
    hull = corners([-2.4, 0, -2.4], [2.4, 4, 2.4]);
    first = 0.6;
    rest = 1;
    camera = { ...ISOMETRIC, target: [0, 1.95, 0], reach: 5.5, ground: 0 };
    N = 6;
    HOVER = 2.75;
    bed = new Membrane(this.N, { pace: 5, hold: 110, drag: 8 });
    dent = new Springs([0, 0], 14, 0.8);
    depth = new Springs([0], 13, 0.45);

    constructor() {
      super();
      this.renew(0, 0);
    }

    get parts() {
      return [this.bed, this.dent, this.depth, ...this.columns.map(({ weight }) => weight)];
    }

    entry(round, i, j) {
      return 0.15 + 1.35 * noise(round * 57 + i * 13.7 + j * 3.1);
    }

    renew(round, t) {
      const { N, bed } = this;
      Object.assign(this, { round, born: t, due: t + 2.2, from: [-2, -2], done: Infinity });
      this.columns = range(N * N, (k) => {
        const [i, j] = [k % N, Math.floor(k / N)];
        const place = [i - (N - 1) / 2, j - (N - 1) / 2];
        const running = range(5).reduce((sum, m) => sum + this.entry(round - m, i, j) * 0.5 ** (m + 1), 0);
        const weight = new Weight(this.HOVER - running, { gravity: 20, bounce: 0.25, hit: (speed) => bed.push(place, -0.32 * speed, 0.6) });
        return { place, running, added: this.entry(round + 1, i, j), weight, room: this.HOVER - running };
      });
    }

    progress(t) {
      return (t - this.born) / (this.due + 4 - this.born);
    }

    // The columns under the pointer go down first, and the others follow.
    sink(place) {
      const [depth] = this.depth.now;
      const near = Math.exp(-(distance(place, this.dent.now) ** 2) / 2.4);
      return depth * mix(near, 1, clamp(depth));
    }

    draw(frame, t) {
      if (t > this.done + 2.4) this.renew(this.round + 1, t);
      const { born, due, from, bed, held } = this;
      let waiting = held;
      for (const { place, weight, room } of this.columns) {
        if (!held && t >= due + 0.07 * distance(place, from)) {
          if (weight.hung !== undefined) weight.fall();
        } else {
          weight.hung = Math.max(room * (1 - this.sink(place)), 0);
          waiting = true;
        }
      }
      if (!waiting && this.done === Infinity && !this.columns.some(({ weight }) => weight.moving)) {
        this.done = t;
        this.depth.set([0]);
      }
      const settle = ramp(t, this.done + 0.25, 0.8);
      for (const { place, running, added, weight } of this.columns) {
        const [x, z] = place.map((c) => c * 0.8);
        const low = Math.max(running * mix(1, 0.5, settle) + bed.lift(place), 0.05);
        const high = added * mix(1, 0.5, settle);
        frame.box([x, low / 2, z], [0.36, low / 2, 0.36], 0.08);
        const size = ramp(t, born + 0.05 * distance(place, [-2, -2]), 0.6);
        if (size < 0.01) continue;
        const near = Math.exp(-(distance(place, this.dent.now) ** 2) / 1.2) * clamp(this.depth.now[0] * 6);
        frame.box([x, low + weight.height + high / 2, z], [0.36 * size, high / 2, 0.36 * size], mix(0.62 + 0.25 * near, 0.08, settle));
      }
    }

    // Place of the matrix under the pointer, while it still hangs.
    on(pointer, t = Infinity) {
      if (t < this.born + 0.9 || this.columns.some(({ weight }) => weight.hung === undefined)) return undefined;
      const y = this.HOVER + 0.6 - this.HOVER * clamp(this.depth.now[0]);
      if (pointer.hits([0, y, 0], [2.4, 0.75, 2.4]) === Infinity) return undefined;
      const [x, , z] = pointer.floor(y + 0.3);
      return [x, z].map((c) => clamp(c / 0.8, -2.5, 2.5));
    }

    find(pointer, t) {
      const place = this.on(pointer, t);
      return place && { id: 0, place };
    }

    brush(pointer, t) {
      const place = this.on(pointer, t);
      this.depth.goal = [place ? 0.09 : 0];
      if (place) this.dent.goal = place;
    }

    leave() {
      if (!this.held && this.columns.some(({ weight }) => weight.hung !== undefined)) this.depth.goal = [0];
    }

    hold(pointer, { place }) {
      this.dent.goal = place;
      this.held = { from: this.depth.goal[0], y: pointer.along([0, 0, 0], [0, 1, 0]) };
    }

    move(pointer) {
      const { from, y } = this.held;
      this.depth.goal = [Math.min(1, bend(from + (y - pointer.along([0, 0, 0], [0, 1, 0])) / 2, [0, 1], 0.12))];
    }

    release(t) {
      Object.assign(this, { due: t, from: [...this.dent.goal], until: t + 4 });
      this.depth.goal = [this.depth.now[0]];
    }

    drop(t) {
      this.held = undefined;
      if (this.depth.goal[0] > 0.3) this.release(t);
      else {
        this.depth.goal = [0];
        this.due = Math.max(this.due, t + 1.6);
      }
    }

    press(pointer, handle, t) {
      if (!handle) return;
      this.dent.goal = handle.place;
      this.release(t);
    }
  }

  // A sheet of sixteen panels folds in half four times. The clock counts the folds, and its fraction is the angle of the next one.
  class Sheet extends Scene {
    name = 'sheet';
    fit = [7, 5.2];
    rest = 1.2;
    camera = { ...ISOMETRIC, target: [0, 0.6, 0], reach: 5, ground: 0 };
    FOLDS = [[0, 2], [2, 2], [0, 1], [2, 1]];
    THICK = 0.085;
    clock = glide(0, 0);
    next = 0.4;
    center = [2, 0, 2];
    half = [2, 2];
    // The edge of the sheet leads, and the part next to the hinge comes after it.
    edge = new Springs([0], 26, 0.8);
    middle = new Springs([0], 12, 0.75);
    peel = new Springs([0], 11, 0.5);
    size = new Springs([0], 5, 0.95);
    tone = new Springs([0.05], 14, 0.95);

    get parts() {
      return [this.edge, this.middle, this.peel, this.size, this.tone];
    }

    progress(t) {
      return this.clock.to ? (this.clock.to - 1 + clamp((t - this.clock.start) / 1.7)) / 4 : 0;
    }

    step(t) {
      const n = this.clock.to;
      this.clock = n < 4 ? glide(n, n + 1, t, 1.25) : glide(4, 0, t, 2.8);
      this.next = this.clock.end + [0.4, 0.4, 0.4, 1.6, 2][n];
    }

    draw(frame, t) {
      while (!this.held && t >= this.next) this.step(this.next);
      const { held, edge, middle, size, THICK, FOLDS } = this;
      const clock = held ? held.clock : follow(this.clock, t);
      if (!this.drawn) for (const part of [edge, middle, size]) part.set([clock]);
      this.drawn = true;
      edge.goal = [clock];
      middle.goal = [edge.now[0]];
      this.peel.goal = [this.hover && !held && !edge.moving ? 0.07 : 0];
      this.tone.goal = [held || this.hover ? 0.12 : 0.05];

      // The view closes in as the sheet gets smaller, but it stays still while the sheet is held.
      if (!held) size.goal = [clock];
      const [shown] = size.now;
      this.center = [2, 0, 2];
      FOLDS.forEach(([axis, hinge], k) => {
        this.center[axis] = mix(this.center[axis], hinge / 2, clamp(shown - k));
      });
      this.fit = [mix(7, 3.9, shown / 4), mix(5.2, 2.9, shown / 4)];
      const half = [0, 2].map((axis) => 2 * FOLDS.reduce((s, [a], k) => (a === axis && shown > k + 0.5 ? s / 2 : s), 1));
      this.half = half;
      this.hull = corners([-half[0], 0, -half[1]], [half[0], 0.4, half[1]]);

      // The half beyond the hinge turns over the other one and lands on top. It bends in the middle when it has two panels.
      const folded = edge.now[0] >= 4 ? -1 : 1;
      const angles = [middle.now[0], edge.now[0] + folded * this.peel.now[0]].map((c) => FOLDS.map((_, k) => Math.PI * clamp(c - k)));
      const fold = (panel, [axis, hinge], k) => {
        const [p, ...axes] = panel;
        if (p[axis] < hinge) return panel;
        const outer = p[axis] > hinge + 1;
        const angle = angles[hinge === 1 || outer ? 1 : 0][k];
        const turn = (v, a = angle) => {
          const r = v.slice();
          r[axis] = v[axis] * Math.cos(a) - v[1] * Math.sin(a);
          r[1] = v[axis] * Math.sin(a) + v[1] * Math.cos(a);
          return r;
        };
        const origin = [0, THICK * 2 ** k, 0];
        origin[axis] = hinge;
        const across = [0, 1, 2].map((i) => Number(outer && i === axis));
        const place = add(turn(add(add(p, origin, -1), across, -1)), turn(across, angles[0][k]));
        return [add(place, origin), ...axes.map((v) => turn(v))];
      };
      for (let i = 0; i < 4; i++) {
        for (let j = 0; j < 4; j++) {
          const flat = [[i + 0.5, THICK / 2, j + 0.5], [0.485, 0, 0], [0, THICK * 0.42, 0], [0, 0, 0.485]];
          const [p, u, v, w] = FOLDS.reduce(fold, flat);
          const at = add(p, this.center, -1);
          frame.slab(at, u, v, w, this.tone.now[0]);
          frame.slab(at, u.map((x) => x * 0.17), v.map((x) => x * 1.1), w.map((x) => x * 0.17), 1);
        }
      }
    }

    find(pointer) {
      const [x, , z] = pointer.floor(0.1);
      return Math.abs(x) < this.half[0] + 0.1 && Math.abs(z) < this.half[1] + 0.1 ? { id: 0 } : undefined;
    }

    // Folds the next half or opens the last one, whichever goes in the direction of the drag.
    hold(pointer, handle, t, from) {
      const clock = follow(this.clock, t);
      let k = Math.floor(clock);
      const drag = (n, sign) => {
        const step = [0, 0, 0];
        step[this.FOLDS[n][0]] = sign;
        const [[ax, ay], [bx, by]] = [[0, 0, 0], step].map((p) => pointer.place(p));
        return ((pointer.x - from.x) * (bx - ax) + (pointer.y - from.y) * (by - ay)) / Math.hypot(bx - ax, by - ay);
      };
      if (clock === k && k > 0 && (k === 4 || drag(k - 1, 1) > drag(k, -1))) k--;
      const [axis, hinge] = this.FOLDS[k];
      const spot = from.floor(0.1);
      const radius = clamp(Math.abs(spot[axis] + this.center[axis] - hinge), hinge * 0.4, hinge);
      this.held = { k, clock, axis, hinge, spot, radius };
    }

    // Finds the angle that leaves the held spot closest to the pointer.
    move(pointer) {
      const { k, axis, hinge, spot, radius } = this.held;
      const gap = (angle) => {
        const p = spot.slice();
        p[axis] = hinge + radius * Math.cos(angle) - this.center[axis];
        p[1] = radius * Math.sin(angle);
        return pointer.to(p);
      };
      let angle = closest(range(61, (i) => (i * Math.PI) / 60), gap);
      for (let step = Math.PI / 120; step > 1e-3; step /= 2) {
        angle = closest([angle, clamp(angle - step, 0, Math.PI), clamp(angle + step, 0, Math.PI)], gap);
      }
      this.held.clock = k + angle / Math.PI;
    }

    drop(t) {
      const { clock, k } = this.held;
      this.held = undefined;
      const to = Math.round(clamp(clock + this.edge.velocity[0] * 0.15, k, k + 1));
      this.clock = glide(clock, to, t, 0.25 + 0.6 * Math.abs(clock - to));
      this.next = this.clock.end + 3;
      this.until = this.clock.end + 0.8;
    }

    press(pointer, handle, t) {
      if (!handle) return;
      if (t >= this.clock.end) this.step(t);
      this.next = this.clock.end + 3;
      this.until = this.clock.end + 0.8;
    }
  }

  // Three bars lock around a token. If one of them leaves, the token falls apart.
  class Token extends Scene {
    name = 'token';
    fit = [6, 5.6];
    hull = range(3).flatMap((i) => [-1.75, 1.75].map((end) => range(3, (k) => (k === i ? end : 0))));
    rest = 1;
    camera = { ...ISOMETRIC, pitch: 0.6, target: [0.25, 0.1, 0.25], reach: 5.5, ground: -1.62 };
    H = 0.43;
    BARS = [[[0, 0.43, -0.43], 0.04], [[-0.43, 0, 0.43], 0.3], [[0.43, -0.43, 0], 0.55]];
    RANGE = [[-1.4, 1.4], [0, 1.4], [-1.4, 1.4]];
    SPARKS = range(64, (i) => {
      const y = 1 - (2 * i + 1) / 64;
      const angle = i * 2.39996;
      return [Math.sqrt(1 - y * y) * Math.cos(angle), y, Math.sqrt(1 - y * y) * Math.sin(angle)];
    });
    ways = range(3, () => glide(0, 0));
    back = [Infinity, Infinity, Infinity];
    count = 0;
    next = 1.9;
    slides = new Springs([0, 0, 0], 20, 0.6);
    tones = new Springs(this.BARS.map(([, tone]) => tone), 14, 0.95);
    burst = new Springs([0], 5.5, 0.95);

    get parts() {
      return [this.slides, this.tones, this.burst];
    }

    progress(t) {
      return ((this.count % 3) + 1 - clamp((this.next - t) / 5)) / 3;
    }

    send(i, to, t, length, stay) {
      this.ways[i] = glide(this.slides.now[i], to, t, length);
      this.back[i] = to ? t + length + stay : Infinity;
    }

    bar(i) {
      const [center] = this.BARS[i];
      const half = [this.H * 0.99, this.H * 0.99, this.H * 0.99];
      half[i] = 1.6;
      return [add(center, this.axis(i), this.slides.now[i]), half];
    }

    axis(i) {
      return range(3, (k) => Number(k === i));
    }

    draw(frame, t) {
      const { held, hover, slides, H } = this;
      while (t >= this.next) {
        if (!held) this.send(this.count++ % 3, 1.25, this.next, 0.8, 1.2);
        this.next += 5;
      }
      this.BARS.forEach(([, tone], i) => {
        if (held?.i === i) slides.goal[i] = held.at;
        else {
          if (t >= this.back[i]) this.send(i, 0, this.back[i], 0.8, 0);
          const at = follow(this.ways[i], t);
          slides.goal[i] = hover?.i === i && !held && !at ? 0.1 : at;
        }
        this.tones.goal[i] = (held ?? hover)?.i === i ? tone + 0.12 : tone;
        frame.box(...this.bar(i), clamp(this.tones.now[i]));
      });
      const whole = slides.now.every((x) => Math.abs(x) < 0.2);
      this.burst.goal = [Number(!whole)];
      const [burst] = this.burst.now;
      const size = 0.41 * (1 - ramp(burst, 0, 0.5));
      if (size > 0.01) frame.ball([H, H, H], size, 1);
      if (burst < 0.02 || burst > 0.98) return;
      this.SPARKS.forEach((way, i) => {
        const far = 0.26 + burst * (0.9 + 0.9 * noise(i));
        frame.ball([H + way[0] * far, H + way[1] * far - 0.8 * burst * burst, H + way[2] * far], 0.1 * (1 - burst) ** 0.7, 1);
      });
    }

    find(pointer) {
      const i = closest([0, 1, 2], (k) => pointer.hits(...this.bar(k)));
      return pointer.hits(...this.bar(i)) < Infinity ? { id: i, i } : undefined;
    }

    hold(pointer, { i }) {
      const at = this.slides.now[i];
      this.held = { i, at, from: at - pointer.along(this.BARS[i][0], this.axis(i)) };
    }

    // The bar resists before it leaves its lock, and it is drawn back to it when it is close.
    move(pointer) {
      const { i, from } = this.held;
      const at = bend(from + pointer.along(this.BARS[i][0], this.axis(i)), this.RANGE[i], 0.12);
      this.held.at = Math.abs(at) < 0.3 ? at * 0.3 : at;
    }

    drop(t) {
      const { i, at } = this.held;
      this.held = undefined;
      const ahead = clamp(at + this.slides.velocity[i] * 0.08, ...this.RANGE[i]);
      const home = Math.abs(ahead) < 0.35;
      this.ways[i] = glide(0, home ? 0 : ahead);
      this.back[i] = home ? Infinity : t + 4;
      this.next = Math.max(this.next, t + 7);
      this.until = t + 0.8;
    }

    press(pointer, handle, t) {
      if (!handle) return;
      const { i } = handle;
      this.send(i, Math.abs(this.slides.goal[i]) < 0.35 ? 1.25 : 0, t, 0.35, 4);
      this.next = Math.max(this.next, t + 7);
      this.until = t + 1;
    }
  }

  // The vote is where the curve meets the axis. The points of one party fit many curves, all of them fit only one.
  class Vote extends Scene {
    name = 'vote';
    fit = [10.6, 7.6];
    turn = 0.5;
    tilt = [-0.1, 0.5];
    rest = 3;
    camera = { yaw: 0, pitch: 0, target: [0.1, 0.35, 0] };
    START = -4.6;
    END = 4.8;
    LOW = -2.7;
    HIGH = 3.4;
    XS = [-3.5, -1.55, 0.35, 2, 3.75];
    PARTIES = [[1, 3], [2], [0, 4]];
    WHOLE = 4.6;
    TURN = 2.4;
    start = 0;
    pulled = 5;
    round = 0;
    SAMPLES = range(95, (i) => mix(this.START, this.END, i / 94));
    // Weight of the five points in each sample, by Lagrange interpolation. The first sample is the vote.
    WEIGHTS = this.SAMPLES.map((x) => this.weights(x));
    points = new Springs(this.XS.map(this.curve([0.1, 0.5, -0.35, -0.75, 1.35])), 15, 0.42);
    spread = new Springs([0, 0, 0], 7, 0.7);
    fan = new Springs([0], 9, 0.7);
    glow = new Springs(range(6, () => 0), 14, 0.7);

    get parts() {
      return [this.points, this.spread, this.fan, this.glow];
    }

    weights(x) {
      return this.XS.map((a) => this.XS.reduce((product, b) => (a === b ? product : (product * (x - b)) / (a - b)), 1));
    }

    // Chebyshev polynomials keep every curve of degree four inside the frame.
    curve(terms) {
      return (x) => {
        const u = x / 5;
        return dot([1, u, 2 * u * u - 1, 4 * u ** 3 - 3 * u, 8 * u ** 4 - 8 * u * u + 1], terms);
      };
    }

    // How the five points move when the visitor drags one of them, or the vote. The vote takes the points of one party with it.
    way(id) {
      if (id < 5) return range(5, (k) => Number(k === id));
      const free = (x) => [1, 2, 3].reduce((product, k) => product * (x - this.XS[k]), 1);
      return this.XS.map((x) => free(x) / free(this.START));
    }

    progress(t) {
      return ((t - this.start) % (this.WHOLE + 3 * this.TURN)) / (this.WHOLE + 3 * this.TURN);
    }

    draw(frame, t) {
      const { START, LOW, HIGH, XS, PARTIES, WHOLE, TURN, SAMPLES, WEIGHTS, held, near, glow } = this;
      const FRONT = [0, 0, 1];
      // While the visitor is around, the whole curve stays in view.
      if (held || (near && !this.peek && t - this.start > 3)) this.start = t - 3;
      const now = (t - this.start) % (WHOLE + 3 * TURN);
      if (this.peek && now < WHOLE) this.peek = false;
      const sliding = !held && now > 0.8 && now < 2.8;
      if (!sliding) this.slide = undefined;
      else this.slide ??= this.another(t);
      if (sliding) {
        this.pulled = 5;
        this.points.goal = follow(this.slide, t);
      }
      const party = now < WHOLE ? -1 : Math.floor((now - WHOLE) / TURN);
      this.spread.goal = [0, 1, 2].map((i) => Number(i === party));
      this.fan.goal = [Number(Boolean(held) || (sliding && now < 2.4))];
      glow.goal = range(6, (id) => Number((held ?? this.hover)?.id === id));

      const at = WEIGHTS.map((row) => dot(row, this.points.now));
      const [vote] = at;
      const spread = this.spread.now.map((x) => clamp(x, 0, 1.2));
      const all = clamp(1 - Math.max(...spread));
      const line = (ys) => ys.map((y, i) => [SAMPLES[i], y, 0]);
      [LOW, HIGH].forEach((end, i) => frame.stroke([[START, vote + (i - 0.5) * all, 0], [START, end, 0]], 0.04, 0.35, FRONT));
      const thin = (ys, alpha) => frame.stroke(line(ys), 0.03, ([, y]) => 0.3 * alpha * clamp(2 * Math.min(y - LOW, HIGH - y)), FRONT);

      // Other curves leave the real one and pass through the points of one party.
      PARTIES.forEach((party, i) => {
        if (spread[i] < 0.01) return;
        const [a, b] = [party[0], party[party.length - 1]];
        for (let k = 0; k < 28; k++) {
          const other = this.curve([0, 0.9, 0.9, 1.1, 1.1].map((size, j) =>
            size * 1.5 * (noise(k * 9 + j * 3 + i) - 0.5) + 0.16 * Math.sin(t * 0.7 + k * 1.7 + j)));
          const [da, db] = [a, b].map((m) => this.points.now[m] - other(XS[m]));
          const slope = a === b ? 0 : (db - da) / (XS[b] - XS[a]);
          const ys = SAMPLES.map((x, s) => mix(at[s], other(x) + da + slope * (x - XS[a]), spread[i]));
          thin(ys, clamp(4 * spread[i]));
        }
      });
      const [fan] = this.fan.now;
      if (fan > 0.01) {
        const rows = WEIGHTS.map((row) => dot(row, this.way(this.pulled)));
        for (let k = -4; k <= 4; k++) if (k) thin(at.map((y, s) => y + 0.55 * k * fan * rows[s]), clamp(2 * fan));
      }
      if (all > 0.01) {
        frame.stroke(line(at), 0.09, all, FRONT);
        frame.ball([START, vote, 0], (0.17 + 0.05 * glow.now[5]) * all, 1);
        for (const sign of [-1, 1]) {
          const tip = (y, half) => [[START, vote + sign * (y + 0.06 * glow.now[5]), 0], [1, 0, 0], half];
          frame.band([tip(0.32, 0.11), tip(0.5, 0)], (0.55 + 0.45 * clamp(glow.now[5])) * all);
        }
      }
      XS.forEach((x, m) => {
        const owner = PARTIES.findIndex((members) => members.includes(m));
        const size = Math.max(spread[owner], all) + 0.25 * glow.now[m];
        if (size > 0.02) frame.ball([x, this.points.now[m], 0], 0.25 * Math.min(size, 1.3), [0.95, 0.5, 0.1][owner]);
      });
      this.labels = [[START + 0.85, vote + 0.1, 0]];
      this.labelled = all;
    }

    find(pointer) {
      const { points, START } = this;
      const id = pointer.nearest([...this.XS.map((x, k) => [x, points.now[k], 0]), [START, dot(this.WEIGHTS[0], points.now), 0]], 0.45);
      return id < 0 ? undefined : { id, lock: true };
    }

    hold(pointer, { id }) {
      const x = [...this.XS, this.START][id];
      this.pulled = id;
      this.held = { id, x, from: [...this.points.goal], y: pointer.along([x, 0, 0], [0, 1, 0]) };
    }

    // How far the points can go in one way with the curve inside the figure. The vote stops half a unit before.
    room(from, way) {
      let [low, high] = [-6, 6];
      this.WEIGHTS.forEach((row, s) => {
        const [height, rise] = [dot(row, from), dot(row, way)];
        const ends = [this.LOW + (s ? 0 : 0.5), this.HIGH - (s ? 0 : 0.5)].map((end) => (end - height) / rise).sort((a, b) => a - b);
        if (Math.abs(rise) > 1e-3) [low, high] = [Math.max(low, Math.min(ends[0], 0)), Math.min(high, Math.max(ends[1], 0))];
      });
      return [low, high];
    }

    // The vote moves to another place, up and down by turns.
    another(t) {
      const { goal } = this.points;
      const [low, high] = this.room(goal, this.way(5));
      const by = (0.6 + 0.4 * noise(++this.round)) * (high > -low ? high : low);
      return glide([...goal], add(goal, this.way(5), by), t, 1.6);
    }

    move(pointer) {
      const { id, x, from, y } = this.held;
      const way = this.way(id);
      this.points.goal = add(from, way, bend(pointer.along([x, 0, 0], [0, 1, 0]) - y, this.room(from, way), 0.12));
    }

    drop() {
      this.held = undefined;
    }

    // Shows what the party that owns a point can see.
    press(pointer, handle, t) {
      if (!handle || handle.id === 5) return;
      this.start = t - this.WHOLE - this.PARTIES.findIndex((party) => party.includes(handle.id)) * this.TURN;
      this.peek = true;
      this.until = t + this.TURN;
    }
  }

  // A tree of Merkle trees, on three floors. Each leaf of the two upper floors signs the root of a tree of the floor below.
  const FLOORS = [19, 11, 1];
  const HYPERTREE = [];
  let trees = 0;
  const plant = (x, z, floor, parent) => {
    const tree = trees++;
    const put = (kind, up, at) => HYPERTREE.push({ kind, parent: up, at, tree }) - 1;
    const root = put('root', parent, [x, FLOORS[floor] + 2.7, z]);
    for (const i of [-1, 1]) {
      const node = put('node', root, [x + 0.86 * i, FLOORS[floor] + 1.65, z]);
      for (const j of [-1, 1]) {
        const leaf = put('leaf', node, [x + 0.86 * i, FLOORS[floor], z + 0.86 * j]);
        const step = 5.4 / 2 ** floor;
        if (floor + 1 < FLOORS.length) plant(x + i * step, z + j * step, floor + 1, leaf);
      }
    }
  };
  plant(0, 0, 0);
  const PLATE = HYPERTREE.push({ kind: 'plate', at: [5.2, FLOORS[2], 12.5], tree: trees++ }) - 1;

  // SPHINCS signs each message with a random leaf of the lowest floor. The light goes up from it to the last root, the public key.
  // Then the parts of the signature leave the trees and line up on a plate.
  class Hypertree extends Scene {
    fit = [31, 32];
    rest = 4.4;
    camera = { ...ISOMETRIC, yaw: 0.36, target: [0, 5.5, 0], reach: 21, ground: 0, seam: 0.03 };
    PACE = 0.26;
    HALF = { leaf: [0.83, 0.13, 0.83], node: [0.27, 0.27, 0.27], root: [0.36, 0.36, 0.36], plate: [6.3, 0.13, 0.9] };
    PATHS = HYPERTREE.flatMap(({ kind, at }, id) => (kind === 'leaf' && at[1] === FLOORS[2] ? [this.climb(id)] : []));
    // The paths near the middle of the figure.
    SEEN = this.PATHS.filter(([leaf]) => {
      const [x, , z] = HYPERTREE[leaf].at;
      return Math.abs(x) < 4 && x < z + 1;
    });
    warm = new Springs(HYPERTREE.map(() => 0), 20, 0.95);
    pops = new Springs(HYPERTREE.map(() => 0), 20, 0.4);
    floats = new Springs(range(trees, () => 0), 5.5, 0.36);
    count = 0;

    constructor() {
      super();
      this.sign(0);
    }

    get parts() {
      return [this.warm, this.pops, this.floats];
    }

    climb(id) {
      return id === undefined ? [] : [id, ...this.climb(HYPERTREE[id].parent)];
    }

    // Each floor adds three parts to the signature: the leaf with its one-time signature, and the two neighbors that lead from it to
    // the root.
    sign(t, paths = this.SEEN) {
      const path = paths[Math.floor(noise(this.count++) * paths.length)];
      const beside = (id) => HYPERTREE.findIndex(({ parent }, other) => other !== id && parent === HYPERTREE[id].parent);
      this.old = this.shares?.map((share, k) => [this.signature[k], share]);
      this.shares = undefined;
      this.signature = [0, 3, 6].flatMap((i) => [path[i], beside(path[i]), beside(path[i + 1])]);
      this.path = path;
      this.start = t;
      this.until = t + this.rest;
    }

    // A one-time key is a set of hash chains, and the signed value says where to stop on each of them.
    chains(frame, id, [x, y, z], size, tone, rise = 1) {
      [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([i, j], k) => {
        const half = (0.18 + 0.38 * noise(4 * id + k)) * size * rise;
        frame.box([x + 0.44 * i * size, y + half, z + 0.44 * j * size], [0.2 * size, half, 0.2 * size], tone);
      });
    }

    // One of the parts, on its way from the tree to the plate.
    part(frame, k, id, share, size = 1) {
      const kind = k % 3;
      const [side, half] = this.HALF.leaf;
      const place = add(this.places[PLATE], [1.25 * (k - 4) + 0.5 * (Math.floor(k / 3) - 1), kind === 2 ? 0.5 : 2 * half, 0]);
      const at = add(blend(this.places[id], place, share), [0, 9 * share * (1 - share), 0]);
      if (kind === 2) {
        frame.ball(at, mix(0.27, 0.37, share) * size, 0.5);
        return;
      }
      const scale = mix(1, 0.7, share) * size;
      frame.box(at, [side * scale, half * size, side * scale], kind ? 0.5 : 0.72);
      if (!kind) this.chains(frame, id, add(at, [0, half, 0]), scale, 1);
    }

    // Signs another message each time that the figure moves by a quarter of the screen.
    scroll(place) {
      const step = Math.round(4 * place);
      if (step !== (this.step ?? step) && this.clock >= this.until) this.sign(this.clock);
      this.step = step;
    }

    draw(frame, t) {
      const { path, start, warm, pops, floats, PACE, HALF, hover } = this;
      const way = (t - start) / PACE;
      const { signature, old } = this;
      const goal = HYPERTREE.map((_, id) => {
        const [step, part] = [path.indexOf(id), signature.indexOf(id)];
        if (step >= 0 && way >= step) return 1;
        if (step < 0 && part >= 0 && way >= part + 1) return 0.5;
        return hover?.id === id ? 0.35 : 0;
      });
      if (this.clock === undefined) warm.set(goal);
      this.clock = t;
      goal.forEach((x, id) => {
        if (x < 1 || warm.goal[id] === 1) return;
        pops.velocity[id] += 5;
        if (HYPERTREE[id].kind === 'root') floats.velocity[HYPERTREE[id].tree] += 1.6;
      });
      warm.goal = goal;

      this.places = HYPERTREE.map(({ at: [x, y, z], tree }) => [x, y + floats.now[tree], z]);
      const ends = this.places.map((at, id) => {
        const { kind } = HYPERTREE[id];
        const tone = mix(kind === 'leaf' || kind === 'plate' ? 0.05 : 0.14, 1, clamp(warm.now[id]));
        if (kind === 'node' || kind === 'root') return [at, HALF[kind][0] * (1 + pops.now[id]), tone];
        frame.box(at, HALF[kind], Math.min(tone, 0.72));
        const rise = (warm.now[id] - 0.55) / 0.45 + pops.now[id];
        if (rise > 0) this.chains(frame, id, add(at, [0, HALF.leaf[1], 0]), 1, tone, rise);
        return [at, 0, tone];
      });
      HYPERTREE.forEach(({ kind, parent }, id) => {
        if (ends[id][1]) frame.ball(...ends[id]);
        if (parent === undefined) return;
        // The bars stand on the upper side of the leaves, or hang from the lower one.
        const [from, to] = kind === 'root' ? [parent, id] : [id, parent];
        const [at, radius, tone] = ends[from];
        const side = radius ? 0 : HALF.leaf[1] * (kind === 'root' ? -1 : 1);
        frame.link([add(at, [0, side, 0]), radius, tone], ends[to], 0.055, mix(0.12, 1, clamp(Math.min(warm.now[id], warm.now[parent]))));
      });
      const last = Math.floor(way);
      if (last >= 0 && last + 1 < path.length) {
        const [from, to] = [path[last], path[last + 1]].map((id) => this.places[id]);
        frame.ball(blend(from, to, smooth(way - last)), 0.17, 1);
      }

      const left = 1 - smooth(clamp((t - start) / 0.4));
      if (left) old?.forEach(([id, share], k) => share && this.part(frame, k, id, share, left));
      const shares = signature.map((_, k) => smooth(clamp((t - start - path.length * PACE - 0.08 * k) / 0.8)));
      shares.forEach((share, k) => share && this.part(frame, k, signature[k], share));
      if (this.shares?.some((share, k) => share < 1 && shares[k] === 1)) floats.velocity[HYPERTREE[PLATE].tree] -= 0.7;
      this.shares = shares;
    }

    find(pointer) {
      const gaps = this.places.map((at, id) => pointer.hits(at, this.HALF[HYPERTREE[id].kind]));
      const id = gaps.indexOf(Math.min(...gaps));
      return gaps[id] < Infinity ? { id, only: 'press' } : undefined;
    }

    // The trees float, and the pointer rocks those that it passes over.
    brush(pointer) {
      const { places, last, floats } = this;
      if (last) {
        const speed = Math.min(Math.hypot(pointer.x - last[0], pointer.y - last[1]) * pointer.camera.unit, 2);
        places.forEach((at, id) => {
          if (HYPERTREE[id].kind !== 'node' && id !== PLATE) return;
          floats.velocity[HYPERTREE[id].tree] -= 0.6 * speed * Math.exp(-((pointer.to(at) * pointer.camera.unit) ** 2) / 5);
        });
      }
      this.last = [pointer.x, pointer.y];
    }

    leave() {
      this.last = undefined;
    }

    // Signs with a leaf below the part that the visitor presses, or with any leaf when it is the plate.
    press(pointer, handle, t) {
      if (!handle) return;
      this.floats.velocity[HYPERTREE[handle.id].tree] -= 3;
      this.sign(t, handle.id === PLATE ? this.SEEN : this.PATHS.filter((path) => path.includes(handle.id)));
    }
  }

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
  class Search extends Scene {
    fit = [33, 21];
    first = 0.4;
    rest = 4.3;
    camera = { ...ISOMETRIC, target: [0, 2.2, 0], reach: 18, ground: 0, seam: 0.035 };
    N = 23;
    RATE = 52;
    ground = new Membrane(this.N, { pace: 9, hold: 20, drag: 3 });
    PLACES = range(this.N ** 2, (k) => [(k % this.N) - 11, Math.floor(k / this.N) - 11]);
    HEIGHTS = this.PLACES.map(([x, z]) => relief(x, z)[0]);
    hand = new Springs([0, 0], 20, 0.7);
    searches = range(24, (i) => this.search(this.descend(noise(i * 3.3) * 19 - 9.5, noise(i * 7.7 + 2) * 19 - 9.5), 0.4 + noise(i)));

    get parts() {
      return [this.ground, this.hand, ...this.searches.flatMap(({ weight, size }) => [weight, size])];
    }

    descend(x, z, [vx, vz] = [0, 0]) {
      return range(260, (i) => {
        if (i) {
          const [, dx, dz] = relief(x, z);
          vx = vx * 0.86 - dx * 0.03;
          vz = vz * 0.86 - dz * 0.03;
          x = clamp(x + vx, -10.6, 10.6);
          z = clamp(z + vz, -10.6, 10.6);
        }
        return [x, z];
      });
    }

    search(path, start, height = 0) {
      const search = { path, start, size: new Springs([0.42], 16, 0.6) };
      search.weight = new Weight(height, {
        gravity: 34, bounce: 0.4, hit: (speed) => this.ground.push(path[0], -0.5 * speed, 1),
      });
      return search;
    }

    // The spheres roll once, when the middle of the figure comes into view.
    scroll(place) {
      if (place < 0.45) this.until = Math.max(this.until, this.rest);
    }

    // The tops of the columns, joined into a smooth surface for the spheres to roll on.
    surface(x, z) {
      const [i, j] = [x, z].map((c) => clamp(Math.floor(c + 11), 0, this.N - 2));
      const [u, v] = [x + 11 - i, z + 11 - j];
      const at = (a, b) => this.HEIGHTS[(j + b) * this.N + i + a] + this.ground.heights[(j + b) * this.N + i + a];
      return mix(mix(at(0, 0), at(1, 0), u), mix(at(0, 1), at(1, 1), u), v);
    }

    where({ path, start, weight }, t) {
      const age = clamp((t - start) * this.RATE, 0, path.length - 1.001);
      const [x, z] = blend(path[Math.floor(age)], path[Math.floor(age) + 1], age % 1);
      return [x, this.surface(x, z) + 0.42 + weight.height, z];
    }

    draw(frame, t) {
      const { N, held, hover, hand, PLACES, HEIGHTS, ground } = this;
      const trail = new Float32Array(N * N);
      this.searches.forEach((search, i) => {
        const { path, start, size, weight } = search;
        const lifted = held?.i === i;
        const age = lifted ? -1 : clamp(Math.floor((t - start) * this.RATE), 0, path.length - 1);
        for (let k = 0; k <= age; k++) {
          const at = Math.round(path[k][1] + 11) * N + Math.round(path[k][0] + 11);
          trail[at] = Math.max(trail[at], clamp(1 - (age - k) / 110) * 0.5);
        }
        size.goal = [lifted || hover?.i === i ? 0.56 : 0.42];
        const [x, z] = hand.now;
        const at = lifted ? [x, this.surface(x, z) + 0.42 + weight.height, z] : this.where(search, t);
        frame.ball(at, size.now[0], 1);
      });
      PLACES.forEach(([x, z], k) => {
        const tone = clamp(0.36 - HEIGHTS[k] * 0.09);
        const y = Math.max(HEIGHTS[k] + ground.heights[k], 0.1);
        frame.box([x, y / 2, z], [0.5, y / 2, 0.5], tone);
        if (trail[k] > 0.01) frame.box([x, y, z], [0.5, 0.02, 0.5], tone + trail[k]);
      });
    }

    // Place of the terrain under the pointer. It is searched in half steps, which also settle on steep slopes.
    under(pointer) {
      let p = pointer.floor(2);
      for (let i = 0; i < 8; i++) p = blend(p, pointer.floor(relief(p[0], p[2])[0]), 0.5);
      return [p[0], p[2]];
    }

    find(pointer, t) {
      const i = pointer.nearest(this.searches.map((search) => this.where(search, t)), 0.6);
      return i < 0 ? undefined : { id: i, i };
    }

    brush(pointer) {
      const at = this.under(pointer);
      if (this.last) this.ground.push(at, 1.3 * Math.min(distance(at, this.last), 2), 1.1);
      this.last = at;
    }

    leave() {
      this.last = undefined;
    }

    hold(pointer, { i }, t) {
      const [x, , z] = this.where(this.searches[i], t);
      this.held = { i };
      this.hand.set([x, z]);
    }

    move(pointer) {
      this.hand.goal = this.under(pointer).map((c) => clamp(c, -10.6, 10.6));
      this.searches[this.held.i].weight.hung = 1.5;
    }

    launch(place, height, throwing, t) {
      const search = this.search(this.descend(...place, throwing.map((v) => clamp((v * 0.6) / this.RATE, -0.5, 0.5))), t, height);
      search.weight.fall();
      this.until = t + 6;
      return search;
    }

    drop(t) {
      const { i } = this.held;
      this.held = undefined;
      this.searches.splice(i, 1, this.launch(this.hand.now, this.searches[i].weight.height, this.hand.velocity, t));
    }

    press(pointer, handle, t) {
      const place = this.under(pointer);
      if (handle || Math.max(...place.map(Math.abs)) > 11) return;
      this.searches.push(this.launch(place, 4, [0, 0], t));
      if (this.searches.length > 40) this.searches.shift();
    }
  }

  studio.scenes = {
    field: () => new Reduction(),
    lost: () => new Lost(),
    tree: () => new Tree(),
    matrices: () => new Folding(),
    sheet: () => new Sheet(),
    token: () => new Token(),
    vote: () => new Vote(),
    hypertree: () => new Hypertree(),
    search: () => new Search(),
  };
  Object.assign(studio, { Springs, math: { clamp, mix, add, dot, distance, bend, pull } });
})();
