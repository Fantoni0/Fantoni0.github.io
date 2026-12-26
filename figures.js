// Puts a figure in each stage of the page, and takes care of its size, its control, the pointer and the loop that draws what moves.
(function () {
  'use strict';

  const root = document.documentElement;
  const { studio } = window;
  if (!studio) {
    root.classList.add('stills');
    return;
  }
  const { Springs, math: { clamp, mix, add, dot, distance, bend, pull } } = studio;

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
      return x > 0.03 && x < 0.97 && y > 0.06 && y < 0.84;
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

  const MOST_PIXELS = 6e6;
  const CONTROL = `<svg viewBox="0 0 44 44" aria-hidden="true">
    <circle cx="22" cy="22" r="20.5"/><circle class="progress" cx="22" cy="22" r="20.5" pathLength="1"/>
    <path class="pause" d="M16 15h4v14h-4zM24 15h4v14h-4z"/><path class="go" d="M18 14.5v15L30 22z"/>
  </svg>`;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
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
    const scene = studio.scenes[stage.dataset.scene]();
    return {
      stage,
      canvas,
      scene,
      context: canvas.getContext('2d', { alpha: false }),
      labels: [...stage.querySelectorAll('.tag')],
      output: box.querySelector('[data-status]') ?? stage.parentElement.querySelector('output'),
      time: reduced.matches ? scene.rest : scene.first,
      playing: !reduced.matches,
      pace: new Springs([Number(!reduced.matches)], 9, 0.95),
      turn: { value: 0, speed: 0, range: [-scene.turn, scene.turn] },
      tilt: { value: 0, speed: 0, range: scene.tilt },
      // Small turns that follow the pointer, and the place of the figure on the screen.
      lean: new Springs([0, 0, 0], 6, 0.85),
      visible: false,
      calm: 0,
    };
  });

  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

  function view({ scene, canvas, turn, tilt, lean, time }) {
    const camera = { ...scene.camera };
    camera.yaw += bend(turn.value, turn.range) + scene.drift * time + lean.now[0] + lean.now[2];
    camera.pitch += bend(tilt.value, tilt.range) + lean.now[1];
    camera.unit = Math.max(scene.fit[0] / canvas.width, scene.fit[1] / canvas.height);
    // From another side the scene can look larger, so the view moves back until its hull fits.
    const [right, up] = studio.axes(camera);
    for (const point of scene.hull ?? []) {
      const [x, y] = [right, up].map((axis) => 2.08 * Math.abs(dot(add(point, camera.target, -1), axis)));
      camera.unit = Math.max(camera.unit, x / canvas.width, y / canvas.height);
    }
    scene.fade?.(camera, canvas);
    return camera;
  }

  function paint(figure) {
    const { scene, canvas, context, labels, output, time, ring, line } = figure;
    figure.stale = false;
    if (!figure.size || !figure.visible) return false;
    const frame = new studio.Frame();
    scene.draw(frame, time, view(figure));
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
    if (ring && scene.progress) ring.style.strokeDashoffset = 1 - clamp(scene.progress(time));
    if (line) line.show(scene.timeline(time));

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
  let scrolled = true;

  // What a visitor starts goes on until its end, also in a paused figure.
  const wanted = ({ scene, time, drag }) => drag?.held || time < scene.until;
  const runs = (figure) => !figure.scene.still && (figure.playing || figure.pace.moving || wanted(figure));
  const turns = ({ turn, tilt, lean }) => lean.moving || [turn, tilt].some(({ value, speed, range }) => speed || value !== clamp(value, ...range));
  const moves = (figure) => figure.visible
    && (figure.stale || figure.drag || runs(figure) || turns(figure) || figure.scene.parts.some((part) => part.moving));

  // After the visitor lets go, the figure keeps turning for a moment, and a spring returns it to its limits.
  function swing(axis, seconds) {
    const limit = clamp(axis.value, ...axis.range);
    if (axis.value === limit) {
      axis.value += axis.speed * seconds;
      axis.speed *= Math.exp(-3 * seconds);
      if (Math.abs(axis.speed) < 0.004) axis.speed = 0;
      return;
    }
    const [gap, speed] = pull(14, 0.98, seconds)(axis.value - limit, axis.speed);
    const still = Math.abs(gap) < 0.001 && Math.abs(speed) < 0.01;
    Object.assign(axis, still ? { value: limit, speed: 0 } : { value: limit + gap, speed });
  }

  // The figures turn a little while they cross the screen.
  function followScroll(figure) {
    const { top, height } = figure.stage.getBoundingClientRect();
    const place = clamp((top + height / 2) / window.innerHeight - 0.5, -0.7, 0.7);
    figure.lean.goal[2] = reduced.matches ? 0 : 0.35 * figure.scene.turn * place;
    if (!figure.camera) figure.lean.now[2] = figure.lean.goal[2];
  }

  function hover(figure, handle) {
    const { scene, canvas } = figure;
    if (handle?.id === scene.hover?.id) return;
    scene.hover = handle;
    canvas.classList.toggle('press', handle?.only === 'press');
    figure.stale = true;
  }

  function tick(now) {
    request = 0;
    const interval = now - last;
    // Very fast screens skip every other frame, unless the visitor is using a figure.
    if (interval < 9 && !figures.some(({ drag, over }) => drag || over)) {
      schedule();
      return;
    }
    last = now;
    const seconds = steady ? Math.min(interval / 1000, 0.1) : 1 / 60;
    if (scrolled) figures.filter(({ visible }) => visible).forEach(followScroll);
    scrolled = false;

    const active = figures.filter(moves);
    for (const figure of active) {
      const { scene, drag, over, pace } = figure;
      figure.calm += seconds;
      scene.near = Boolean(drag || (over && figure.calm < 2));
      // The story waits while the pointer moves over something that the visitor can take.
      pace.goal = [Number(figure.playing && !(scene.near && scene.hover))];
      pace.step(seconds);
      figure.time += seconds * (wanted(figure) ? 1 : clamp(pace.now[0]));
      if (drag?.held) scene.move(new Pointer(figure, drag.at), figure.time);
      else if (over && !drag && figure.camera) hover(figure, scene.find(new Pointer(figure, over), figure.time));
      if (!drag) [figure.turn, figure.tilt].forEach((axis) => swing(axis, seconds));
      figure.lean.step(seconds);
    }
    for (const part of new Set(active.flatMap(({ scene }) => scene.parts))) part.step(seconds);
    const drawn = active.map(paint).some(Boolean);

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
    figure.stale = true;
    schedule();
  }

  function setPlaying(figure, value) {
    figure.playing = value;
    figure.button?.setAttribute('aria-pressed', String(!value));
    if (!value) {
      figure.scene.until = 0;
      if (detail < 1 && !figures.some((other) => other.visible && other.playing && !other.scene.still)) refine(1);
    }
    touch(figure);
  }

  // Each figure that moves by itself has a button in a corner. The ring around it shows how far the story has got.
  function addControl(figure) {
    const { stage, scene } = figure;
    const button = document.createElement('button');
    Object.assign(button, { type: 'button', className: 'play', title: 'Pause or play', innerHTML: CONTROL });
    button.setAttribute('aria-label', `Pause the ${scene.name}`);
    button.addEventListener('click', () => setPlaying(figure, !figure.playing));
    if (scene.timeline) addTimeline(figure, button);
    else stage.append(button);
    Object.assign(figure, { button, ring: button.querySelector('.progress') });
    setPlaying(figure, figure.playing);
  }

  // The main figure has a line with a stop for each step. The visitor can drag along it, or use the arrow keys.
  function addTimeline(figure, button) {
    const { stage, scene } = figure;
    const box = document.createElement('div');
    box.className = 'timeline';
    box.innerHTML = '<div><svg aria-hidden="true"></svg><input type="range" min="0" step="any" aria-label="Step of the reduction"></div>';
    box.prepend(button);
    stage.after(box);
    const [picture, input] = box.querySelector('div').children;
    let stops = 0;
    let held = false;
    const seek = (at) => {
      scene.seek(at, figure.time, held);
      touch(figure);
    };
    input.addEventListener('pointerdown', () => (held = true));
    input.addEventListener('input', () => seek(input.valueAsNumber));
    const release = () => {
      if (!held) return;
      held = false;
      seek(input.valueAsNumber);
    };
    for (const type of ['pointerup', 'pointercancel', 'change']) input.addEventListener(type, release);
    input.addEventListener('keydown', (event) => {
      const way = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[event.key];
      if (!way) return;
      event.preventDefault();
      scene.skip(way, figure.time);
      touch(figure);
    });
    figure.line = {
      show({ at, of }) {
        if (of !== stops) {
          stops = input.max = of;
          picture.innerHTML = `<line x2="100%"/><line class="progress"/>${
            Array.from({ length: of + 1 }, (_, i) => `<circle cx="${(100 * i) / of}%"/>`).join('')}`;
        }
        if (held) at = input.valueAsNumber;
        else input.value = at;
        const step = `Step ${Math.floor(at)} of ${of}`;
        if (input.getAttribute('aria-valuetext') !== step) input.setAttribute('aria-valuetext', step);
        picture.querySelector('.progress').setAttribute('x2', `${(100 * at) / of}%`);
        picture.querySelectorAll('circle').forEach((stop, i) => stop.classList.toggle('done', i <= at));
      },
    };
  }

  const watcher = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      const figure = figures.find(({ stage }) => stage === target);
      figure.visible = isIntersecting;
      figure.stale = true;
    }
    scrolled = true;
    schedule();
  }, { rootMargin: '80px' });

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
    const { canvas, stage, scene, turn, tilt, lean } = figure;
    if (!scene.still) addControl(figure);
    watcher.observe(stage);
    try {
      sizes.observe(canvas, { box: 'device-pixel-content-box' });
    } catch {
      sizes.observe(canvas);
    }
    canvas.classList.add('turns');

    const point = (event) => new Pointer(figure, event);
    canvas.addEventListener('pointerleave', () => {
      scene.leave();
      figure.over = undefined;
      hover(figure);
      lean.goal[0] = lean.goal[1] = 0;
      touch(figure);
    });
    canvas.addEventListener('pointerdown', (event) => {
      if (event.button || figure.drag || !figure.camera) return;
      const from = point(event);
      const { clientX: x, clientY: y, timeStamp: time, pointerId: id } = event;
      figure.drag = { id, from, at: event, start: [x, y], x, y, time, handle: scene.find(from, figure.time) };
      turn.speed = tilt.speed = 0;
      lean.goal = [lean.now[0], lean.now[1], lean.goal[2]];
      canvas.setPointerCapture(id);
      schedule();
    });
    canvas.addEventListener('pointermove', (event) => {
      if (!figure.camera) return;
      const { drag } = figure;
      const { clientX: x, clientY: y, timeStamp: time, pointerId, pointerType } = event;
      figure.calm = 0;
      if (!drag?.held && !reduced.matches) scene.brush(point(event), figure.time);
      if (!drag) {
        if (pointerType !== 'mouse') return;
        figure.over = event;
        if (!reduced.matches) {
          const { left, top, width, height } = canvas.getBoundingClientRect();
          lean.goal[0] = 0.22 * scene.turn * ((x - left) / width - 0.5);
          lean.goal[1] = 0.1 * scene.turn * (0.5 - (y - top) / height);
        }
        touch(figure);
        return;
      }
      if (drag.id !== pointerId) return;
      if (!drag.moved && Math.hypot(x - drag.start[0], y - drag.start[1]) < (pointerType === 'mouse' ? 3 : 8)) return;
      if (!drag.moved && drag.handle && drag.handle.only !== 'press') {
        scene.hold(point(event), drag.handle, figure.time, drag.from);
        drag.held = true;
      }
      drag.moved = true;
      if (!drag.held) {
        const grip = scene.grip / canvas.clientWidth;
        const seconds = Math.max(time - drag.time, 4) / 1000;
        for (const [axis, by] of [[turn, (drag.x - x) * grip], [tilt, (y - drag.y) * grip]]) {
          axis.value += by;
          axis.speed = reduced.matches ? 0 : mix(axis.speed, by / seconds, 0.4);
        }
      }
      Object.assign(drag, { x, y, time, at: event });
      touch(figure);
    });
    const release = (event) => {
      const { drag } = figure;
      if (drag?.id !== event.pointerId) return;
      figure.drag = undefined;
      if (drag.held) scene.drop(figure.time);
      else if (!drag.moved && event.type === 'pointerup') scene.press(point(event), drag.handle, figure.time);
      if (event.timeStamp - drag.time > 80) turn.speed = tilt.speed = 0;
      touch(figure);
    };
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(type, release);
    // A finger right on an object moves the object. Anywhere else it can scroll the page.
    canvas.addEventListener('touchstart', (event) => {
      if (!event.cancelable || !figure.camera) return;
      if (scene.find(new Pointer(figure, event.touches[0], 12), figure.time)?.lock) event.preventDefault();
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
  window.addEventListener('scroll', () => {
    scrolled = true;
    schedule();
  }, { passive: true });

  reduced.addEventListener('change', () => figures.forEach((figure) => setPlaying(figure, !reduced.matches)));

  const field = figures.find(({ stage }) => stage.dataset.scene === 'field');
  const again = document.querySelector('[data-again]');
  if (field && again) {
    again.hidden = false;
    again.addEventListener('click', () => {
      field.scene.deal(field.time);
      field.scene.until = field.scene.end + 1;
      touch(field);
    });
  }

  document.getElementById('decode')?.removeAttribute('hidden');
  document.getElementById('noise')?.addEventListener('input', () => figures.filter(({ scene }) => scene.shared).forEach(touch));
  document.addEventListener('themechange', () => figures.forEach(repaint));
  studio.restored = () => figures.forEach(repaint);
  document.addEventListener('visibilitychange', schedule);
})();
