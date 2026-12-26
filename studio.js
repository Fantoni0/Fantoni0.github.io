// Small WebGL2 renderer for grey scenes made of boxes, spheres and flat strokes, with soft shadows.
// All the figures share one context, which draws off screen and copies the result to each canvas.
(function () {
  'use strict';

  const SAMPLES = 3;
  const SHADOW_SIZE = 1024;
  const LIGHT = unit([-0.42, 0.8, 0.44]);

  const source = document.createElement('canvas');
  const gl = source.getContext('webgl2', { alpha: false, antialias: false, depth: false });
  if (!gl) return;

  // Tone 0 is close to the paper and tone 1 is the ink, in both themes.
  const COMMON = `#version 300 es
    precision highp float;
    precision highp sampler2DShadow;
    uniform mat4 view, projection, shadowMatrix;
    uniform vec3 light;
    uniform vec2 fog;
    uniform float dark, depthOnly, perspective, level;
    uniform sampler2DShadow shadowMap;`;

  const SHADE = `${COMMON}
    out vec4 color;
    float lit(vec3 position, vec3 normal) {
      vec4 p = shadowMatrix * vec4(position + normal * .05, 1.) * .5 + .5;
      float sum = 0.;
      for (int i = 0; i < 16; i++) {
        vec2 offset = vec2(i & 3, i >> 2) - 1.5;
        sum += texture(shadowMap, vec3(p.xy + offset * 2.2 / ${SHADOW_SIZE}., p.z - .0012));
      }
      return sum / 16.;
    }
    float shade(float tone, vec3 position, vec3 normal) {
      float direct = max(dot(normal, light), 0.);
      if (direct > 0.) direct *= lit(position, normal);
      float albedo = mix(mix(.97, .1, tone), mix(.36, 1., tone), dark);
      return albedo * (.42 + .08 * normal.y + .56 * direct);
    }
    void emit(float brightness, float distance) {
      float ink = mix(1. - brightness, brightness, dark);
      color = vec4(ink * (1. - smoothstep(fog.x, fog.y, distance)));
    }`;

  const SHADERS = {
    box: [`${COMMON}
      layout(location = 0) in vec3 corner;
      layout(location = 1) in vec3 normal;
      layout(location = 2) in vec4 center;
      layout(location = 3) in vec3 ax;
      layout(location = 4) in vec3 ay;
      layout(location = 5) in vec3 az;
      out vec3 vPosition, vNormal;
      out float vTone, vDistance;
      void main() {
        vPosition = center.xyz + mat3(ax, ay, az) * corner;
        vNormal = ax / dot(ax, ax) * normal.x + ay / dot(ay, ay) * normal.y + az / dot(az, az) * normal.z;
        vTone = center.w;
        vec4 p = view * vec4(vPosition, 1.);
        vDistance = -p.z;
        gl_Position = projection * p;
      }`, `${SHADE}
      in vec3 vPosition, vNormal;
      in float vTone, vDistance;
      void main() {
        if (depthOnly > .5) return;
        emit(shade(vTone, vPosition, normalize(vNormal)), vDistance);
      }`],

    // A sphere is a quad that faces the camera, and each fragment intersects its ray with the sphere.
    ball: [`${COMMON}
      layout(location = 0) in vec2 corner;
      layout(location = 2) in vec4 ball;
      layout(location = 3) in float tone;
      out vec3 vRay;
      flat out vec4 vBall;
      flat out float vTone;
      void main() {
        vBall = vec4((view * vec4(ball.xyz, 1.)).xyz, ball.w);
        vTone = tone;
        vec3 toward = perspective > .5 ? -normalize(vBall.xyz) : vec3(0., 0., 1.);
        vec3 across = normalize(cross(vec3(0., 1., 0.), toward));
        vRay = vBall.xyz + (across * corner.x + cross(toward, across) * corner.y) * ball.w * 1.08;
        gl_Position = projection * vec4(vRay, 1.);
      }`, `${SHADE}
      in vec3 vRay;
      flat in vec4 vBall;
      flat in float vTone;
      void main() {
        vec3 origin = perspective > .5 ? vec3(0.) : vec3(vRay.xy, 0.);
        vec3 ray = perspective > .5 ? normalize(vRay) : vec3(0., 0., -1.);
        vec3 offset = origin - vBall.xyz;
        float b = dot(offset, ray);
        float h = b * b - dot(offset, offset) + vBall.w * vBall.w;
        if (h < 0.) discard;
        vec3 hit = origin - ray * (b + sqrt(h));
        vec4 clip = projection * vec4(hit, 1.);
        gl_FragDepth = clip.z / clip.w * .5 + .5;
        if (depthOnly > .5) return;
        vec3 normal = (hit - vBall.xyz) / vBall.w;
        mat3 toWorld = transpose(mat3(view));
        float gloss = pow(max(dot(reflect(ray, normal), mat3(view) * light), 0.), 24.);
        float brightness = shade(vTone, toWorld * (hit - view[3].xyz), toWorld * normal);
        emit(brightness + gloss * .35 * vTone * (1. - dark), -hit.z);
      }`],

    flat: [`${COMMON}
      layout(location = 0) in vec4 vertex;
      out float vAlpha, vDistance;
      void main() {
        vec4 p = view * vec4(vertex.xyz, 1.);
        vAlpha = vertex.w;
        vDistance = -p.z;
        gl_Position = projection * p;
      }`, `${COMMON}
      in float vAlpha, vDistance;
      out vec4 color;
      void main() { color = vec4(vec3(1.), vAlpha * (1. - smoothstep(fog.x, fog.y, vDistance))); }`],

    ground: [`${COMMON}
      layout(location = 0) in vec2 corner;
      out vec3 vPosition;
      out vec2 vEdge;
      out float vDistance;
      void main() {
        vPosition = vec3(corner.x * 60., level, corner.y * 60.);
        vec4 p = view * vec4(vPosition, 1.);
        vDistance = -p.z;
        gl_Position = projection * p;
        vEdge = gl_Position.xy * (1. - perspective);
      }`, `${SHADE}
      in vec3 vPosition;
      in vec2 vEdge;
      in float vDistance;
      void main() {
        float shadow = 1. - lit(vPosition, vec3(0., 1., 0.));
        float inside = 1. - smoothstep(.6, 1., max(abs(vEdge.x), abs(vEdge.y)));
        color = vec4(shadow * .2 * (1. - dark) * inside * (1. - smoothstep(fog.x, fog.y, vDistance)));
      }`],

    // Averages the samples of each pixel and maps them from the paper to the ink.
    screen: [`#version 300 es
      layout(location = 0) in vec2 corner;
      void main() { gl_Position = vec4(corner, 0., 1.); }`, `#version 300 es
      precision highp float;
      uniform sampler2D image;
      uniform vec3 paper, ink;
      out vec4 color;
      void main() {
        float sum = 0.;
        for (int i = 0; i < ${SAMPLES * SAMPLES}; i++) {
          sum += texelFetch(image, ivec2(gl_FragCoord.xy) * ${SAMPLES} + ivec2(i % ${SAMPLES}, i / ${SAMPLES}), 0).r;
        }
        color = vec4(mix(paper, ink, sum / ${SAMPLES * SAMPLES}.), 1.);
      }`],
  };

  function dot(a, b) {
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  }

  function cross(a, b) {
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  }

  function unit(a) {
    const length = Math.sqrt(dot(a, a));
    return a.map((x) => x / length);
  }

  const multiply = (a, b) => Array.from({ length: 16 }, (_, i) =>
    [0, 1, 2, 3].reduce((sum, k) => sum + a[(i % 4) + k * 4] * b[i - (i % 4) + k], 0));

  // Right, up and backward directions of a camera, given the last one.
  function orient(backward) {
    const right = unit(cross([0, 1, 0], backward));
    return [right, cross(backward, right), backward];
  }
  const axes = ({ yaw, pitch }) =>
    orient([Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)]);

  // Matrices are stored by columns, as WebGL expects them.
  function look(target, [x, y, z], distance) {
    return [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0,
      -dot(x, target), -dot(y, target), -dot(z, target) - distance, 1];
  }

  const NEAR = 0.5;
  const FAR = 120;
  const CLEAR = [1e4, 2e4];
  const orthographic = (w, h, [ox, oy] = [0, 0]) =>
    [1 / w, 0, 0, 0, 0, 1 / h, 0, 0, 0, 0, -2 / (FAR - NEAR), 0, ox, oy, -(FAR + NEAR) / (FAR - NEAR), 1];
  const frustum = (w, h, [ox, oy] = [0, 0]) =>
    [1 / w, 0, 0, 0, 0, 1 / h, 0, 0, -ox, -oy, -(FAR + NEAR) / (FAR - NEAR), -1, 0, 0, (-2 * FAR * NEAR) / (FAR - NEAR), 0];

  class Frame {
    boxes = [];
    balls = [];
    flats = [];
    overlays = [];
    above = false;

    box(center, half, tone) {
      this.boxes.push(...center, tone, half[0], 0, 0, 0, half[1], 0, 0, 0, half[2]);
    }

    // Box with any orientation, given by its three half axes.
    slab(center, ax, ay, az, tone) {
      this.boxes.push(...center, tone, ...ax, ...ay, ...az);
    }

    rod(a, b, width, tone) {
      const along = b.map((x, i) => (x - a[i]) / 2);
      const u = unit(along);
      const v = unit(cross(u, Math.abs(u[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0])).map((x) => x * width);
      this.slab(a.map((x, i) => x + along[i]), along, v, cross(u, v), tone);
    }

    ball(center, radius, tone) {
      this.balls.push(...center, radius, tone);
    }

    // Flat shapes go under the solids, or over everything when `above` is set.
    fill(points, alpha) {
      const list = this.above ? this.overlays : this.flats;
      for (let i = 1; i + 1 < points.length; i++) {
        for (const p of [points[0], points[i], points[i + 1]]) list.push(...p, alpha);
      }
    }

    // Flat line of constant width that lies on the plane with the given normal.
    stroke(points, width, alpha, normal = [0, 1, 0]) {
      const sides = points.map((_, i) => {
        const [a, b] = [points[Math.max(i - 1, 0)], points[Math.min(i + 1, points.length - 1)]];
        return unit(cross(b.map((x, k) => x - a[k]), normal)).map((x) => (x * width) / 2);
      });
      const at = (i, side) => points[i].map((x, k) => x + side * sides[i][k]);
      for (let i = 0; i + 1 < points.length; i++) this.fill([at(i, -1), at(i + 1, -1), at(i + 1, 1), at(i, 1)], alpha);
    }

    // Arrow between two spheres of radius `gap`, turned towards the camera.
    arrow(from, to, width, camera, gap = 0.2) {
      const along = to.map((x, i) => x - from[i]);
      const length = Math.sqrt(dot(along, along));
      const u = unit(along);
      const side = unit(cross(u, axes(camera)[2]));
      const at = (s, w) => from.map((x, i) => x + u[i] * s + side[i] * w * width);
      const [tip, neck] = [length - gap, length - gap - width * 6];
      this.fill([at(gap, -0.5), at(neck, -0.5), at(neck, 0.5), at(gap, 0.5)], 1);
      this.fill([at(neck, -2), at(tip, 0), at(neck, 2)], 1);
    }
  }

  let programs, quad, meshes, shadow, image;

  function compile([vertex, fragment]) {
    const program = gl.createProgram();
    for (const [type, text] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, text);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    const uniforms = {};
    for (let i = 0; i < (gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) ?? 0); i++) {
      const { name } = gl.getActiveUniform(program, i);
      uniforms[name] = gl.getUniformLocation(program, name);
    }
    return { program, uniforms };
  }

  function buffer(data) {
    const b = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    if (data) gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
    return b;
  }

  // Interleaved attributes: each entry of the layout is [location, size].
  function attributes(layout, divisor) {
    const stride = layout.reduce((sum, [, size]) => sum + size, 0);
    let offset = 0;
    for (const [location, size] of layout) {
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, stride * 4, offset * 4);
      gl.vertexAttribDivisor(location, divisor);
      offset += size;
    }
    return stride;
  }

  function cube() {
    const vertices = [];
    for (let axis = 0; axis < 3; axis++) {
      for (const side of [-1, 1]) {
        for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) {
          const position = [];
          position[axis] = side;
          position[(axis + 1) % 3] = u;
          position[(axis + 2) % 3] = v;
          vertices.push(...position, ...[0, 1, 2].map((i) => (i === axis ? side : 0)));
        }
      }
    }
    return vertices;
  }

  function texture(format, width, height) {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texStorage2D(gl.TEXTURE_2D, 1, format, width, height);
    for (const wrap of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, wrap, gl.CLAMP_TO_EDGE);
    return t;
  }

  function setup() {
    programs = Object.fromEntries(Object.entries(SHADERS).map(([name, shaders]) => [name, compile(shaders)]));

    const mesh = (vertices, layout, instances) => {
      const array = gl.createVertexArray();
      gl.bindVertexArray(array);
      if (vertices) {
        gl.bindBuffer(gl.ARRAY_BUFFER, vertices.buffer);
        attributes(vertices.layout, 0);
      }
      const target = buffer();
      return { array, target, stride: attributes(layout, instances ? 1 : 0), instances };
    };
    quad = { buffer: buffer([-1, -1, 1, -1, -1, 1, 1, 1]), layout: [[0, 2]] };
    quad.array = mesh(quad, [], 0).array;
    meshes = {
      box: mesh({ buffer: buffer(cube()), layout: [[0, 3], [1, 3]] }, [[2, 4], [3, 3], [4, 3], [5, 3]], [gl.TRIANGLES, 36]),
      ball: mesh(quad, [[2, 4], [3, 1]], [gl.TRIANGLE_STRIP, 4]),
      flat: mesh(null, [[0, 4]]),
    };

    shadow = { texture: texture(gl.DEPTH_COMPONENT24, SHADOW_SIZE, SHADOW_SIZE), target: gl.createFramebuffer() };
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, shadow.target);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shadow.texture, 0);
    gl.drawBuffers([gl.NONE]);
    image = { target: gl.createFramebuffer(), width: 0, height: 0 };
  }

  // The off-screen image only grows, so that figures of different sizes can share it.
  function reserve(width, height) {
    if (width <= image.width && height <= image.height) return;
    image.width = source.width = Math.max(width, image.width);
    image.height = source.height = Math.max(height, image.height);
    gl.deleteTexture(image.texture);
    gl.deleteRenderbuffer(image.depth);
    image.texture = texture(gl.RGBA8, image.width * SAMPLES, image.height * SAMPLES);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    image.depth = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, image.depth);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, image.width * SAMPLES, image.height * SAMPLES);
    gl.bindFramebuffer(gl.FRAMEBUFFER, image.target);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, image.texture, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, image.depth);
  }

  function use(name, values) {
    const { program, uniforms } = programs[name];
    gl.useProgram(program);
    for (const [key, value] of Object.entries(values)) {
      const at = uniforms[key];
      if (!at) continue;
      if (value.length === 16) gl.uniformMatrix4fv(at, false, value);
      else if (value.length === 3) gl.uniform3fv(at, value);
      else if (value.length === 2) gl.uniform2fv(at, value);
      else gl.uniform1f(at, Number(value));
    }
  }

  function draw(name, data, values) {
    if (!data.length) return;
    const { array, target, stride, instances } = meshes[name];
    use(name, values);
    gl.bindVertexArray(array);
    gl.bindBuffer(gl.ARRAY_BUFFER, target);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.DYNAMIC_DRAW);
    if (instances) gl.drawArraysInstanced(instances[0], 0, instances[1], data.length / stride);
    else gl.drawArrays(gl.TRIANGLES, 0, data.length / stride);
  }

  function drawQuad(name, values) {
    use(name, values);
    gl.bindVertexArray(quad.array);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  // `unit` is the size of a pixel in the scene, measured at the target of the camera.
  function render(context, frame, camera, { paper, ink, dark }) {
    if (gl.isContextLost()) return;
    const { width, height } = context.canvas;
    const { target, distance = 40, reach, fog = CLEAR, ground, offset } = camera;
    reserve(width, height);

    const half = [width, height].map((size) => (size / 2) * camera.unit);
    const view = look(target, axes(camera), distance);
    const projection = camera.perspective
      ? frustum(half[0] / distance, half[1] / distance, offset)
      : orthographic(half[0], half[1], offset);
    const shadowView = look(target, orient(LIGHT), 60);
    const shadowProjection = orthographic(reach, reach);
    const values = { light: LIGHT, fog, dark, perspective: Boolean(camera.perspective), depthOnly: false, level: ground ?? 0 };

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.enable(gl.DEPTH_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, shadow.target);
    gl.viewport(0, 0, SHADOW_SIZE, SHADOW_SIZE);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    const caster = { ...values, view: shadowView, projection: shadowProjection, depthOnly: true, perspective: false };
    draw('box', frame.boxes, caster);
    draw('ball', frame.balls, caster);

    Object.assign(values, { view, projection, shadowMatrix: multiply(shadowProjection, shadowView) });
    gl.bindTexture(gl.TEXTURE_2D, shadow.texture);
    gl.bindFramebuffer(gl.FRAMEBUFFER, image.target);
    gl.viewport(0, 0, width * SAMPLES, height * SAMPLES);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    const blend = (list, haze) => {
      gl.enable(gl.BLEND);
      gl.disable(gl.DEPTH_TEST);
      draw('flat', list, { ...values, fog: haze });
      gl.enable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
    };
    if (ground !== undefined) {
      gl.disable(gl.DEPTH_TEST);
      drawQuad('ground', values);
    }
    blend(frame.flats, fog);
    draw('box', frame.boxes, values);
    draw('ball', frame.balls, values);
    blend(frame.overlays, CLEAR);

    gl.disable(gl.DEPTH_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);
    gl.bindTexture(gl.TEXTURE_2D, image.texture);
    drawQuad('screen', { paper, ink });
    context.drawImage(source, 0, source.height - height, width, height, 0, 0, width, height);
  }

  // Position on the canvas, in pixels, of a point of the scene.
  function project([x, y, z], camera, width, height) {
    const { target, distance = 40, offset = [0, 0] } = camera;
    const m = look(target, axes(camera), distance);
    const [px, py, pz] = [0, 1, 2].map((i) => m[i] * x + m[i + 4] * y + m[i + 8] * z + m[i + 12]);
    const zoom = (camera.perspective ? distance / -pz : 1) / camera.unit;
    return [width / 2 + px * zoom + (offset[0] * width) / 2, height / 2 - py * zoom - (offset[1] * height) / 2];
  }

  setup();
  source.addEventListener('webglcontextlost', (event) => event.preventDefault());
  source.addEventListener('webglcontextrestored', () => {
    setup();
    window.studio.restored?.();
  });

  window.studio = { Frame, render, project, axes };
})();
