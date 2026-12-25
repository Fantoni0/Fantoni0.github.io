// 1-bit WebGL view of a lattice in three dimensions while LLL reduces its basis.
(function () {
  'use strict';

  const figure = document.getElementById('lattice');
  const canvas = figure?.querySelector('canvas');
  if (!canvas) return;

  const FPS = 24;
  const RADIUS = 3.1;
  const SPHERE = 0.17;
  const DISTANCE = 10;
  const DELTA = 0.99;

  const REDUCED = [[1, 0.08, 0.05], [-0.12, 1.02, 0.1], [0.06, -0.14, 1.05]];
  const IDENTITY = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

  const add = (a, b, k = 1) => a.map((x, i) => x + k * b[i]);
  const dot = (a, b) => a.reduce((sum, x, i) => sum + x * b[i], 0);
  const norm = (a) => Math.sqrt(dot(a, a));
  const copy = (m) => m.map((row) => row.slice());
  const real = (coords) => coords.map((row) =>
    row.reduce((sum, c, i) => add(sum, REDUCED[i], c), [0, 0, 0]));

  function gramSchmidt(basis) {
    const star = [];
    const mu = [[], [], []];
    basis.forEach((b, i) => {
      let v = b;
      for (let j = 0; j < i; j++) {
        mu[i][j] = dot(b, star[j]) / dot(star[j], star[j]);
        v = add(v, star[j], -mu[i][j]);
      }
      star.push(v);
    });
    return { star, mu };
  }

  // Bases are stored as integer coordinates over REDUCED, so every step stays on the lattice exactly.
  function lll(start) {
    const coords = copy(start);
    const steps = [];
    let k = 1;
    while (k < 3) {
      for (let j = k - 1; j >= 0; j--) {
        const q = Math.round(gramSchmidt(real(coords)).mu[k][j]);
        if (q !== 0) {
          coords[k] = add(coords[k], coords[j], -q);
          const factor = Math.abs(q) === 1 ? '' : `${Math.abs(q)}*`;
          steps.push({ row: k, coords: copy(coords), text: `b${k + 1} ${q > 0 ? '-' : '+'}= ${factor}b${j + 1}` });
        }
      }
      const { star, mu } = gramSchmidt(real(coords));
      if (dot(star[k], star[k]) >= (DELTA - mu[k][k - 1] ** 2) * dot(star[k - 1], star[k - 1])) {
        k++;
      } else {
        [coords[k], coords[k - 1]] = [coords[k - 1], coords[k]];
        steps.push({ coords: copy(coords), text: `swap b${k}, b${k + 1}` });
        k = Math.max(k - 1, 1);
      }
    }
    return steps;
  }

  const corners = (basis) => Array.from({ length: 8 }, (_, i) =>
    basis.reduce((sum, b, axis) => (i >> axis & 1 ? add(sum, b) : sum), [0, 0, 0]));

  // Random unimodular transformation with long vectors and a cell that fits in the view.
  function scramble(random) {
    for (;;) {
      const coords = copy(IDENTITY);
      for (let i = 0; i < 6; i++) {
        const a = Math.floor(random() * 3);
        const b = (a + 1 + Math.floor(random() * 2)) % 3;
        coords[a] = add(coords[a], coords[b], random() < 0.5 ? 1 : -1);
      }
      const basis = real(coords);
      const lengths = basis.map(norm).sort((x, y) => x - y);
      const steps = lll(coords);
      if (lengths[2] > 2.3 && lengths[1] > 1.6 && steps.length > 3 && steps.length < 8
        && corners(basis).every((p) => norm(p) < 0.95 * RADIUS)) {
        return { coords, steps };
      }
    }
  }

  function seeded(seed) {
    return () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 2 ** 32;
    };
  }

  const DITHER = `
    float bayer2(vec2 a) { a = mod(floor(a), 2.); return fract(a.x / 2. + a.y * a.y * .75); }
    float bayer4(vec2 a) { return bayer2(.5 * a) * .25 + bayer2(a); }
    float bayer8(vec2 a) { return bayer4(.5 * a) * .25 + bayer2(a); }`;

  const POINT_VERTEX = `
    attribute vec3 position;
    uniform mat3 rotation;
    uniform vec2 size;
    uniform vec2 center;
    uniform float scale;
    varying float fade;
    varying float diameter;
    void main() {
      vec3 p = rotation * position;
      float depth = ${DISTANCE.toFixed(1)} - p.z;
      float zoom = scale * ${DISTANCE.toFixed(1)} / depth;
      vec2 pixel = floor(center + p.xy * zoom) + .5;
      diameter = floor(${SPHERE.toFixed(2)} * zoom) * 2. + 1.;
      fade = 1. - smoothstep(.7, 1.05, length(position) / ${RADIUS.toFixed(1)});
      fade *= mix(.3, 1., smoothstep(-3., .5, p.z));
      gl_Position = vec4(pixel / size * 2. - 1., depth / 30., 1.);
      gl_PointSize = diameter;
    }`;

  const PRECISION = `
    #ifdef GL_FRAGMENT_PRECISION_HIGH
    precision highp float;
    #else
    precision mediump float;
    #endif`;

  const POINT_FRAGMENT = `${PRECISION}
    uniform float dark;
    varying float fade;
    varying float diameter;
    ${DITHER}
    void main() {
      vec2 cell = floor(gl_PointCoord * diameter);
      vec2 c = (cell + .5) / diameter * 2. - 1.;
      float r = length(c);
      if (r > 1.) discard;
      float threshold = bayer8(cell) + .008;
      if (fade < threshold) discard;
      vec3 normal = vec3(c.x, -c.y, sqrt(1. - r * r));
      float light = .06 + 1.05 * max(dot(normal, normalize(vec3(-.55, .65, .55))), 0.);
      float white = step(threshold, light);
      if (dark < .5 && r > 1. - 2. / diameter) white = 0.;
      gl_FragColor = vec4(vec3(white), 1.);
    }`;

  const FLAT_VERTEX = `
    attribute vec3 position;
    uniform vec2 size;
    void main() { gl_Position = vec4(position.xy / size * 2. - 1., position.z, 1.); }`;

  const FLAT_FRAGMENT = `${PRECISION}
    uniform float density;
    uniform float white;
    ${DITHER}
    void main() {
      if (density < bayer8(gl_FragCoord.xy) + .008) discard;
      gl_FragColor = vec4(vec3(white), 1.);
    }`;

  const gl = canvas.getContext('webgl', { antialias: false, alpha: false, powerPreference: 'low-power' });
  if (!gl) {
    figure.dataset.still = '';
    return;
  }

  function program(vertex, fragment) {
    const p = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(p, shader);
    }
    gl.bindAttribLocation(p, 0, 'position');
    gl.linkProgram(p);
    const uniforms = {};
    const count = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) || 0;
    for (let i = 0; i < count; i++) {
      const { name } = gl.getActiveUniform(p, i);
      uniforms[name] = gl.getUniformLocation(p, name);
    }
    return { p, uniforms };
  }

  let points, flat, pointBuffer, flatBuffer, pointCount;

  function setup() {
    points = program(POINT_VERTEX, POINT_FRAGMENT);
    flat = program(FLAT_VERTEX, FLAT_FRAGMENT);
    const positions = [];
    const span = Math.ceil(RADIUS) + 1;
    for (let x = -span; x <= span; x++) {
      for (let y = -span; y <= span; y++) {
        for (let z = -span; z <= span; z++) {
          const [p] = real([[x, y, z]]);
          if (norm(p) < RADIUS) positions.push(...p);
        }
      }
    }
    pointCount = positions.length / 3;
    pointBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, pointBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(positions), gl.STATIC_DRAW);
    flatBuffer = gl.createBuffer();
    gl.enableVertexAttribArray(0);
    gl.enable(gl.DEPTH_TEST);
  }

  const view = { yaw: 0.62, pitch: 0.42, width: 1, height: 1, x: 0, y: 0, cell: 1, scale: 1 };
  const status = figure.querySelector('[data-status]');
  const labels = [...figure.querySelectorAll('[data-vector]')];

  let coords, basis, steps, done, current, wait;

  function rotation() {
    const [cy, sy, cp, sp] = [Math.cos(view.yaw), Math.sin(view.yaw), Math.cos(view.pitch), Math.sin(view.pitch)];
    return [[cy, 0, sy], [sp * sy, cp, -sp * cy], [-cp * sy, sp, cp * cy]];
  }

  function project(r, p) {
    const [x, y, z] = r.map((row) => dot(row, p));
    const depth = DISTANCE - z;
    const zoom = (view.scale * DISTANCE) / depth;
    return [view.x + x * zoom, view.y + y * zoom, depth / 30, zoom];
  }

  function draw(vertices, white, density = 1, mode = gl.TRIANGLES) {
    gl.uniform1f(flat.uniforms.white, white);
    gl.uniform1f(flat.uniforms.density, density);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(vertices.flatMap((v) => v.slice(0, 3))), gl.DYNAMIC_DRAW);
    gl.drawArrays(mode, 0, vertices.length);
  }

  // Screen-space triangles of an arrow that stops at the surface of the sphere it points to.
  function arrow([x0, y0], [x1, y1, , zoom], grow) {
    const distance = Math.hypot(x1 - x0, y1 - y0) || 1;
    const [ux, uy] = [(x1 - x0) / distance, (y1 - y0) / distance];
    const at = (along, across) => [x0 + ux * along - uy * across, y0 + uy * along + ux * across, -1];
    const length = Math.max(distance - SPHERE * zoom - 1, 4);
    const neck = length - Math.min(8, length / 2);
    const half = 1 + grow;
    return [
      at(0, -half), at(neck, -half), at(neck, half), at(0, -half), at(neck, half), at(0, half),
      at(neck - grow, -4.5 - grow * 1.6), at(length + grow * 2, 0), at(neck - grow, 4.5 + grow * 1.6),
    ];
  }

  function render() {
    const dark = window.theme.dark ? 1 : 0;
    const paper = 1 - dark;
    const r = rotation();
    gl.viewport(0, 0, view.width, view.height);
    gl.clearColor(paper, paper, paper, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    gl.useProgram(points.p);
    gl.uniformMatrix3fv(points.uniforms.rotation, false, [0, 1, 2].flatMap((c) => r.map((row) => row[c])));
    gl.uniform2f(points.uniforms.size, view.width, view.height);
    gl.uniform2f(points.uniforms.center, view.x, view.y);
    gl.uniform1f(points.uniforms.scale, view.scale);
    gl.uniform1f(points.uniforms.dark, dark);
    gl.bindBuffer(gl.ARRAY_BUFFER, pointBuffer);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.POINTS, 0, pointCount);

    gl.useProgram(flat.p);
    gl.uniform2f(flat.uniforms.size, view.width, view.height);
    gl.bindBuffer(gl.ARRAY_BUFFER, flatBuffer);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);

    const cell = corners(basis).map((p) => project(r, p));

    // The three faces of the cell that look at the viewer, each with its own dither density.
    gl.depthMask(false);
    [[1, 2, 0.34], [0, 2, 0.2], [0, 1, 0.1]].forEach(([a, b, density]) => {
      const [i, j] = [1 << a, 1 << b];
      const face = (o) => [cell[o], cell[o + i], cell[o + i + j], cell[o + j]];
      const depth = (o) => face(o).reduce((sum, p) => sum + p[2], 0);
      const opposite = 7 - i - j;
      const [p, q, s, t] = face(depth(0) < depth(opposite) ? 0 : opposite);
      draw([p, q, s, p, s, t], dark, density);
    });
    const edges = [];
    for (let i = 0; i < 8; i++) {
      for (let axis = 0; axis < 3; axis++) {
        if (!(i >> axis & 1)) edges.push(cell[i], cell[i + (1 << axis)]);
      }
    }
    draw(edges, dark, 1, gl.LINES);

    gl.disable(gl.DEPTH_TEST);
    const origin = cell[0];
    const tips = basis.map((b) => project(r, b));
    const order = [0, 1, 2].sort((a, b) => tips[b][2] - tips[a][2]);
    for (const i of order) draw(arrow(origin, tips[i], 1.6), paper);
    for (const i of order) draw(arrow(origin, tips[i], 0), dark);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);

    labels.forEach((label, i) => {
      const [dx, dy] = [tips[i][0] - origin[0], tips[i][1] - origin[1]];
      const length = Math.hypot(dx, dy) || 1;
      const gap = SPHERE * tips[i][3] + 7;
      const x = Math.round(tips[i][0] + (dx / length) * gap) * view.cell;
      const y = Math.round(view.height - tips[i][1] - (dy / length) * gap) * view.cell;
      label.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`;
    });
  }

  function describe(text) {
    const longest = `longest vector ${Math.max(...real(coords).map(norm)).toFixed(1)}`;
    const progress = `LLL ${done}/${steps.length}`;
    status.replaceChildren(...[progress, text, longest].filter(Boolean).map((part) => {
      const span = document.createElement('span');
      span.textContent = part;
      return span;
    }));
  }

  function restart(random) {
    ({ coords, steps } = scramble(random));
    basis = real(coords);
    done = 0;
    current = null;
    wait = 1.6;
    describe('');
  }

  const ease = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2);

  function advance(seconds) {
    if (wait > 0) {
      wait -= seconds;
      return;
    }
    if (!current) {
      if (done === steps.length) {
        restart(Math.random);
        return;
      }
      const step = steps[done];
      current = { step, from: copy(basis), to: real(step.coords), time: 0 };
      if (step.row === undefined) basis = current.to;
    }
    const { step, from, to } = current;
    current.time += seconds;
    const t = Math.min(current.time / 0.9, 1);
    if (step.row !== undefined) {
      basis[step.row] = add(from[step.row], add(to[step.row], from[step.row], -1), ease(t));
    }
    if (t === 1) {
      coords = step.coords;
      basis = to;
      current = null;
      done++;
      wait = done === steps.length ? 7 : 0.7;
      describe(step.text);
    }
  }

  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const toggle = figure.querySelector('[data-toggle]');
  let playing = !reduced.matches;
  let visible = true;
  let dragging = null;
  let last = 0;
  let request = 0;

  function frame(now) {
    request = 0;
    if (now - last < 1000 / FPS - 4) {
      schedule();
      return;
    }
    const seconds = Math.min((now - last) / 1000, 0.1);
    last = now;
    if (playing) {
      advance(seconds);
      if (!dragging) view.yaw += seconds * 0.11;
    }
    render();
    if (playing && visible && !document.hidden) schedule();
  }

  function schedule() {
    request ||= requestAnimationFrame(frame);
  }

  function setPlaying(value) {
    playing = value;
    toggle.textContent = playing ? 'Pause' : 'Play';
    schedule();
  }

  // The lattice takes the space beside the introduction, or the full width when it sits below.
  function resize() {
    const box = canvas.parentElement.getBoundingClientRect();
    if (!box.width) return;
    const text = document.querySelector('.intro').getBoundingClientRect();
    const beside = text.bottom > box.top;
    const left = beside ? text.right + 24 : 0;
    const right = beside ? box.width - text.left : box.width;
    const ratio = window.devicePixelRatio || 1;
    view.cell = Math.max(1, Math.round((beside ? 3 : 2) * ratio)) / ratio;
    view.width = Math.ceil(box.width / view.cell);
    view.height = Math.ceil(box.height / view.cell);
    view.x = Math.round((left + right) / 2 / view.cell);
    view.y = Math.round(view.height / 2);
    view.scale = Math.min(box.height, right - left) / 2 / view.cell / (RADIUS + 0.2);
    canvas.width = view.width;
    canvas.height = view.height;
    canvas.style.width = `${view.width * view.cell}px`;
    canvas.style.height = `${view.height * view.cell}px`;
    render();
  }

  canvas.addEventListener('pointerdown', (e) => {
    dragging = { x: e.clientX, y: e.clientY };
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    view.yaw += (e.clientX - dragging.x) * 0.006;
    view.pitch = Math.max(-1.3, Math.min(1.3, view.pitch + (e.clientY - dragging.y) * 0.006));
    dragging = { x: e.clientX, y: e.clientY };
    schedule();
  });
  for (const type of ['pointerup', 'pointercancel']) canvas.addEventListener(type, () => { dragging = null; });

  toggle.addEventListener('click', () => setPlaying(!playing));
  figure.querySelector('[data-restart]').addEventListener('click', () => {
    restart(Math.random);
    schedule();
  });
  reduced.addEventListener('change', () => setPlaying(!reduced.matches));
  document.addEventListener('themechange', schedule);
  document.addEventListener('visibilitychange', schedule);
  canvas.addEventListener('webglcontextlost', (e) => e.preventDefault());
  canvas.addEventListener('webglcontextrestored', () => {
    setup();
    schedule();
  });
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    schedule();
  }).observe(canvas);

  setup();
  restart(seeded(4));
  new ResizeObserver(resize).observe(canvas.parentElement);
  figure.querySelectorAll('[hidden]').forEach((element) => { element.hidden = false; });
  setPlaying(playing);
})();
