// Decodes one noisy lattice point by rounding with a short and with a long basis.
(function () {
  'use strict';

  const figure = document.getElementById('decode');
  if (!figure) return;

  const SHORT = [[1, 0.16], [-0.28, 1.02]];
  const LONG = [[2, 1], [1, 1]].map(([m, n]) => [0, 1].map((i) => m * SHORT[0][i] + n * SHORT[1][i]));
  const NOISE = 0.42;
  const UNITS = 6.2;
  const SPAN = 12;
  const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

  const toPlane = ([a, b], [u, v]) => [u * a[0] + v * b[0], u * a[1] + v * b[1]];
  const toBasis = ([a, b], [x, y]) => {
    const det = a[0] * b[1] - a[1] * b[0];
    return [(x * b[1] - y * b[0]) / det, (y * a[0] - x * a[1]) / det];
  };

  const slider = figure.querySelector('input');
  const panels = [...figure.querySelectorAll('canvas')].map((canvas, i) => ({
    canvas,
    basis: [SHORT, LONG][i],
    frame: canvas.parentElement,
    result: canvas.parentElement.parentElement.querySelector('[data-result]'),
  }));

  function draw({ canvas, basis, frame, result }) {
    const ratio = window.devicePixelRatio || 1;
    const cell = Math.max(1, Math.round((frame.clientWidth < 240 ? 1 : 2) * ratio)) / ratio;
    const size = Math.ceil(frame.clientWidth / cell);
    if (!size) return;
    const scale = size / UNITS;
    const pixels = new Uint8Array(size * size);

    const plot = (x, y, ink = 1) => {
      if (x >= 0 && y >= 0 && x < size && y < size) pixels[y * size + x] = ink;
    };
    const at = ([x, y]) => [Math.round(size / 2 + x * scale), Math.round(size / 2 - y * scale)];
    const line = ([x0, y0], [x1, y1], gap = 1, width = 1) => {
      const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
      const steep = Math.abs(y1 - y0) > Math.abs(x1 - x0);
      for (let i = 0; i <= n; i += gap) {
        const x = Math.round(x0 + ((x1 - x0) * i) / n);
        const y = Math.round(y0 + ((y1 - y0) * i) / n);
        for (let k = 0; k < width; k++) plot(x + (steep ? k : 0), y + (steep ? 0 : k));
      }
    };
    const disc = ([cx, cy], radius, ink = 1) => {
      for (let y = -radius; y <= radius; y++) {
        for (let x = -radius; x <= radius; x++) {
          if (x * x + y * y <= radius * radius + 1) plot(cx + x, cy + y, ink);
        }
      }
    };

    const angle = (slider.valueAsNumber * Math.PI) / 180;
    const received = [NOISE * Math.cos(angle), NOISE * Math.sin(angle)];
    const tile = toBasis(basis, received).map(Math.round);
    const decoded = toPlane(basis, tile);
    const corner = (u, v) => at(toPlane(basis, [u, v]));

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const point = [(x - size / 2) / scale, (size / 2 - y) / scale];
        const inside = toBasis(basis, point).every((c, i) => Math.abs(c - tile[i]) < 0.5);
        if (inside && BAYER[(y % 4) * 4 + (x % 4)] < 5) plot(x, y);
      }
    }
    for (let i = -SPAN; i <= SPAN; i++) {
      line(corner(i - 0.5, -SPAN), corner(i - 0.5, SPAN), 3);
      line(corner(-SPAN, i - 0.5), corner(SPAN, i - 0.5), 3);
    }
    const [u, v] = tile;
    const corners = [corner(u - 0.5, v - 0.5), corner(u + 0.5, v - 0.5), corner(u + 0.5, v + 0.5), corner(u - 0.5, v + 0.5)];
    corners.forEach((c, i) => line(c, corners[(i + 1) % 4], 1, 2));

    for (let m = -SPAN; m <= SPAN; m++) {
      for (let n = -SPAN; n <= SPAN; n++) disc(at(toPlane(SHORT, [m, n])), 2);
    }
    const message = at([0, 0]);
    disc(message, 7, 0);
    disc(message, 6);
    disc(message, 4, 0);
    disc(message, 2);

    if (tile.some(Boolean)) disc(at(decoded), 5);
    const [x, y] = at(received);
    for (const [ink, reach] of [[0, 2], [1, 1]]) {
      for (let i = -4; i <= 4; i++) {
        for (let k = 1 - reach; k <= reach; k++) {
          for (let l = 1 - reach; l < reach; l++) {
            plot(x + i + k, y + i + l, ink);
            plot(x + i + k, y - i + l, ink);
          }
        }
      }
    }

    canvas.width = size;
    canvas.height = size;
    canvas.style.width = `${size * cell}px`;
    const context = canvas.getContext('2d');
    const image = context.createImageData(size, size);
    const dark = window.theme.dark;
    new Uint32Array(image.data.buffer).set(Array.from(pixels, (ink) => (Boolean(ink) === dark ? 0xffffffff : 0xff000000)));
    context.putImageData(image, 0, 0);

    result.textContent = tile.some(Boolean) ? 'wrong point' : 'right point';
  }

  const drawAll = () => panels.forEach(draw);
  figure.hidden = false;
  slider.addEventListener('input', drawAll);
  document.addEventListener('themechange', drawAll);
  new ResizeObserver(drawAll).observe(figure);
})();
