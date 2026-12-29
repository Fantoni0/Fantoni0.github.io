// Small WebGL2 renderer for grey scenes made of boxes, discs, spheres, bars, arrows and flat strokes, with soft shadows.
// All the figures share one context, which draws off screen at full resolution and copies the result to each canvas.
(function () {
  'use strict';

  const SHADOW_SIZE = 2048;
  const LIGHT = unit([-0.42, 0.8, 0.44]);
  // Radius of the shaft of an arrow, and radius and length of its head.
  const [SHAFT, HEAD, POINT] = [0.03, 0.095, 0.32];
  // Radius of the curve where a bar meets something.
  const FLARE = 0.12;
  // How many discs and spheres can cast a shadow without a shadow map.
  const CASTERS = 64;
  // Side of the squares of the ground that take those shadows.
  const SQUARE = 1.5;

  const source = document.createElement('canvas');
  const gl = source.getContext('webgl2', { antialias: false, depth: false });
  if (!gl) return;

  // Tone 0 is close to the page and tone 1 is the ink, in both themes. `page` is the brightness of the page.
  // `pixel` holds the size of a pixel in the scene: a constant part, and a part that grows with the depth.
  const COMMON = `#version 300 es
    precision highp float;
    precision highp sampler2D;
    precision highp sampler2DShadow;
    uniform mat4 view, projection, shadowMatrix;
    uniform vec3 light;
    uniform vec2 pixel;
    uniform vec4 fog;
    uniform float dark, page, depthOnly, perspective, level, seam, texel;
    uniform sampler2DShadow shadowMap;
    float footprint(float depth) { return pixel.x + pixel.y * depth; }
    float visible(float depth) { return smoothstep(fog.x, fog.y, depth) * (1. - smoothstep(fog.z, fog.w, depth)); }`;

  // Shadow of two arrows, without a shadow map. The columns of the matrix hold the start, the scale and the end of each one.
  const ARROWS = `
    uniform mat4 arrows;
    float covered(vec3 position) {
      float most = 0.;
      for (int i = 0; i < 4; i += 2) {
        float scale = arrows[i].w;
        if (scale == 0.) continue;
        vec3 along = arrows[i + 1].xyz - arrows[i].xyz, from = position - arrows[i].xyz;
        float size = length(along);
        vec3 axis = along / size;
        // Closest points of the axis and of the ray that goes to the light.
        float b = dot(axis, light);
        float s = clamp((dot(axis, from) - dot(light, from) * b) / (1. - b * b), 0., size);
        float t = max(s * b - dot(light, from), 0.);
        float left = (size - s) / (${POINT} * scale), blur = .22 * t + .01;
        float radius = scale * mix(${HEAD} * left, ${SHAFT}, smoothstep(1. - blur, 1. + 4. * blur, left));
        float gap = length(from + light * t - axis * s);
        most = max(most, clamp((min(gap + radius, blur) - max(gap - radius, -blur)) / (2. * blur), 0., 1.));
      }
      return most;
    }`;

  // Shadows of discs and spheres, without a shadow map. The light is a wide lamp, so they blur and fade out with the distance.
  // Each caster holds its center and its radius. Those that are discs also have a height, which counts from the center.
  const LAMP = `
    uniform vec4 casters[${CASTERS}], heights[${CASTERS / 4}];
    float hidden(vec3 position, vec4 caster, float height) {
      vec3 to = caster.xyz - position;
      float t = dot(to, light);
      if (height > 0.) {
        // The ray to the light comes closest to the axis of a disc somewhere between its two faces.
        float top = (to.y + height) / light.y;
        if (top < .001) return 0.;
        t = clamp(dot(to.xz, light.xz) / dot(light.xz, light.xz), max((to.y - height) / light.y, 0.), top);
        to.y = t * light.y;
      } else if (t <= 0.) return 0.;
      float gap = length(to - t * light), blur = .2 * t + pixel.x;
      if (gap > caster.w + blur) return 0.;
      return min(caster.w * caster.w / (blur * blur), 1.) * (1. - smoothstep(abs(caster.w - blur), caster.w + blur, gap));
    }
    // Each shape brings the list of the casters whose shadow can reach it. The first caster is number one, and the list ends in zeros.
    float open(vec3 position, mat4 near) {
      float left = 1.;
      for (int k = 0; k < 16; k++) {
        int i = int(near[k / 4][k % 4]) - 1;
        if (i < 0) break;
        left *= 1. - hidden(position, casters[i], heights[i / 4][i % 4]);
      }
      return left;
    }`;

  const SHADE = `${COMMON}${ARROWS}${LAMP}
    out vec4 color;

    // Tent filter over 7x7 texels of the shadow map, where each read compares 2x2 of them.
    float lit(vec3 position, vec3 normal) {
      vec3 p = (shadowMatrix * vec4(position + normal * texel * 4.5, 1.)).xyz * .5 + .5;
      vec2 at = floor(p.xy * ${SHADOW_SIZE}. + .5);
      vec2 f = p.xy * ${SHADOW_SIZE}. + .5 - at;
      vec4 wx = vec4(6., 28., 17., 1.) + vec4(-5., -11., 11., 5.) * f.x;
      vec4 wy = vec4(6., 28., 17., 1.) + vec4(-5., -11., 11., 5.) * f.y;
      vec4 x = (vec4(5., 16., 5., 0.) + vec4(-4., -4., 7., 1.) * f.x) / wx + vec4(-3.5, -1.5, .5, 2.5);
      vec4 y = (vec4(5., 16., 5., 0.) + vec4(-4., -4., 7., 1.) * f.y) / wy + vec4(-3.5, -1.5, .5, 2.5);
      float sum = 0.;
      for (int i = 0; i < 4; i++) {
        for (int j = 0; j < 4; j++) {
          sum += wx[i] * wy[j] * texture(shadowMap, vec3((at + vec2(x[i], y[j])) / ${SHADOW_SIZE}., p.z - 5e-5));
        }
      }
      return sum / 2704.;
    }

    // Light on a surface that fades out gradually around the edge of the lit side.
    float soft(vec3 normal) {
      float facing = dot(normal, light);
      return .5 * (facing + sqrt(facing * facing + .03));
    }

    float direct(vec3 position, vec3 normal) {
      if (texel == 0.) return soft(normal) * (1. - covered(position));
      float facing = dot(normal, light);
      return facing > 0. ? facing * lit(position, normal) : 0.;
    }

    float shade(float tone, vec3 normal, float amount) {
      float albedo = mix(mix(1.05, .11, tone), mix(.5, 1.08, tone), dark);
      return albedo * (.42 + .08 * normal.y + .56 * amount);
    }

    // Reflection of the light on a surface seen from a direction.
    float gloss(vec3 normal, vec3 toward) {
      return pow(max(dot(reflect(-toward, normal), light), 0.), 24.);
    }

    // The first channel is an amount of ink and the second one of its opposite, white or black. The page shows through the rest.
    void emit(float brightness, float strength, float coverage) {
      float gap = brightness - page;
      vec2 amount = vec2(-gap / page, gap / (1. - page));
      color = vec4(clamp(mix(amount, amount.yx, dark), 0., 1.) * strength, 0., coverage);
    }`;

  const GROUND = `${COMMON}
    layout(location = 0) in vec2 corner;
    out vec3 vPosition;
    out vec2 vEdge;
    out float vDepth;
    void main() {
      vPosition = vec3(corner.x * 60., level, corner.y * 60.);
      vec4 p = view * vec4(vPosition, 1.);
      vDepth = -p.z;
      gl_Position = projection * p;
      vEdge = gl_Position.xy * (1. - perspective);
    }`;

  const SHADERS = {
    box: [`${COMMON}
      layout(location = 0) in vec3 corner;
      layout(location = 1) in vec3 normal;
      layout(location = 2) in vec4 center;
      layout(location = 3) in vec3 ax;
      layout(location = 4) in vec3 ay;
      layout(location = 5) in vec3 az;
      out vec3 vPosition, vNormal, vLocal;
      out float vDepth;
      flat out vec3 vExtent, vFacing;
      flat out float vTone;
      void main() {
        vPosition = center.xyz + mat3(ax, ay, az) * corner;
        vNormal = ax / dot(ax, ax) * normal.x + ay / dot(ay, ay) * normal.y + az / dot(az, az) * normal.z;
        vExtent = vec3(length(ax), length(ay), length(az));
        vLocal = corner * vExtent;
        vFacing = abs(normal);
        vTone = center.w;
        vec4 p = view * vec4(vPosition, 1.);
        vDepth = -p.z;
        gl_Position = projection * p;
      }`, `${SHADE}
      in vec3 vPosition, vNormal, vLocal;
      in float vDepth;
      flat in vec3 vExtent, vFacing;
      flat in float vTone;
      void main() {
        if (depthOnly > .5) return;
        // Share of the pixel under the seams, the thin lines between columns that touch each other.
        vec3 dx = dFdx(vLocal), dy = dFdy(vLocal);
        vec3 w = sqrt(dx * dx + dy * dy) + 1e-6;
        vec3 gap = vExtent - abs(vLocal);
        vec3 line = max(min(vec3(seam), gap + .5 * w) - max(vec3(-seam), gap - .5 * w), 0.) / w * (1. - vFacing);
        vec3 normal = normalize(vNormal);
        float brightness = shade(vTone, normal, direct(vPosition, normal));
        brightness *= (.97 + .03 * vLocal.y / vExtent.y) * (1. - .3 * max(line.x, max(line.y, line.z)));
        emit(brightness, visible(vDepth), 1.);
      }`],

    // A sphere is a disc parallel to the screen, so that perspective never stretches it, with the normals of a sphere.
    ball: [`${COMMON}
      layout(location = 0) in vec2 corner;
      layout(location = 2) in vec4 ball;
      layout(location = 3) in float tone;
      out vec2 vDisc;
      flat out vec4 vBall;
      flat out float vTone;
      void main() {
        vBall = vec4((view * vec4(ball.xyz, 1.)).xyz, ball.w);
        vTone = tone;
        vDisc = corner * (ball.w + footprint(-vBall.z));
        gl_Position = projection * vec4(vBall.xyz + vec3(vDisc, 0.), 1.);
      }`, `${SHADE}
      in vec2 vDisc;
      flat in vec4 vBall;
      flat in float vTone;
      void main() {
        float gap = length(vDisc);
        float coverage = depthOnly > .5 ? step(gap, vBall.w) : clamp((vBall.w - gap) / footprint(-vBall.z) + .5, 0., 1.);
        if (coverage == 0.) discard;
        vec3 toward = perspective > .5 ? -normalize(vBall.xyz) : vec3(0., 0., 1.);
        vec3 across = normalize(cross(vec3(0., 1., 0.), toward));
        vec3 local = vec3(vDisc / max(gap, vBall.w), 0.);
        local.z = sqrt(max(1. - dot(local, local), 0.));
        vec3 normal = mat3(across, cross(toward, across), toward) * local;
        vec3 hit = vBall.xyz + normal * vBall.w;
        vec4 clip = projection * vec4(hit, 1.);
        gl_FragDepth = clip.z / clip.w * .5 + .5;
        if (depthOnly > .5) return;
        mat3 toWorld = transpose(mat3(view));
        normal = toWorld * normal;
        float brightness = shade(vTone, normal, direct(toWorld * (hit - view[3].xyz), normal));
        // The marked spheres stand out also where the others fade away.
        float strength = max(visible(-hit.z), smoothstep(.6, 1., vTone));
        emit(brightness + gloss(normal, toWorld * toward) * .35 * vTone * (1. - dark), strength, coverage);
      }`],

    // An upright disc with a round edge. Each vertex holds the cosine and the sine of its angle around the axis, its face, its
    // distance to the axis, zero or one, and the cosine and the sine of the angle of its normal.
    disc: [`${COMMON}
      layout(location = 0) in vec4 turn;
      layout(location = 1) in vec2 rise;
      layout(location = 2) in vec4 center;
      layout(location = 3) in vec4 axis;
      layout(location = 4) in vec2 look;
      layout(location = 6) in mat4 near;
      out vec3 vPosition, vNormal;
      out float vDepth;
      flat out float vTone;
      flat out mat4 vNear;
      void main() {
        vec3 right = normalize(cross(axis.xyz, vec3(0., 0., 1.)));
        vec3 side = right * turn.x + cross(right, axis.xyz) * turn.y;
        float edge = look.x;
        vNormal = axis.xyz * rise.y + side * rise.x;
        vPosition = center.xyz + axis.xyz * turn.z * (axis.w - edge) + side * turn.w * (center.w - edge) + vNormal * edge;
        vTone = look.y;
        vNear = near;
        vec4 p = view * vec4(vPosition, 1.);
        vDepth = -p.z;
        gl_Position = projection * p;
      }`, `${SHADE}
      in vec3 vPosition, vNormal;
      in float vDepth;
      flat in float vTone;
      flat in mat4 vNear;
      void main() {
        vec3 normal = normalize(vNormal);
        float brightness = shade(vTone, normal, soft(normal) * open(vPosition, vNear));
        emit(brightness + gloss(normal, transpose(mat3(view))[2]) * .35 * vTone * (1. - dark), visible(vDepth), 1.);
      }`],

    // A bar between two spheres. It flares out along an arc that touches the bar and the sphere, so that they look like one piece.
    // An end without a radius stands on a plane, given by its slopes, and flares out as much as it touches it. Each vertex holds the
    // cosine and the sine of its angle around the axis, its end of the bar and its place on the arc.
    link: [`${COMMON}
      layout(location = 0) in vec4 turn;
      layout(location = 2) in vec4 start;
      layout(location = 3) in vec4 end;
      layout(location = 4) in vec4 look;
      layout(location = 5) in vec3 foot;
      layout(location = 6) in mat4 near;
      out vec3 vPosition, vNormal;
      out vec2 vAway;
      out float vDepth, vArc;
      flat out float vTouch;
      flat out vec4 vLook;
      flat out mat4 vNear;
      void main() {
        vec3 along = end.xyz - start.xyz;
        float size = length(along);
        vec3 axis = along / size;
        vec3 right = normalize(cross(axis, abs(axis.y) > .9 ? vec3(1., 0., 0.) : vec3(0., 1., 0.)));
        vec3 side = right * turn.x + cross(right, axis) * turn.y;
        vec4 from = turn.z < 0. ? start : end;
        vec3 way = turn.z < 0. ? axis : -axis;
        bool stands = from.w == 0.;
        vec3 plane = normalize(vec3(foot.x, 1., foot.y));
        // A bar that runs almost along the plane would have a very long foot.
        float slope = dot(axis, plane);
        slope = (slope < 0. ? -1. : 1.) * max(abs(slope), .35);
        float flare = min(${FLARE}, max(size - start.w - end.w, 0.) / 2.);
        if (stands) flare = foot.z * min(flare, max(.36 * abs(slope) - look.w, 0.));
        float across = look.w + flare, reach = from.w + flare;
        float away = stands ? flare : sqrt(max(reach * reach - across * across, 0.));
        float angle = turn.w * (stands ? ${Math.PI / 2} : asin(min(away / reach, 1.)));
        vec2 arc = vec2(sin(angle), cos(angle));
        vec2 place = vec2(away, across) - flare * arc;
        vNormal = (stands ? plane * sign(slope) : way) * arc.x + side * arc.y;
        // The section of the bar by the plane.
        if (stands) {
          side -= way * dot(side, plane) / slope;
          way /= abs(slope);
        }
        vPosition = from.xyz + way * place.x + side * place.y;
        vec3 gone = vPosition - start.xyz;
        float far = start.w == 0. ? dot(gone, plane) / slope : dot(gone, axis);
        vAway = vec2(far - start.w, size - far - end.w);
        vArc = turn.w;
        vTouch = foot.z;
        vLook = look;
        vNear = near;
        vec4 p = view * vec4(vPosition, 1.);
        vDepth = -p.z;
        gl_Position = projection * p;
      }`, `${SHADE}
      in vec3 vPosition, vNormal;
      in vec2 vAway;
      in float vDepth, vArc;
      flat in float vTouch;
      flat in vec4 vLook;
      flat in mat4 vNear;
      void main() {
        // Next to its ends the bar looks like what it touches, so that no line shows between them.
        vec2 run = vec2(vTouch, 1.) * exp(-6. * max(vAway, 0.));
        float tone = mix(mix(vLook.z, vLook.x, run.x), vLook.y, run.y);
        vec3 normal = normalize(vNormal);
        float amount = texel > 0. ? direct(vPosition, normal) : soft(normal) * mix(1., open(vPosition, vNear), run.x);
        float shine = gloss(normal, transpose(mat3(view))[2]) * pow(vArc, 8.);
        emit(shade(tone, normal, amount) + shine * .35 * tone * (1. - dark), visible(vDepth), 1.);
      }`],

    // Each vertex of an arrow has a place on its outline, which turns around the axis.
    arrow: [`${COMMON}
      layout(location = 0) in vec4 turn;
      layout(location = 1) in vec3 outline;
      layout(location = 2) in vec4 start;
      layout(location = 3) in vec4 end;
      out vec3 vNormal, vToward;
      flat out vec3 vAxis;
      flat out float vTone;
      void main() {
        vec3 axis = normalize(end.xyz - start.xyz);
        vec3 right = normalize(cross(axis, abs(axis.y) > .9 ? vec3(1., 0., 0.) : vec3(0., 1., 0.)));
        vec3 side = right * turn.x + cross(axis, right) * turn.y;
        vNormal = axis * turn.z + side * turn.w;
        vec3 position = mix(start.xyz, end.xyz, outline.y) + (axis * outline.z + side * outline.x) * start.w;
        vec4 p = view * vec4(position, 1.);
        vToward = -p.xyz * mat3(view);
        vAxis = axis;
        vTone = end.w;
        gl_Position = projection * p;
      }`, `${SHADE}
      in vec3 vNormal, vToward;
      flat in vec3 vAxis;
      flat in float vTone;
      void main() {
        vec3 normal = normalize(vNormal);
        // The reflection is a line along the whole arrow, like that of a long lamp.
        vec3 middle = normalize(vToward) + light;
        float gloss = pow(max(dot(normal, normalize(middle - vAxis * dot(middle, vAxis))), 0.), 40.);
        emit(shade(vTone, normal, soft(normal)) + gloss * .3 * vTone * (1. - dark), 1., 1.);
      }`],

    // Each piece of a band joins two consecutive points of the buffer.
    // It is some pixels wider than it looks, and the coverage of each pixel gives it a smooth edge.
    flat: [`${COMMON}
      layout(location = 0) in vec2 corner;
      layout(location = 1) in vec4 start;
      layout(location = 2) in vec4 startSide;
      layout(location = 3) in vec4 end;
      layout(location = 4) in vec4 endSide;
      out float vDepth, vAcross, vHalf;
      flat out float vAlpha;
      void main() {
        vec4 point = corner.x < 0. ? start : end;
        vec4 side = corner.x < 0. ? startSide : endSide;
        vAlpha = start.w;
        vHalf = side.w;
        vAcross = corner.y * (vHalf + 3. * footprint(-(view * vec4(point.xyz, 1.)).z));
        vec4 p = view * vec4(point.xyz + side.xyz * vAcross, 1.);
        vDepth = -p.z;
        gl_Position = vAlpha == 0. ? vec4(2., 2., 2., 1.) : projection * p;
      }`, `${COMMON}
      in float vDepth, vAcross, vHalf;
      flat in float vAlpha;
      out vec4 color;
      void main() {
        float w = length(vec2(dFdx(vAcross), dFdy(vAcross)));
        float coverage = max(min(vHalf, vAcross + .5 * w) - max(-vHalf, vAcross - .5 * w), 0.) / w;
        color = vec4(1., 0., 0., vAlpha * coverage * visible(vDepth));
      }`],

    ground: [GROUND, `${SHADE}
      in vec3 vPosition;
      in vec2 vEdge;
      in float vDepth;
      void main() {
        float shadow = 1. - lit(vPosition, vec3(0., 1., 0.));
        float inside = 1. - smoothstep(.6, 1., max(abs(vEdge.x), abs(vEdge.y)));
        color = vec4(1. - dark, dark, 0., shadow * mix(.2, .4, dark) * inside * visible(vDepth));
      }`],

    // Shadows of discs and spheres on a square of the ground, without a shadow map.
    square: [`${COMMON}
      layout(location = 0) in vec2 corner;
      layout(location = 2) in vec2 place;
      layout(location = 6) in mat4 near;
      out vec3 vPosition;
      out vec2 vEdge;
      out float vDepth;
      flat out mat4 vNear;
      void main() {
        vec2 at = (place + corner * .5 + .5) * ${SQUARE.toFixed(1)};
        vPosition = vec3(at.x, level, at.y);
        vNear = near;
        vec4 p = view * vec4(vPosition, 1.);
        vDepth = -p.z;
        gl_Position = projection * p;
        vEdge = gl_Position.xy * (1. - perspective);
      }`, `${COMMON}${LAMP}
      in vec3 vPosition;
      in vec2 vEdge;
      in float vDepth;
      flat in mat4 vNear;
      out vec4 color;
      void main() {
        float inside = 1. - smoothstep(.6, 1., max(abs(vEdge.x), abs(vEdge.y)));
        color = vec4(1. - dark, dark, 0., (1. - open(vPosition, vNear)) * mix(.2, .4, dark) * inside * visible(vDepth));
      }`],

    // Shadows of a lattice of spheres on the ground, without a shadow map. They get softer with the distance.
    // A texture holds how much each sphere is lifted.
    floor: [GROUND, `${COMMON}${ARROWS}
      uniform vec2 cellA, cellB;
      uniform vec4 loose;
      uniform float radius, count;
      uniform sampler2D lifts;
      in vec3 vPosition;
      in float vDepth;
      out vec4 color;
      float hidden(vec3 center, float r) {
        vec3 to = center - vPosition;
        float along = max(dot(to, light), .001);
        float gap = length(to - along * light);
        return 1. - smoothstep(r - .35 * along, r + .35 * along, gap);
      }
      void main() {
        mat2 cell = mat2(cellA, cellB);
        vec2 corner = floor(inverse(cell) * (vPosition.xz + light.xz / light.y * (radius + .1)));
        float shadow = max(covered(vPosition), loose.w > 0. ? hidden(loose.xyz, loose.w) : 0.);
        for (int i = 0; i < 4; i++) {
          vec2 point = corner + vec2(i & 1, i >> 1);
          vec2 at = cell * point;
          float lift = texelFetch(lifts, ivec2(clamp(point + (count - 1.) * .5, 0., count - 1.)), 0).r;
          shadow = max(shadow, hidden(vec3(at.x, radius + max(lift, 0.), at.y), radius));
        }
        color = vec4(1. - dark, dark, 0., shadow * mix(.22, .4, dark) * visible(vDepth));
      }`],

    // Turns the amounts into opacity.
    screen: [`#version 300 es
      layout(location = 0) in vec2 corner;
      void main() { gl_Position = vec4(corner, 0., 1.); }`, `#version 300 es
      precision highp float;
      uniform sampler2D image;
      uniform vec3 ink, opposite;
      out vec4 color;
      void main() {
        vec2 amount = texelFetch(image, ivec2(gl_FragCoord.xy), 0).rg;
        color = vec4(ink, 1.) * amount.r + vec4(opposite, 1.) * amount.g;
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
  const CLEAR = [-2, -1, 1e4, 2e4];
  const orthographic = (w, h, [ox, oy] = [0, 0]) =>
    [1 / w, 0, 0, 0, 0, 1 / h, 0, 0, 0, 0, -2 / (FAR - NEAR), 0, ox, oy, -(FAR + NEAR) / (FAR - NEAR), 1];
  const frustum = (w, h, [ox, oy] = [0, 0]) =>
    [1 / w, 0, 0, 0, 0, 1 / h, 0, 0, -ox, -oy, -(FAR + NEAR) / (FAR - NEAR), -1, 0, 0, (-2 * FAR * NEAR) / (FAR - NEAR), 0];

  class Frame {
    boxes = [];
    discs = [];
    links = [];
    balls = [];
    flats = [];
    arrows = [];

    box(center, half, tone) {
      this.boxes.push(...center, tone, half[0], 0, 0, 0, half[1], 0, 0, 0, half[2]);
    }

    // Box with any orientation, given by its three half axes.
    slab(center, ax, ay, az, tone) {
      this.boxes.push(...center, tone, ...ax, ...ay, ...az);
    }

    // Disc with a round edge, for scenes without a shadow map. The lean holds the slopes of its axis.
    disc(center, [radius, half, edge], tone, [x, z] = [0, 0]) {
      this.discs.push(...center, radius, ...unit([x, 1, z]), half, edge, tone);
    }

    // Bar between two spheres, given by their centers, radii and tones. A start without a radius stands on a plane. Its foot holds
    // the slopes of the plane, and how much the bar touches it.
    link([a, ra, ta, foot = [0, 0, 1]], [b, rb, tb], radius, tone) {
      this.links.push(...a, ra, ...b, rb, ta, tb, tone, radius, ...foot);
    }

    ball(center, radius, tone) {
      this.balls.push(...center, radius, tone);
    }

    // Band along a line. Each point comes with the direction across the band and with half of its width there.
    // The opacity is a number or a function of the point. Bands go under the solids. The last point is clear, to end the band.
    band(points, alpha) {
      points.forEach(([point, [ax, ay, az], half], i) => {
        const opacity = typeof alpha === 'function' ? alpha(point) : alpha;
        this.flats.push(...point, i + 1 < points.length ? opacity : 0, ax, ay, az, half);
      });
    }

    // Flat line of constant width that lies on the plane with the given normal.
    stroke(points, width, alpha, normal = [0, 1, 0]) {
      this.band(points.map((p, i) => {
        const [a, b] = [points[Math.max(i - 1, 0)], points[Math.min(i + 1, points.length - 1)]];
        return [p, unit(cross([b[0] - a[0], b[1] - a[1], b[2] - a[2]], normal)), width / 2];
      }), alpha);
    }

    ring([x, y, z], radius, width, alpha) {
      this.band(Array.from({ length: 65 }, (_, i) => {
        const across = [Math.cos((i * Math.PI) / 32), 0, Math.sin((i * Math.PI) / 32)];
        return [[x + radius * across[0], y, z + radius * across[2]], across, width / 2];
      }), alpha);
    }

    // Arrow from the center of a sphere to the surface of another one. Short arrows are also thinner.
    arrow(from, to, radius, tone = 1) {
      const along = to.map((x, i) => x - from[i]);
      const length = Math.sqrt(dot(along, along));
      const reach = length - radius;
      if (reach <= 0) return;
      this.arrows.push(...from, Math.min(1, reach / (2.8 * POINT)), ...from.map((x, i) => x + (along[i] * reach) / length), tone);
    }

    equals(other) {
      return ['boxes', 'discs', 'links', 'balls', 'flats', 'arrows'].every((name) =>
        this[name].length === other[name].length && this[name].every((x, i) => x === other[name][i]));
    }
  }

  const FLAT = { size: 1, heights: new Float32Array(1) };
  let programs, quad, meshes, shadow, lifts, image, targets;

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
      const { name, type } = gl.getActiveUniform(program, i);
      uniforms[name.replace('[0]', '')] = { at: gl.getUniformLocation(program, name), type };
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
  function attributes(layout, divisor, stride = layout.reduce((sum, [, size]) => sum + size, 0)) {
    let offset = 0;
    for (const [location, size] of layout) {
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, stride * 4, offset * 4);
      gl.vertexAttribDivisor(location, divisor);
      offset += size;
    }
    return { stride, overlap: offset / stride - 1 };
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

  // Strip of triangles of a surface that turns around an axis. Each vertex holds the cosine and the sine of its angle, and the
  // numbers of its ring.
  function lathe(rings, sides = 48) {
    const vertices = [];
    for (let ring = 0; ring + 1 < rings.length; ring++) {
      for (let i = 0; i <= sides; i++) {
        const angle = (i * 2 * Math.PI) / sides;
        for (const numbers of [rings[ring], rings[ring + 1]]) vertices.push(Math.cos(angle), Math.sin(angle), ...numbers);
      }
    }
    return vertices;
  }

  // The outline of an arrow in three parts: the shaft, the back of the head and the head. Each ring holds its normal along and
  // across the axis, and its radius, its end of the arrow and the distance to it.
  function arrow() {
    const slope = Math.hypot(HEAD, POINT);
    const neck = [HEAD, 1, -POINT];
    const parts = [
      [[SHAFT, 0, 0], [SHAFT, 1, -POINT], [0, 1]],
      [[SHAFT, 1, -POINT], neck, [-1, 0]],
      [neck, [0, 1, 0], [HEAD / slope, POINT / slope]],
    ];
    return parts.flatMap(([a, b, normal]) => lathe([a, b].map((point) => [...normal, ...point])));
  }

  function disc(steps = 4) {
    const edge = [-1, 1].flatMap((face) => Array.from({ length: steps + 1 }, (_, i) => {
      const angle = ((i / steps + (face - 1) / 2) * Math.PI) / 2;
      return [face, 1, Math.cos(angle), Math.sin(angle)];
    }));
    return lathe([[-1, 0, 0, -1], ...edge, [1, 0, 0, 1]]);
  }

  function link(steps = 5) {
    const arc = Array.from({ length: steps + 1 }, (_, i) => i / steps);
    return lathe([...arc.map((x) => [-1, 1 - x]), ...arc.map((x) => [1, x])], 20);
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

    // Every shape is an instance of a cube, an arrow or a square. The pieces of a band overlap: the end of each one starts the next.
    const mesh = (vertices, layout, instances, stride) => {
      const array = gl.createVertexArray();
      gl.bindVertexArray(array);
      buffer(vertices);
      const corners = vertices.length / attributes(layout, 0).stride;
      const target = buffer();
      return { array, target, corners, ...attributes(instances, 1, stride) };
    };
    const square = [[-1, -1, 1, -1, -1, 1, 1, 1], [[0, 2]]];
    const list = [[6, 4], [7, 4], [8, 4], [9, 4]];
    quad = mesh(...square, []).array;
    meshes = {
      box: mesh(cube(), [[0, 3], [1, 3]], [[2, 4], [3, 3], [4, 3], [5, 3]]),
      disc: mesh(disc(), [[0, 4], [1, 2]], [[2, 4], [3, 4], [4, 2], ...list]),
      link: mesh(link(), [[0, 4]], [[2, 4], [3, 4], [4, 4], [5, 3], ...list]),
      arrow: mesh(arrow(), [[0, 4], [1, 3]], [[2, 4], [3, 4]]),
      ball: mesh(...square, [[2, 4], [3, 1]]),
      flat: mesh(...square, [[1, 4], [2, 4], [3, 4], [4, 4]], 8),
      square: mesh(...square, [[2, 2], ...list]),
    };

    shadow = { texture: texture(gl.DEPTH_COMPONENT24, SHADOW_SIZE, SHADOW_SIZE), target: gl.createFramebuffer() };
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, shadow.target);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shadow.texture, 0);
    gl.drawBuffers([gl.NONE]);

    lifts = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, lifts);
    for (const filter of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, filter, gl.NEAREST);

    const supported = [gl.RG8, gl.DEPTH_COMPONENT24].map((format) =>
      gl.getInternalformatParameter(gl.RENDERBUFFER, format, gl.SAMPLES)?.[0] ?? 4);
    image = { target: gl.createFramebuffer(), width: 0, height: 0 };
    targets = { most: Math.min(8, ...supported) };
  }

  // Returns a multisampled target. Targets only grow, so that figures of different sizes can share them.
  function reserve(width, height) {
    if (width > image.width || height > image.height) {
      image.width = source.width = Math.max(width, image.width);
      image.height = source.height = Math.max(height, image.height);
      gl.deleteTexture(image.texture);
      image.texture = texture(gl.RG8, image.width, image.height);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, image.target);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, image.texture, 0);
    }
    const samples = Math.min(targets.most, width * height > 2e6 ? 4 : 8);
    const target = (targets[samples] ??= { target: gl.createFramebuffer(), width: 0, height: 0 });
    if (width > target.width || height > target.height) {
      target.width = Math.max(width, target.width);
      target.height = Math.max(height, target.height);
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.target);
      for (const [name, format, attachment] of [['color', gl.RG8, gl.COLOR_ATTACHMENT0], ['depth', gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT]]) {
        gl.deleteRenderbuffer(target[name]);
        target[name] = gl.createRenderbuffer();
        gl.bindRenderbuffer(gl.RENDERBUFFER, target[name]);
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, format, target.width, target.height);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, attachment, gl.RENDERBUFFER, target[name]);
      }
    }
    return target.target;
  }

  function use(name, values) {
    const { program, uniforms } = programs[name];
    gl.useProgram(program);
    for (const [key, value] of Object.entries(values)) {
      const { at, type } = uniforms[key] ?? {};
      if (type === gl.FLOAT_MAT4) gl.uniformMatrix4fv(at, false, value);
      else if (type === gl.FLOAT_VEC4) gl.uniform4fv(at, value);
      else if (type === gl.FLOAT_VEC3) gl.uniform3fv(at, value);
      else if (type === gl.FLOAT_VEC2) gl.uniform2fv(at, value);
      else if (type === gl.FLOAT) gl.uniform1f(at, Number(value));
    }
  }

  function draw(name, data, values) {
    if (!data.length) return;
    const { array, target, corners, stride, overlap } = meshes[name];
    use(name, values);
    gl.bindVertexArray(array);
    gl.bindBuffer(gl.ARRAY_BUFFER, target);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.DYNAMIC_DRAW);
    gl.drawArraysInstanced(name === 'box' ? gl.TRIANGLES : gl.TRIANGLE_STRIP, 0, corners, data.length / stride - overlap);
  }

  function drawQuad(name, values) {
    use(name, values);
    gl.bindVertexArray(quad);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  // Far spheres go first, because the edge of a sphere blends with what is already drawn.
  function sorted(balls, view) {
    const order = Array.from({ length: balls.length / 5 }, (_, i) => {
      const [x, y, z] = [balls[i * 5], balls[i * 5 + 1], balls[i * 5 + 2]];
      return [view[2] * x + view[6] * y + view[10] * z, i * 5];
    });
    return order.sort((a, b) => a[0] - b[0]).flatMap(([, i]) => balls.slice(i, i + 5));
  }

  // The casters whose shadow can reach an upright disc.
  function near([x, y, z, radius], half, casters, own) {
    const [lx, ly, lz] = LIGHT;
    const list = [];
    for (let i = 0; i < casters.length; i++) {
      if (i === own) continue;
      const [cx, cy, cz, r, height] = casters[i];
      const [dx, dy, dz] = [cx - x, cy - y, cz - z];
      // Distance along the light to the point that is closest to the caster, and the longest one.
      let t = dx * lx + dy * ly + dz * lz;
      let most = t + radius + half;
      if (height) {
        most = (dy + height + half) / ly;
        t = Math.min(Math.max((t - dy * ly) / (1 - ly * ly), 0), most);
      }
      const gap = Math.hypot(dx - t * lx, height ? 0 : dy - t * ly, dz - t * lz);
      if (most > 0.001 && gap < radius + (height ? 0 : half) + r + 0.2 * most) list.push(i + 1);
    }
    return pad(list, 16);
  }

  const pad = (list, size) => Array.from({ length: size }, (_, i) => list[i] ?? 0);
  const split = (list, size) => Array.from({ length: list.length / size }, (_, i) => list.slice(i * size, (i + 1) * size));

  // The squares of the ground where a shadow falls, with the casters of each one.
  function squares(casters, level) {
    const lists = {};
    casters.forEach(([x, y, z, radius, height], i) => {
      // The shadow of a disc goes from the one of its lower face to the one of its upper face.
      const ways = [-height, height].map((h) => (y + h - level) / LIGHT[1]);
      const size = (radius + 0.2 * ways[1]) * (height ? 1 : 1.2) + 0.02;
      const [a, b] = [[x, LIGHT[0]], [z, LIGHT[2]]].map(([c, slope]) => {
        const ends = ways.map((way) => c - slope * way);
        return [Math.min(...ends) - size, Math.max(...ends) + size].map((end) => Math.floor(end / SQUARE));
      });
      for (let u = a[0]; u <= a[1]; u++) {
        for (let v = b[0]; v <= b[1]; v++) (lists[[u, v]] ??= [u, v]).push(i + 1);
      }
    });
    return Object.values(lists).flatMap((list) => pad(list, 18));
  }

  // What needs shadows when there is no shadow map: the discs, the bars and the ground. Each shape gets its list of casters, and each
  // caster has a center, a radius and half of its height, which is zero for the spheres.
  function shaded(frame, level) {
    const discs = split(frame.discs, 10);
    if (!discs.length) return { casters: [], discs, links: split(frame.links, 15).flatMap((link) => [...link, ...pad([], 16)]), ground: [] };
    // The small spheres are part of the bars, which cast no shadow.
    const casters = [
      ...discs.map(([x, y, z, radius, , , , half]) => [x, y, z, radius, half]),
      ...split(frame.balls, 5).filter((ball) => ball[3] > 0.1).map(([x, y, z, radius]) => [x, y, z, radius, 0]),
    ];
    // Only the foot of a bar takes shadows, the same ones as the disc below it.
    const foot = ([x, y, z, radius]) => {
      if (radius) return pad([], 16);
      const below = discs.findIndex(([dx, dy, dz, , ax, ay, az, half]) =>
        Math.hypot(dx + ax * half - x, dy + ay * half - y, dz + az * half - z) < 0.01);
      return near([x, y, z, 0.5], 0, casters, below);
    };
    return {
      casters,
      discs: discs.flatMap((disc, i) => [...disc, ...near(disc, disc[7], casters, i)]),
      links: split(frame.links, 15).flatMap((link) => [...link, ...foot(link)]),
      ground: squares(casters, level),
    };
  }

  // `unit` is the size of a pixel in the scene, measured at the target of the camera.
  function render(context, frame, camera, { ink, dark }) {
    if (gl.isContextLost()) return false;
    const { width, height } = context.canvas;
    const { target, distance = 40, reach = 0, fog = CLEAR, ground, offset, lattice, seam = 0 } = camera;
    const multisampled = reserve(width, height);

    const half = [width, height].map((size) => (size / 2) * camera.unit);
    const view = look(target, axes(camera), distance);
    const projection = camera.perspective
      ? frustum(half[0] / distance, half[1] / distance, offset)
      : orthographic(half[0], half[1], offset);
    const values = {
      light: LIGHT, fog, dark, page: dark ? 0.2 : 0.93, seam, perspective: Boolean(camera.perspective), depthOnly: false, level: ground ?? 0,
      pixel: camera.perspective ? [0, camera.unit / distance] : [camera.unit, 0], texel: (2 * reach) / SHADOW_SIZE,
      arrows: Array.from({ length: 16 }, (_, i) => frame.arrows[i] ?? 0),
    };
    const shadows = shaded(frame, values.level);
    if (shadows.casters.length) values.casters = shadows.casters.flatMap((caster) => caster.slice(0, 4));
    values.heights = Array.from({ length: CASTERS }, (_, i) => shadows.casters[i]?.[4] ?? 0);

    gl.activeTexture(gl.TEXTURE0);
    gl.disable(gl.BLEND);
    if (reach) {
      const shadowView = look(target, orient(LIGHT), 60);
      const shadowProjection = orthographic(reach, reach);
      const caster = { ...values, view: shadowView, projection: shadowProjection, depthOnly: true, perspective: false, pixel: [0, 0] };
      values.shadowMatrix = multiply(shadowProjection, shadowView);
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.enable(gl.DEPTH_TEST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, shadow.target);
      gl.viewport(0, 0, SHADOW_SIZE, SHADOW_SIZE);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      draw('box', frame.boxes, caster);
      draw('ball', frame.balls, caster);
    }

    Object.assign(values, { view, projection });
    gl.bindTexture(gl.TEXTURE_2D, shadow.texture);
    gl.bindFramebuffer(gl.FRAMEBUFFER, multisampled);
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.DEPTH_TEST);
    if (lattice) {
      const { size, heights } = lattice.lifts ?? FLAT;
      gl.bindTexture(gl.TEXTURE_2D, lifts);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, size, size, 0, gl.RED, gl.FLOAT, heights);
      drawQuad('floor', { ...values, loose: [0, 0, 0, 0], ...lattice, count: size });
      gl.bindTexture(gl.TEXTURE_2D, shadow.texture);
    }
    if (reach && ground !== undefined) drawQuad('ground', values);
    draw('square', shadows.ground, values);
    draw('flat', frame.flats, values);
    gl.enable(gl.DEPTH_TEST);
    draw('box', frame.boxes, values);
    gl.enable(gl.CULL_FACE);
    draw('disc', shadows.discs, values);
    draw('link', shadows.links, values);
    gl.disable(gl.CULL_FACE);
    draw('arrow', frame.arrows, values);
    draw('ball', sorted(frame.balls, view), values);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);

    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, multisampled);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, image.target);
    gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, [gl.COLOR_ATTACHMENT0, gl.DEPTH_ATTACHMENT]);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, image.texture);
    drawQuad('screen', { ink, opposite: Array(3).fill(dark ? 0 : 1) });
    context.globalCompositeOperation = 'copy';
    context.drawImage(source, 0, source.height - height, width, height, 0, 0, width, height);
    return true;
  }

  // Position on the canvas, in pixels, of a point of the scene.
  function project([x, y, z], camera, width, height) {
    const { target, distance = 40, offset = [0, 0] } = camera;
    const m = look(target, axes(camera), distance);
    const [px, py, pz] = [0, 1, 2].map((i) => m[i] * x + m[i + 4] * y + m[i + 8] * z + m[i + 12]);
    const zoom = (camera.perspective ? distance / -pz : 1) / camera.unit;
    return [width / 2 + px * zoom + (offset[0] * width) / 2, height / 2 - py * zoom - (offset[1] * height) / 2];
  }

  // Line of sight through a pixel of the canvas: a point of the scene and a direction.
  function sight(x, y, camera, width, height) {
    const { target, distance = 40, offset = [0, 0] } = camera;
    const [right, up, backward] = axes(camera);
    const sx = (x - (width * (1 + offset[0])) / 2) * camera.unit;
    const sy = ((height * (1 - offset[1])) / 2 - y) * camera.unit;
    const eye = target.map((t, i) => t + backward[i] * distance);
    const across = right.map((r, i) => r * sx + up[i] * sy);
    if (camera.perspective) return [eye, unit(across.map((a, i) => a - backward[i] * distance))];
    return [eye.map((e, i) => e + across[i]), backward.map((b) => -b)];
  }

  setup();
  source.addEventListener('webglcontextlost', (event) => event.preventDefault());
  source.addEventListener('webglcontextrestored', () => {
    setup();
    window.studio.restored?.();
  });

  window.studio = { Frame, render, project, sight, axes };
})();
