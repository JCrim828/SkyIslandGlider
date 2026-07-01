/**
 * Sky Island Glider — CS 174C Term Project
 * Interactive flying game: glide through rings, avoid moving obstacles, and manage wind.
 * v2 — ocean, smoother glider, moving wind zones
 *
 * Animation algorithms:
 *  1) Flight dynamics with external forces (gravity + lift + wind + speed control)
 *  2) Path-based animation (moving obstacles & drifting clouds)
 *  3) Collision detection (glider vs obstacles; checkpoint ring plane-crossing)
 *  4) Procedural placement (rings / islands / wind zones generated from a course function)
 */
import { tiny, defs } from './examples/common.js';

const { vec, vec3, vec4, color, Mat4, Shader, Component, Texture } = tiny;

//Helper: row-major Mat4 → column-major Float32Array for WebGL uniform upload
function flat4(m) {
  const t = m.transposed();
  return new Float32Array([...t[0], ...t[1], ...t[2], ...t[3]]);
}

//Island texture shader: UV scaling for finer detail, less stretch
class Island_Textured_Phong extends defs.Textured_Phong {
  constructor(num_lights = 4) { super(num_lights); }
  vertex_glsl_code() {
    return this.shared_glsl_code() + `
      varying vec2 f_tex_coord;
      attribute vec3 position, normal;
      attribute vec2 texture_coord;
      uniform mat4 model_transform;
      uniform mat4 projection_camera_model_transform;
      uniform float uv_scale;
      void main() {
        gl_Position = projection_camera_model_transform * vec4(position, 1.0);
        N = normalize(mat3(model_transform) * normal / squared_scale);
        vertex_worldspace = (model_transform * vec4(position, 1.0)).xyz;
        f_tex_coord = texture_coord * uv_scale;
      }`;
  }
  fragment_glsl_code() {
    return this.shared_glsl_code() + `
      varying vec2 f_tex_coord;
      uniform sampler2D texture;
      void main() {
        vec2 uv = fract(f_tex_coord);
        vec4 tex_color = texture2D(texture, uv);
        if (tex_color.w < 0.01) discard;
        gl_FragColor = vec4((tex_color.xyz + shape_color.xyz) * ambient, shape_color.w * tex_color.w);
        gl_FragColor.xyz += phong_model_lights(normalize(N), vertex_worldspace);
      }`;
  }
  update_GPU(context, gpu_addresses, uniforms, model_transform, material) {
    super.update_GPU(context, gpu_addresses, uniforms, model_transform, material);
    const scale = material.uv_scale ?? 5.0;
    if (gpu_addresses.uv_scale !== undefined)
      context.uniform1f(gpu_addresses.uv_scale, scale);
  }
}

//Custom procedural sky: gradient + sun disk (day) / stars + moon (night)
class Sky_Gradient_Shader extends Shader {
  update_GPU(context, gpu_addresses, uniforms, model_transform, material) {
    const PCM = uniforms.projection_transform.times(uniforms.camera_inverse).times(model_transform);
    context.uniformMatrix4fv(gpu_addresses.PCM, false, flat4(PCM));
    const night = uniforms.night_mode > 0.5;
    context.uniform3fv(gpu_addresses.sun_dir, night ? [0.35, 0.75, 0.55] : [0.387, 0.838, 0.387]);
    if (gpu_addresses.night_mode !== undefined)
      context.uniform1f(gpu_addresses.night_mode, night ? 1.0 : 0.0);
    if (gpu_addresses.t !== undefined)
      context.uniform1f(gpu_addresses.t, (uniforms.animation_time || 0) / 1000);
  }
  shared_glsl_code() { return `precision mediump float;\n`; }
  vertex_glsl_code() {
    return this.shared_glsl_code() + `
      attribute vec3 position;
      uniform mat4 PCM;
      varying vec3 v_dir;
      void main() {
        v_dir = position;
        gl_Position = PCM * vec4(position, 1.0);
        gl_Position.z = gl_Position.w * 0.9999;
      }`;
  }
  fragment_glsl_code() {
    return this.shared_glsl_code() + `
      varying vec3 v_dir;
      uniform vec3 sun_dir;
      uniform float night_mode;
      uniform float t;

      vec2 hash22(vec2 p) {
        p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
        return fract(sin(p) * 43758.5453);
      }
      float starsLayer(vec2 uv, float scale, float brightness, float sizeMult) {
        vec2 id = floor(uv * scale);
        vec2 gv = fract(uv * scale) - 0.5;
        vec2 off = hash22(id) - 0.5;
        float d = length(gv - off);
        float r = (0.5 - length(off)) * sizeMult;
        if (r <= 0.0) return 0.0;
        float star = 1.0 - smoothstep(0.0, r * 0.5, d);
        star *= star * (0.5 + 0.5 * hash22(id + 0.1).x);
        return star * brightness;
      }
      void main() {
        vec3 d = normalize(v_dir);
        float up = d.y;

        if (night_mode > 0.5) {
          vec3 zenith  = vec3(0.01, 0.02, 0.08);
          vec3 midsky  = vec3(0.04, 0.06, 0.14);
          vec3 horizon = vec3(0.08, 0.10, 0.22);
          vec3 ground  = vec3(0.02, 0.03, 0.06);
          vec3 sky;
          if (up >= 0.0) {
            float t = pow(up, 0.6);
            sky = mix(mix(horizon, midsky, t * 1.2), zenith, t * t);
          } else {
            sky = mix(horizon, ground, pow(-up, 0.6));
          }
          vec2 starUV = vec2(atan(d.z, d.x) / 6.28318, asin(d.y) / 3.14159 + 0.5);
          float stars = 0.0;
          stars += starsLayer(starUV, 70.0, 0.55, 1.0);
          stars += starsLayer(starUV + 33.7, 160.0, 0.4, 1.0);
          stars += starsLayer(starUV + 77.3, 380.0, 0.25, 1.0);
          stars += starsLayer(starUV + 12.4, 45.0, 0.7, 1.4);
          stars *= (0.3 + 0.7 * max(0.0, up));
          float twinkle = 0.88 + 0.12 * sin(t * 1.5 + starUV.x * 50.0) * sin(t * 2.1 + starUV.y * 40.0);
          sky += vec3(0.92, 0.95, 1.0) * stars * twinkle;
          float moon = max(0.0, dot(d, normalize(sun_dir)));
          sky += vec3(0.92, 0.95, 1.0) * pow(moon, 600.0);
          sky += vec3(0.6, 0.7, 0.9) * pow(moon, 8.0) * 0.25;
          gl_FragColor = vec4(sky, 1.0);
        } else {
          vec3 zenith  = vec3(0.04, 0.12, 0.46);
          vec3 midsky  = vec3(0.20, 0.48, 0.82);
          vec3 horizon = vec3(0.60, 0.78, 0.97);
          vec3 ground  = vec3(0.28, 0.38, 0.50);
          vec3 sky;
          if (up >= 0.0) {
            float t = pow(up, 0.55);
            sky = mix(mix(horizon, midsky, t * 1.4), zenith, t * t);
          } else {
            sky = mix(horizon, ground, pow(-up, 0.55));
          }
          sky = mix(sky, vec3(0.86, 0.91, 1.00), pow(1.0 - abs(up), 8.0) * 0.55);
          float sun = max(0.0, dot(d, normalize(sun_dir)));
          sky += vec3(1.00, 0.97, 0.88) * pow(sun, 700.0);
          sky += vec3(1.00, 0.75, 0.40) * pow(sun, 10.0)  * 0.50;
          sky += vec3(1.00, 0.88, 0.70) * pow(sun,  3.5)  * 0.18;
          gl_FragColor = vec4(sky, 1.0);
        }
      }`;
  }
}

//Custom animated ocean
class Ocean_Shader extends Shader {
  update_GPU(context, gpu_addresses, uniforms, model_transform, material) {
    const M   = model_transform;
    const PCM = uniforms.projection_transform.times(uniforms.camera_inverse).times(M);
    context.uniformMatrix4fv(gpu_addresses.model_transform, false, flat4(M));
    context.uniformMatrix4fv(gpu_addresses.PCM,             false, flat4(PCM));
    const ci = uniforms.camera_inverse;
    if (ci) context.uniform3fv(gpu_addresses.eye, [ci[0][3], ci[1][3], ci[2][3]]);
    const night = uniforms.night_mode > 0.5;
    context.uniform3fv(gpu_addresses.sun_dir, night ? [0.35, 0.75, 0.55] : [0.387, 0.838, 0.387]);
    if (gpu_addresses.night_mode !== undefined)
      context.uniform1f(gpu_addresses.night_mode, night ? 1.0 : 0.0);
    const useTex = material.texture && material.texture.ready;
    if (gpu_addresses.use_texture !== undefined)
      context.uniform1f(gpu_addresses.use_texture, useTex ? 1.0 : 0.0);
    if (useTex && gpu_addresses.texture !== undefined) {
      context.uniform1i(gpu_addresses.texture, 0);
      material.texture.activate(context, 0);
    }
  }
  shared_glsl_code() { return `precision mediump float;\nvarying vec3 v_world;\n`; }
  vertex_glsl_code() {
    return this.shared_glsl_code() + `
      attribute vec3 position;
      attribute vec2 texture_coord;
      uniform mat4 model_transform;
      uniform mat4 PCM;
      void main() {
        v_world = (model_transform * vec4(position, 1.0)).xyz;
        gl_Position = PCM * vec4(position, 1.0);
      }`;
  }
  fragment_glsl_code() {
    return this.shared_glsl_code() + `
      uniform vec3  eye;
      uniform vec3  sun_dir;
      uniform sampler2D texture;
      uniform float use_texture;
      uniform float night_mode;

      void main() {
        vec3 N = vec3(0.0, 1.0, 0.0);
        vec3 V = normalize(eye - v_world);
        vec3 L = normalize(sun_dir);
        vec3 H = normalize(L + V);
        float NdotV = max(0.0, dot(N, V));
        float NdotL = max(0.0, dot(N, L));
        float NdotH = max(0.0, dot(N, H));

        vec3 water = vec3(0.04, 0.12, 0.28);
        if (use_texture > 0.5) {
          vec2 tile_uv = fract(v_world.xz * 0.008);
          vec4 tex_sample = texture2D(texture, tile_uv);
          water = mix(water, tex_sample.rgb * 0.6, 0.3);
        }

        water += vec3(0.08, 0.20, 0.40) * max(0.0, NdotL) * 0.5;
        water += vec3(1.0, 0.98, 0.95) * pow(NdotH, 80.0) * 0.8;
        float fres = pow(1.0 - NdotV, 4.0);
        water = mix(water, vec3(0.40, 0.60, 0.88), fres * 0.5);

        if (night_mode > 0.5) {
          water *= 0.25;
          water += vec3(0.02, 0.04, 0.08);
        }

        gl_FragColor = vec4(water, 1.0);
      }`;
  }
}

//Procedural placement: generate ring centers along a 3D course path
function generate_course_points(num_points, difficulty = 'medium') {
  //Rings placed in 3D space with spacing
  //xCurve is index-based (not spacing-based) so increasing spacing doesn't cause chaos
  const cfg = {
    easy:   { spacing: 38, xAmp: 16, xCurve: 0.44, yVariance: 1.2, yDrift: 0.55 },
    medium: { spacing: 30, xAmp: 22, xCurve: 0.50, yVariance: 2.6, yDrift: 0.85 },
    hard:   { spacing: 22, xAmp: 28, xCurve: 0.58, yVariance: 4.5, yDrift: 1.15 },
  }[difficulty] ?? { spacing: 30, xAmp: 22, xCurve: 0.50, yVariance: 2.6, yDrift: 0.85 };

  const rnd = seeded(421);
  const pts = [];
  const z0 = 22;
  let y = 18.5;

  for (let i = 0; i < num_points; i++) {
    const x = Math.sin(i * cfg.xCurve) * cfg.xAmp;   //index-based curve, stays sane at any spacing
    const z = z0 + i * cfg.spacing;
    pts.push(vec3(x, y, z));

    const drift = cfg.yDrift * (0.4 + 0.6 * rnd());
    const variance = (rnd() - 0.5) * 2 * cfg.yVariance;
    y -= drift;
    y += variance;
    y = Math.max(9, Math.min(28, y));
  }
  return pts;
}

function generate_rings_from_course(course_pts, every = 1) {
  const rings = [];
  for (let i = 0; i < course_pts.length; i += every) rings.push(course_pts[i]);
  return rings;
}

//Seeded random for reproducible island/tree layout
function seeded(seed) {
  return function () {
    seed = (seed * 9301 + 49297) % 233280;
    return seed / 233280;
  };
}

function generate_islands_near_course(course_pts) {
  const islands = [];

  for (let i = 0; i < course_pts.length; i += 2) {
    const p = course_pts[i];
    const rnd = seeded(1000 + i * 17);

    const side = (i % 4 < 2) ? 1 : -1;
    const lateralDist = 16 + rnd() * 12;
    const pos = vec3(
      p[0] + side * lateralDist,
      p[1] - (9 + rnd() * 5),
      p[2] + (rnd() - 0.5) * 10
    );

    //Size class— a few big, most medium/small
    const sc = rnd() < 0.18 ? 2 : (rnd() < 0.5 ? 1 : 0);
    const S = [1.0, 1.75, 2.9][sc];

    const W = (6 + rnd() * 5) * S;
    const H = (2.0 + rnd() * 1.2) * S;
    const D = (6 + rnd() * 5) * S;

    const blobs = [];

    //Flat grass plateau on top
    blobs.push({ off: vec3(0, 0, 0), scale: vec3(W, H * 0.65, D), type: 'grass' });

    //Additional top mounds
    const numBumps = 1 + Math.floor(rnd() * 3);
    for (let b = 0; b < numBumps; b++) {
      blobs.push({
        off: vec3((rnd() - 0.5) * W * 0.7, H * 0.25 * rnd(), (rnd() - 0.5) * D * 0.7),
        scale: vec3(W * (0.28 + rnd() * 0.28), H * (0.4 + rnd() * 0.45), D * (0.28 + rnd() * 0.28)),
        type: rnd() < 0.55 ? 'grass' : 'sand',
      });
    }

    //Rocky underbelly
    blobs.push({ off: vec3(0, -H * 0.65, 0),  scale: vec3(W * 0.82, H * 1.5, D * 0.82), type: 'rock' });
    blobs.push({ off: vec3(0, -H * 1.55, 0), scale: vec3(W * 0.50, H * 1.3, D * 0.50), type: 'rock' });

    //Ropes of leaves/vines hanging from underside (sway with wind)
    const vines = [];
    const numVines = 1 + Math.floor(rnd() * (2 + sc));
    for (let s = 0; s < numVines; s++) {
      const vineLen = H * (1.8 + rnd() * 2.8);
      const anchorX = (rnd() - 0.5) * W * 0.65;
      const anchorY = -H * (1.7 + rnd() * 0.9);
      const anchorZ = (rnd() - 0.5) * D * 0.65;
      vines.push({
        anchor: vec3(anchorX, anchorY, anchorZ),
        length: vineLen,
        phase: rnd() * Math.PI * 2,
        thickness: 0.12 + rnd() * 0.08,
      });
    }

    //trees
    const trees = [];
    const numTrees = 2 + Math.floor(rnd() * (4 + sc * 2));
    for (let t = 0; t < numTrees; t++) {
      trees.push({
        off: vec3((rnd() - 0.5) * W * 0.85, H * 0.66 + 0.1, (rnd() - 0.5) * D * 0.85),
        trunkHeight: (0.7 + rnd() * 1.4) * Math.max(1, S * 0.85),
        foliageScale: (0.8 + rnd() * 0.9) * Math.max(1, S * 0.8),
      });
    }

    islands.push({ pos, blobs, trees, vines });
  }

  //landmark islands spaced along the course
  const landmarks = [
    { p: vec3(44,  3, 150), W: 24, H: 5.5, D: 20, spires: 5, trees: 7 },
    { p: vec3(-55, 7, 330), W: 30, H: 6.5, D: 26, spires: 6, trees: 9 },
    { p: vec3(38,  2, 510), W: 20, H: 4.5, D: 17, spires: 4, trees: 6 },
  ];
  for (const lm of landmarks) {
    const rnd = seeded(Math.floor(lm.p[2]));
    const { p, W, H, D } = lm;
    const blobs = [
      { off: vec3(0, 0, 0),           scale: vec3(W, H * 0.65, D),        type: 'grass' },
      { off: vec3(W*0.28, H*0.35, -D*0.2),  scale: vec3(W*0.45, H*0.55, D*0.38), type: 'grass' },
      { off: vec3(-W*0.22, H*0.22, D*0.18), scale: vec3(W*0.38, H*0.45, D*0.32), type: 'sand'  },
      { off: vec3(0, -H*0.65, 0),    scale: vec3(W*0.78, H*1.55, D*0.78), type: 'rock'  },
      { off: vec3(0, -H*1.55, 0),   scale: vec3(W*0.48, H*1.25, D*0.48), type: 'rock'  },
    ];
    const vines = [];
    for (let s = 0; s < lm.spires; s++) {
      const vineLen = H * (2.2 + rnd() * 2.2);
      vines.push({
        anchor: vec3((rnd()-0.5)*W*0.6, -H*(1.9+rnd()), (rnd()-0.5)*D*0.6),
        length: vineLen,
        phase: rnd() * Math.PI * 2,
        thickness: 0.15 + rnd() * 0.1,
      });
    }
    const trees = [];
    for (let t = 0; t < lm.trees; t++) {
      trees.push({
        off: vec3((rnd()-0.5)*W*0.78, H*0.66+0.1, (rnd()-0.5)*D*0.78),
        trunkHeight: 1.3 + rnd() * 2.0,
        foliageScale: 1.4 + rnd() * 1.3,
      });
    }
    islands.push({ pos: vec3(p[0], p[1], p[2]), blobs, trees, vines });
  }

  return islands;
}

function generate_wind_zones(course_pts, difficulty = 'medium') {
  //Zones centered directly on the course path so the player flies through them
  //Fraction-based so they scale with course length
  const n = course_pts.length;
  const cfg = {
    easy:   { fracs: [0.10, 0.28, 0.48, 0.68, 0.88], halfSize: [13, 8, 10], boost: 13 },
    medium: { fracs: [0.15, 0.48, 0.80],              halfSize: [11, 6, 8],  boost: 10 },
    hard:   { fracs: [0.22, 0.70],                    halfSize: [8,  5, 6],  boost: 7  },
  }[difficulty] ?? { fracs: [0.15, 0.48, 0.80], halfSize: [11, 6, 8], boost: 10 };

  return cfg.fracs.map((f, k) => {
    const i = Math.min(Math.round(f * (n - 1)), n - 1);
    return {
      center: course_pts[i].copy(),
      halfSize: cfg.halfSize,
      rotationY: 0, rotationX: 0,
      forward_boost: cfg.boost,
      driftAmp: 4 + k * 2,
      driftPhase: k * 1.3,
      driftPeriod: 12 + k * 2,
    };
  });
}

function make_obstacles(course_pts, difficulty = 'medium') {
  //Obstacle centers sit ON the course path (midpoint between adjacent rings in Z)
  //The orbit radius sweeps them through the player's flight path
  //Small randScale to keep motion readable
  const n = course_pts.length;
  const cfg = {
    easy:   { fracs: [0.40],                    period: 8, orbitR: 5.5, randScale: 1.5 },
    medium: { fracs: [0.28, 0.54, 0.78],        period: 6, orbitR: 5.5, randScale: 2.0 },
    hard:   { fracs: [0.22, 0.42, 0.62, 0.82],  period: 4, orbitR: 5.5, randScale: 2.8 },
  }[difficulty] ?? { fracs: [0.28, 0.54, 0.78], period: 6, orbitR: 5.5, randScale: 2.0 };

  return cfg.fracs.map((f, k) => {
    //Place between ring[i] and ring[i+1] so the obstacle is between rings, not at one
    const i = Math.min(Math.round(f * (n - 1)), n - 2);
    const p = course_pts[i];
    const pn = course_pts[i + 1];
    const center = vec3(
      (p[0] + pn[0]) / 2,
      (p[1] + pn[1]) / 2,
      (p[2] + pn[2]) / 2
    );
    return {
      center,
      period: cfg.period + k * 0.8,
      phase:  k * (Math.PI / 2),
      radius: cfg.orbitR,
      seed:   k + 1,
      randScale: cfg.randScale,
    };
  });
}

//Motion helpers
function forward_dir_from_yaw_pitch(yaw, pitch) {
  //Forward toward +Z
  //positive yaw = turn right, positive pitch = nose up.
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  return vec3(sy * cp, sp, cy * cp).normalized();
}

//Wind zone: get current center & drift animation
function wind_zone_center(zone, t_ms) {
  const base = zone.center;
  const amp = zone.driftAmp ?? 0;
  const phase = zone.driftPhase ?? 0;
  const period = zone.driftPeriod ?? 10;
  if (amp <= 0) return base;
  const t = (t_ms / 1000) * (2 * Math.PI) / period + phase;
  return vec3(
    base[0] + Math.sin(t) * amp,
    base[1] + Math.sin(t * 1.3) * amp * 0.4,
    base[2] + Math.cos(t * 0.9) * amp
  );
}

//Wind zone: oriented box
function is_inside_wind_zone(pos, zone, t_ms = 0) {
  const [hw, hh, hd] = zone.halfSize;
  const c = wind_zone_center(zone, t_ms);
  const dx = pos[0] - c[0], dy = pos[1] - c[1], dz = pos[2] - c[2];
  const ry = zone.rotationY ?? 0, rx = zone.rotationX ?? 0;
  const cy = Math.cos(ry), sy = Math.sin(ry), cx = Math.cos(rx), sx = Math.sin(rx);
  const ax = dx * cy + dz * sy, ay = dy, az = -dx * sy + dz * cy;
  const local_x = ax;
  const local_y = ay * cx - az * sx;
  const local_z = ay * sx + az * cx;
  return Math.abs(local_x) <= hw && Math.abs(local_y) <= hh && Math.abs(local_z) <= hd;
}

//Collision: sphere vs sphere (glider vs obstacle)
function sphere_sphere_collision(a, ra, b, rb) {
  return a.minus(b).norm() < ra + rb;
}

//Ring pass detects the frame the glider crosses from behind to in front of the ring plane
function ring_crossed(prev_pos, curr_pos, ring_center, ring_radius, inner_padding = 0.2) {
  const prev_z = prev_pos[2] - ring_center[2];
  const curr_z = curr_pos[2] - ring_center[2];
  if (prev_z >= 0 || curr_z < 0) return false;

  //Linearly interpolate to find exact crossing point in XY
  const t = prev_z / (prev_z - curr_z);
  const cross_x = prev_pos[0] + t * (curr_pos[0] - prev_pos[0]);
  const cross_y = prev_pos[1] + t * (curr_pos[1] - prev_pos[1]);

  const dx = cross_x - ring_center[0];
  const dy = cross_y - ring_center[1];
  const pass_radius = Math.max(0.5, ring_radius - inner_padding);

  return Math.sqrt(dx * dx + dy * dy) <= pass_radius;
}
//Main scene
export const Sky_Island_Glider = defs.Sky_Island_Glider =
class Sky_Island_Glider extends Component {
  init() {
    this.widget_options = { make_controls: true };
    this.night_mode = false;
    //Shapes
    this.shapes = {
      fuselage:    new defs.Rounded_Capped_Cylinder(16, 40),
      nose_cone:   new defs.Cone_Tip(10, 36),
      cockpit:     new defs.Subdivision_Sphere(4),
      wing:        new defs.Cube(),
      wing_tri:    new defs.Rounded_Closed_Cone(8, 32),
      ring:        new defs.Torus(16, 48, [[0,1],[0,1]]),
      obstacle:    new defs.Subdivision_Sphere(4), 
      island:      new defs.Cube(),
      island_blob: new defs.Subdivision_Sphere(4),
      tree_trunk:  new defs.Capped_Cylinder(8, 32),
      tree_foliage:new defs.Subdivision_Sphere(4), 
      sky_quad:    new defs.Square(),
      sky_sphere:  new defs.Subdivision_Sphere(4),
      wind_box:    new defs.Cube(),
      cloud:       new defs.Subdivision_Sphere(3),
      pine_cone:   new defs.Closed_Cone(8, 28), 
    };

    //Textures
    this.textures = {
      sky: new Texture("assets/sky_texture.png"),
      grass: new Texture("assets/leaf_texture.png"),
      rock: new Texture("assets/rock_texture.png"),
      plane: new Texture("assets/plane_texture.png"),
      water: new Texture("assets/water_texture.png")
    }

    this.textured_shader   = new defs.Textured_Phong(4);
    this.island_shader     = new Island_Textured_Phong(4);
    this.shader            = new defs.Phong_Shader(4);
    this.sky_gradient_shdr = new Sky_Gradient_Shader();
    this.ocean_shdr        = new Ocean_Shader();

    this.glider_colors = {
      primary: color(0.6, 0.6, 0.6, 1),
      secondary: color(0.70, 0.20, 0.10, 1),
      cockpit: color(0.55, 0.82, 0.98, 1),
    }

    this.materials = {
      glider: { 
        shader: this.shader, 
        color: color(0.75, 0.78, 0.82, 1),
        ambient: 0.48, 
        diffusivity: 0.85, 
        specularity: 0.62, 
        smoothness: 70
      },
      glider_wing: {
        shader: this.shader,
        color: color(0.96, 0.96, 0.98, 1),
        ambient: 0.55,
        diffusivity: 0.82,
        specularity: 0.65,
        smoothness: 80
      },
      glider_accent: {
        shader: this.shader,
        color: color(0.82, 0.08, 0.08, 1),
        ambient: 0.52, diffusivity: 0.82, specularity: 0.58, smoothness: 60
      },
      glider_cockpit: { 
        shader: this.shader, 
        color: color(0.45, 0.75, 0.95, 1), 
        ambient: 0.45, 
        diffusivity: 0.50, 
        specularity: 0.95, 
        smoothness: 100 
      },

      ring: { 
        shader: this.shader, 
        color: color(0.98, 0.82, 0.2, 1), 
        ambient: 0.5, diffusivity: 0.75, specularity: 0.5, smoothness: 35 
      },
      ring_next: { 
        shader: this.shader, 
        color: color(0.25, 0.95, 0.45, 1), 
        ambient: 0.55, diffusivity: 0.75, specularity: 0.4, smoothness: 28 
      },
      ring_passed: { 
        shader: this.shader, 
        color: color(0.15, 0.88, 0.35, 1), 
        ambient: 0.6, diffusivity: 0.8, specularity: 0.35, smoothness: 25 
      },

      ring_missed: { 
      shader: this.shader, 
      color: color(0.95, 0.22, 0.22, 1), 
      ambient: 0.58, diffusivity: 0.78, specularity: 0.3, smoothness: 22 
      },

      obstacle: { 
        shader: this.shader, 
        color: color(0.85, 0.3, 0.2, 1), 
        ambient: 0.4, 
        diffusivity: 0.7, 
        specularity: 0.25, 
        smoothness: 20 
      },
      island: { 
        shader: this.island_shader, 
        color: color(0.03, 0.05, 0.02, 1),
        ambient: 0.48, 
        diffusivity: 0.72, 
        specularity: 0.25,
        smoothness: 16, 
        texture: this.textures.grass,
        uv_scale: 2
      },
      rock: { 
        shader: this.island_shader, 
        color: color(0.04, 0.03, 0.02, 1),
        ambient: 0.38, 
        diffusivity: 0.82, 
        specularity: 0.18, 
        smoothness: 12,
        texture: this.textures.rock,
        uv_scale: 2
      },
      sky: { shader: this.sky_gradient_shdr },
      sky_fallback: { 
        shader: this.shader, 
        color: color(0.45, 0.65, 0.98, 1), 
        ambient: 1, diffusivity: 0.25, specularity: 0, smoothness: 1 
      },
      island_fallback: { 
        shader: this.shader, 
        color: color(0.2, 0.55, 0.25, 1), 
        ambient: 0.5, diffusivity: 0.6, specularity: 0.2, smoothness: 10 
      },
      rock_fallback: { 
        shader: this.shader, 
        color: color(0.45, 0.42, 0.38, 1), 
        ambient: 0.35, diffusivity: 0.7, specularity: 0.15, smoothness: 8 
      },
      glider_fallback: { 
        shader: this.shader, 
        color: this.glider_colors.primary, 
        ambient: 0.52, diffusivity: 0.88, specularity: 0.58, smoothness: 65 
      },
      wind: { 
        shader: this.shader, 
        color: color(0.35, 0.7, 1.0, 0.14), 
        ambient: 1, 
        diffusivity: 0.05,
        specularity: 0, 
        smoothness: 1 
      },
      cloud: { 
        shader: this.shader, 
        color: color(1, 1, 1, 1), 
        ambient: 0.9, 
        diffusivity: 0.2, 
        specularity: 0.05, 
        smoothness: 5 
      },
      bark: {
        shader: this.island_shader,
        ambient: 0.45, diffusivity: 0.65, specularity: 0.12, smoothness: 8,
        texture: this.textures.rock,
        uv_scale: 1.5
      },
      foliage: {
        shader: this.island_shader,
        ambient: 0.55, diffusivity: 0.75, specularity: 0.12, smoothness: 14,
        texture: this.textures.grass,
        uv_scale: 2
      },
      island_sand: {
        shader: this.shader,
        color: color(0.80, 0.72, 0.52, 1),
        ambient: 0.55, diffusivity: 0.7, specularity: 0.18, smoothness: 12
      },
      island_rock_dark: {
        shader: this.shader,
        color: color(0.22, 0.20, 0.18, 1),
        ambient: 0.30, diffusivity: 0.55, specularity: 0.06, smoothness: 5
      },
      vine_leaf: {
        shader: this.island_shader,
        ambient: 0.50, diffusivity: 0.70, specularity: 0.15, smoothness: 12,
        texture: this.textures.grass,
        uv_scale: 2
      },
      vine_leaf_fallback: {
        shader: this.shader,
        color: color(0.15, 0.45, 0.18, 1),
        ambient: 0.50, diffusivity: 0.70, specularity: 0.12, smoothness: 10
      },
      vine_stem: {
        shader: this.shader,
        color: color(0.35, 0.28, 0.18, 1),
        ambient: 0.45, diffusivity: 0.65, specularity: 0.08, smoothness: 8
      },
      foliage_pine: {
        shader: this.shader,
        color: color(0.06, 0.26, 0.12, 1),
        ambient: 0.38, diffusivity: 0.72, specularity: 0.08, smoothness: 10
      },
      foliage_pine_mid: {
        shader: this.shader,
        color: color(0.09, 0.34, 0.16, 1),
        ambient: 0.40, diffusivity: 0.70, specularity: 0.10, smoothness: 10
      },
      wind_streak: {
        shader: this.shader,
        color: color(0.45, 0.92, 1.0, 0.75),
        ambient: 1, diffusivity: 0, specularity: 0, smoothness: 1
      },
      ocean: { shader: this.ocean_shdr, texture: this.textures.water },
      sun_mat: {
        shader: this.shader,
        color: color(1.0, 0.97, 0.82, 1),
        ambient: 1, diffusivity: 0, specularity: 0, smoothness: 1
      },
      ring_flash: {
        shader: this.shader,
        color: color(1, 0.97, 0.35, 1),
        ambient: 1, diffusivity: 0, specularity: 0, smoothness: 1
      },
    };

    //Game state
    this.crashed = false;
    this.finished = false;
    this.start_time = 0;
    this.difficulty = 'medium';

    //Course (regenerated on reset/difficulty change)
    this.course_pts = generate_course_points(22, this.difficulty);
    this.ring_centers = generate_rings_from_course(this.course_pts, 1);
    this.ring_radius = 4.5;
    this.next_ring_index = 0;
    this.score = 0;
    this.missed_rings = new Set();
    this.points_per_ring = 100;

    this.islands = generate_islands_near_course(this.course_pts);
    this.wind_zones = generate_wind_zones(this.course_pts, this.difficulty);
    this.obstacles = make_obstacles(this.course_pts, this.difficulty);
    this.obstacle_radius = 2.2;
    this.obstacle_positions = [];
    this.in_wind_zone = false;

    //Ring pass flash animation
    this.ring_flash_timer = 0;
    this.ring_flash_center = null;
    this.ring_flash_duration = 0.70;

    //Clouds (drifting, path-based animation)
    this.clouds = [];
    for (let i = 0; i < 38; i++) {
      const z0 = -40 + i * 12;
      const x0 = (Math.random() - 0.5) * 120;
      const y0 = 28 + Math.random() * 18;
      const scale = 1.6 + Math.random() * 2.8;
      const drift = 2.5 + Math.random() * 3.0;
      this.clouds.push({ base: vec3(x0, y0, z0), scale, drift });
    }

    //Flight state
    this.glider_radius = 1.1;
    this.base_speed = 16;
    this.boost_speed = 8;
    this.speed_response = 2.6; //how fast speed converges to target
    this.gravity = vec3(0, -2.9, 0);
    this.lift_strength = 0.021;   //pitch=0, gentle descent, slight nose-up maintains altitude
    this.drag = 0.985;
    this.turn_speed = 1.0;

    this.steer_strength = 5.5;

    this.glider_pos = vec3(0, 18, -18);
    this.glider_yaw = 0;
    this.glider_pitch = 0;
    this.glider_bank = 0;
    this.glider_velocity = vec3(0, 0, this.base_speed); //start moving +Z
    this.prev_glider_pos = this.glider_pos.copy();

    //Input state (set by key_triggered_button in render_controls)
    this.pitch_input = 0;
    this.yaw_input = 0;
    this.thrust_on = false;

    //Camera smoothing
    this.camera_pos = null;
    this.camera_look = null;

    //Camera orbit (mouse-controlled viewpoint behind glider)
    this.camera_orbit_yaw = 0;    //horizontal orbit (radians)
    this.camera_orbit_pitch = 0;  //vertical orbit (radians)
    this.camera_distance = 18;    //zoom distance (scroll to adjust)
    this.camera_height = 5;       //height offset above glider
    this.mouse = { from_center: vec(0, 0), anchor: undefined };

    this.finish_z = this.ring_centers[this.ring_centers.length - 1][2] + 30;
  }

  render_controls() {
    this.control_panel.style.cssText = "background: rgba(0,0,0,0.75); color: #e0e0e0; padding: 10px 14px; border-radius: 8px; font-family: system-ui, sans-serif; font-size: 13px;";
    this.control_panel.innerHTML = "<strong>Sky Island Glider</strong> — Click game area if keys don't work.<br><span style='color:#8af'>Drag mouse: orbit camera · Scroll: zoom</span><br>";
    this.key_triggered_button("Pitch up", ["w"], () => this.pitch_input = 1, undefined, () => this.pitch_input = 0);
    this.key_triggered_button("Pitch down", ["s"], () => this.pitch_input = -1, undefined, () => this.pitch_input = 0);
    this.key_triggered_button("Turn left", ["a"], () => this.yaw_input = 1, undefined, () => this.yaw_input = 0);
    this.key_triggered_button("Turn right", ["d"], () => this.yaw_input = -1, undefined, () => this.yaw_input = 0);
    this.key_triggered_button("Boost", [" "], () => this.thrust_on = true, undefined, () => this.thrust_on = false);
    this.key_triggered_button("Reset", ["r"], () => this.reset_glider(), "orange");
    this.new_line();
    this.key_triggered_button("Easy",   ["1"], () => { this.difficulty = 'easy';   this.reset_glider(); }, "#3a8");
    this.key_triggered_button("Medium", ["2"], () => { this.difficulty = 'medium'; this.reset_glider(); }, "#a83");
    this.key_triggered_button("Hard",   ["3"], () => { this.difficulty = 'hard';   this.reset_glider(); }, "#c33");
    this.new_line();
    this.key_triggered_button("Day",  ["4"], () => { this.night_mode = false; }, "#6af");
    this.key_triggered_button("Night", ["5"], () => { this.night_mode = true; }, "#246");
    this.new_line();
    this.live_string(box => {
      box.style.fontWeight = "bold";
      box.style.color = this.finished ? "#6f6" : this.crashed ? "#f66" : "#fff";
      const elapsed = ((this.uniforms.animation_time - this.start_time) / 1000).toFixed(1);
      const rings_done = Math.min(this.next_ring_index, this.ring_centers.length) - this.missed_rings.size;
      const diff_label = this.difficulty.toUpperCase();
      const wind_label = this.in_wind_zone ? '  [WIND]' : '';
      if (this.finished) box.textContent = `Finished! [${diff_label}] Rings ${rings_done}/${this.ring_centers.length}  |  Score ${this.score}  |  ${elapsed}s`;
      else if (this.crashed) box.textContent = `Crashed [${diff_label}] — Press R. Rings: ${rings_done}/${this.ring_centers.length}  |  Score ${this.score}`;
      else box.textContent = `[${diff_label}] Rings: ${rings_done}/${this.ring_centers.length}  |  Score: ${this.score}  |  ${elapsed}s${wind_label}`;
    });
  }

  reset_glider() {
    //Regenerate course layout based on current difficulty
    this.course_pts   = generate_course_points(22, this.difficulty);
    this.ring_centers = generate_rings_from_course(this.course_pts, 1);
    this.ring_radius  = { easy: 6.0, medium: 4.5, hard: 3.0 }[this.difficulty] ?? 4.5;
    this.wind_zones   = generate_wind_zones(this.course_pts, this.difficulty);
    this.obstacles    = make_obstacles(this.course_pts, this.difficulty);
    this.finish_z     = this.ring_centers[this.ring_centers.length - 1][2] + 30;

    this.glider_pos = vec3(0, 18, -18);
    this.glider_yaw = 0;
    this.glider_pitch = 0;
    this.glider_bank = 0;
    this.glider_velocity = vec3(0, 0, this.base_speed);
    this.prev_glider_pos = this.glider_pos.copy();
    this.score = 0;

    this.missed_rings.clear();
    this.next_ring_index = 0;
    this.crashed = false;
    this.finished = false;
    this.start_time = this.uniforms.animation_time;
    this.in_wind_zone = false;
    this.ring_flash_timer = 0;
    this.ring_flash_center = null;

    this.camera_pos = null;
    this.camera_look = null;
    this.camera_orbit_yaw = 0;
    this.camera_orbit_pitch = 0;
    this.camera_distance = 18;

    //Clear overlay banner so it re-renders on next state change
    if (this._overlay) { this._overlay.innerHTML = ''; this._overlay.style.background = ''; }
    this._last_overlay_state = null;
  }

  //Tiered pine tree
  draw_pine_tree(caller, bp, trunkH, sc) {
    const [bx, by, bz] = [bp[0], bp[1], bp[2]];
    //Trunk
    this.shapes.tree_trunk.draw(caller, this.uniforms,
      Mat4.translation(bx, by + trunkH * 0.5, bz).times(Mat4.scale(0.08 * sc, trunkH * 0.5, 0.08 * sc)),
      this.materials.bark);
    //4 tiers: bottom widest, tip smallest
    const tiers = [
      { y: by + trunkH * 0.42, r: sc * 1.05, h: sc * 1.40 },
      { y: by + trunkH * 0.62, r: sc * 0.82, h: sc * 1.22 },
      { y: by + trunkH * 0.80, r: sc * 0.60, h: sc * 1.05 },
      { y: by + trunkH * 0.96, r: sc * 0.36, h: sc * 0.88 },
    ];
    const mats = [this.materials.foliage_pine, this.materials.foliage_pine_mid,
                  this.materials.foliage_pine, this.materials.foliage_pine_mid];
    for (let k = 0; k < tiers.length; k++) {
      const { y, r, h } = tiers[k];
      this.shapes.pine_cone.draw(caller, this.uniforms,
        Mat4.translation(bx, y, bz)
          .times(Mat4.rotation(-Math.PI / 2, 1, 0, 0))
          .times(Mat4.scale(r, r, h)),
        mats[k]);
    }
  }

  //Lush deciduous tree
  draw_round_tree(caller, bp, trunkH, sc) {
    const [bx, by, bz] = [bp[0], bp[1], bp[2]];
    const top = by + trunkH;
    //Trunk
    this.shapes.tree_trunk.draw(caller, this.uniforms,
      Mat4.translation(bx, by + trunkH * 0.5, bz).times(Mat4.scale(0.13 * sc, trunkH * 0.5, 0.13 * sc)),
      this.materials.bark);
    //Canopy: 5 overlapping spheres
    const blobs = [
      [ 0.00 * sc,  0.95 * sc,  0.00 * sc,  sc * 1.00 ],
      [ 0.62 * sc,  0.75 * sc,  0.18 * sc,  sc * 0.74 ],
      [-0.58 * sc,  0.70 * sc,  0.12 * sc,  sc * 0.70 ],
      [ 0.18 * sc,  1.32 * sc, -0.32 * sc,  sc * 0.60 ],
      [-0.28 * sc,  1.20 * sc,  0.38 * sc,  sc * 0.56 ],
    ];
    for (const [dx, dy, dz, r] of blobs) {
      this.shapes.tree_foliage.draw(caller, this.uniforms,
        Mat4.translation(bx + dx, top + dy, bz + dz).times(Mat4.scale(r, r * 0.87, r)),
        this.materials.foliage);
    }
  }

  //Rope of leaves hanging from island, sways with ambient wind
  draw_leaf_vine(caller, isl_pos, vine, t_ms) {
    const anchor = vine.anchor.plus(isl_pos);
    const len = vine.length;
    const phase = vine.phase ?? 0;
    const thick = vine.thickness ?? 0.15;
    const N = 12;
    const t = t_ms * 0.001;
    const windFreq = 0.9;
    const windAmp = 1.4;
    const vine_mat = (this.textures.grass && this.textures.grass.ready)
      ? this.materials.vine_leaf : this.materials.vine_leaf_fallback;
    const stem_mat = this.materials.vine_stem;

    const pts = [];
    for (let i = 0; i <= N; i++) {
      const frac = i / N;
      const y = -frac * len;
      const swing = (1 - frac) * (1 - frac);
      const swayX = windAmp * Math.sin(t * windFreq + phase) * swing;
      const swayZ = windAmp * 0.7 * Math.sin(t * windFreq * 1.3 + phase + 1.2) * swing;
      pts.push(vec3(anchor[0] + swayX, anchor[1] + y, anchor[2] + swayZ));
    }

    for (let i = 0; i <= N; i++) {
      const p = pts[i];
      const frac = i / N;
      const r = thick * (0.5 + 0.5 * (1 - frac));
      this.shapes.tree_foliage.draw(caller, this.uniforms,
        Mat4.translation(p[0], p[1], p[2]).times(Mat4.scale(r, r * 1.3, r * 0.85)),
        vine_mat);
    }

    for (let i = 0; i < N; i++) {
      const a = pts[i], b = pts[i + 1];
      const mid = vec3((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
      const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
      const segLen = Math.sqrt(dx * dx + dy * dy + dz * dz) / 2;
      const axis = vec3(-dz, 0, dx);
      const axisLen = Math.sqrt(axis[0] ** 2 + axis[2] ** 2);
      let stemT = Mat4.translation(mid[0], mid[1], mid[2]);
      if (axisLen > 0.001) {
        const dirLen = segLen * 2;
        const angle = Math.acos(Math.max(-1, Math.min(1, dy / dirLen)));
        stemT = stemT.times(Mat4.rotation(angle, axis[0] / axisLen, 0, axis[2] / axisLen));
      }
      stemT = stemT.times(Mat4.scale(thick * 0.35, segLen, thick * 0.35));
      this.shapes.tree_trunk.draw(caller, this.uniforms, stemT, stem_mat);
    }
  }

  obstacle_position(obstacle, t_ms) {
    const period = obstacle.period || 8;
    const phase = (t_ms / 1000) * (2 * Math.PI) / period + (obstacle.phase || 0);
    const r = obstacle.radius || 6;
    const c = obstacle.center;
    const seed = (obstacle.seed ?? 0) * 1000;
    const t = t_ms * 0.001;
    const rx = (Math.sin(t * 1.3 + seed) * 0.4 + Math.sin(t * 2.7 + seed * 1.7) * 0.6) * (obstacle.randScale ?? 3);
    const ry = (Math.sin(t * 1.1 + seed * 2) * 0.5 + Math.sin(t * 3.1 + seed * 0.9) * 0.5) * (obstacle.randScale ?? 3);
    const rz = (Math.sin(t * 1.7 + seed * 1.3) * 0.3 + Math.sin(t * 2.3 + seed) * 0.7) * (obstacle.randScale ?? 3);
    return vec3(
      c[0] + r * Math.cos(phase) + rx,
      c[1] + r * 0.32 * Math.sin(phase * 2) + ry,
      c[2] + r * Math.sin(phase) + rz
    );
  }

  render_animation(caller) {
    const dt = (this.uniforms.animation_delta_time || 16) / 1000;
    if (this.start_time === 0) this.start_time = this.uniforms.animation_time;

    if (!this._keys_focus_done && caller.canvas) {
      caller.canvas.tabIndex = 0;
      caller.canvas.addEventListener("click", () => caller.canvas.focus());

      //Mouse controls for camera orbit (drag) and zoom (scroll)
      const mouse_position = (e, rect = caller.canvas.getBoundingClientRect()) =>
        vec(e.clientX - (rect.left + rect.right) / 2, e.clientY - (rect.bottom + rect.top) / 2);
      document.addEventListener("mouseup", () => { this.mouse.anchor = undefined; });
      caller.canvas.addEventListener("mousedown", (e) => {
        e.preventDefault();
        this.mouse.anchor = mouse_position(e);
      });
      caller.canvas.addEventListener("mousemove", (e) => {
        this.mouse.from_center = mouse_position(e);
        if (this.mouse.anchor) {
          const sens = 0.003;
          this.camera_orbit_yaw   -= (this.mouse.from_center[0] - this.mouse.anchor[0]) * sens;
          this.camera_orbit_pitch += (this.mouse.from_center[1] - this.mouse.anchor[1]) * sens;
          this.camera_orbit_pitch = Math.max(-0.7, Math.min(0.7, this.camera_orbit_pitch));
          this.mouse.anchor = this.mouse.from_center;
        }
      });
      caller.canvas.addEventListener("mouseout", () => {
        if (!this.mouse.anchor) this.mouse.from_center.scale_by(0);
      });
      caller.canvas.addEventListener("wheel", (e) => {
        e.preventDefault();
        const zoom = e.deltaY > 0 ? 1.08 : 1 / 1.08;
        this.camera_distance = Math.max(8, Math.min(45, this.camera_distance * zoom));
      }, { passive: false });

      const host = caller.canvas.parentElement;
      if (host) {
        host.style.position = 'relative';
        this._overlay = document.createElement('div');
        this._overlay.style.cssText = [
          'position:absolute', 'inset:0', 'display:flex',
          'align-items:center', 'justify-content:center',
          'pointer-events:none', 'font-family:system-ui,sans-serif',
        ].join(';');
        host.appendChild(this._overlay);
        //Score/difficulty HUD at top
        this._score_hud = document.createElement('div');
        this._score_hud.style.cssText = [
          'position:absolute', 'top:0', 'left:0', 'right:0',
          'padding:12px 20px', 'background:rgba(0,0,0,0.7)',
          'color:#fff', 'font-family:system-ui,sans-serif', 'font-size:18px',
          'font-weight:600', 'text-align:center', 'pointer-events:none',
          'z-index:10', 'box-shadow:0 2px 8px rgba(0,0,0,0.3)',
        ].join(';');
        host.appendChild(this._score_hud);
      }
      this._last_overlay_state = null;
      this._keys_focus_done = true;
    }

    //Update score HUD every frame
    if (this._score_hud) {
      const rings_done = Math.min(this.next_ring_index, this.ring_centers.length) - this.missed_rings.size;
      const diff_label = this.difficulty.toUpperCase();
      this._score_hud.textContent = `Score: ${this.score}  |  Difficulty: ${diff_label}  |  Rings: ${rings_done}/${this.ring_centers.length}`;
    }

    //Update overlay banner whenever game state changes
    if (this._overlay) {
      const elapsed = ((this.uniforms.animation_time - this.start_time) / 1000).toFixed(1);
      const rings = Math.min(this.next_ring_index, this.ring_centers.length) - this.missed_rings.size;
      const total = this.ring_centers.length;
      const diff  = this.difficulty.toUpperCase();
      const state = this.finished ? 'win' : this.crashed ? 'crash' : 'play';
      if (state !== this._last_overlay_state) {
        this._last_overlay_state = state;
        if (state === 'win') {
          const medal = this.difficulty === 'hard' ? '🏆' : this.difficulty === 'medium' ? '🥈' : '🎉';
          const canvasH = caller.canvas ? caller.canvas.clientHeight : 600;
          this._overlay.innerHTML = `
            <div style="position:absolute;top:${canvasH * 0.5}px;left:50%;transform:translate(-50%,-50%);
                        text-align:center;color:#fff;font-family:system-ui,sans-serif;user-select:none;white-space:nowrap;">
              <div style="font-size:60px;font-weight:900;color:#FFD700;letter-spacing:2px;">COURSE COMPLETE ${medal}</div>
              <div style="font-size:22px;color:#eee;margin-top:14px;">
                [${diff}] &bull; ${rings}/${total} rings &bull; ${elapsed}s
              </div>
              <div style="font-size:28px;color:#FFD700;margin-top:10px;font-weight:800;">
                Total Score: ${this.score}
              </div>
              <div style="margin-top:28px;display:flex;gap:16px;justify-content:center;flex-wrap:wrap;">
                ${['Easy — 1', 'Medium — 2', 'Hard — 3'].map((label, i) => {
                  const key = ['easy','medium','hard'][i];
                  const isNext = (i === ['easy','medium','hard'].indexOf(this.difficulty) + 1);
                  return `<div style="background:${isNext ? '#1a6b3a' : 'rgba(255,255,255,0.12)'};
                    color:white;border-radius:10px;padding:12px 22px;font-size:16px;font-weight:600;">
                    ${isNext ? '▶ Try ' : ''}${label}</div>`;
                }).join('')}
              </div>
              <div style="margin-top:18px;font-size:15px;color:#aaa;">Press R to replay &bull; 1/2/3 to pick difficulty</div>
            </div>`;
        } else if (state === 'crash') {
          this._overlay.style.background = 'rgba(0,0,0,0.92)';
          const canvasH = caller.canvas ? caller.canvas.clientHeight : 600;
          this._overlay.innerHTML = `
            <div style="position:absolute;top:${canvasH * 0.5}px;left:50%;transform:translate(-50%,-50%);
                        text-align:center;color:#fff;font-family:system-ui,sans-serif;user-select:none;white-space:nowrap;">
              <div style="font-size:72px;font-weight:900;color:#FF4444;letter-spacing:2px;text-shadow:0 0 40px rgba(255,60,60,0.7);">
                You Crashed!
              </div>
              <div style="font-size:22px;color:#ccc;margin-top:20px;">[${diff}] &bull; ${rings} / ${total} rings &bull; ${elapsed}s</div>
              <div style="margin-top:32px;font-size:18px;color:#aaa;">
                Press <strong style="color:#fff;font-size:20px;">R</strong> to retry
              </div>
              <div style="margin-top:12px;font-size:14px;color:#666;">
                <strong style="color:#888">1</strong> Easy &nbsp;&bull;&nbsp;
                <strong style="color:#888">2</strong> Medium &nbsp;&bull;&nbsp;
                <strong style="color:#888">3</strong> Hard
              </div>
            </div>`;
        } else {
          this._overlay.style.background = '';
          this._overlay.innerHTML = '';
        }
      }
    }

    //Camera: stays behind the glider; orbit angles and distance are mouse-controlled
    //Look target uses only horizontal forward so pitching up doesn't tilt the horizon
    const forward = forward_dir_from_yaw_pitch(this.glider_yaw, this.glider_pitch);
    const fwd_xz = vec3(forward[0], 0, forward[2]);
    const n_xz = Math.sqrt(fwd_xz[0] ** 2 + fwd_xz[2] ** 2);
    const fwd_xz_norm = n_xz > 0.01 ? fwd_xz.times(1 / n_xz) : vec3(0, 0, 1);
    let back_xz = fwd_xz_norm.times(-1);

    //Apply orbit yaw (horizontal orbit around glider)
    const cy = Math.cos(this.camera_orbit_yaw), sy = Math.sin(this.camera_orbit_yaw);
    back_xz = vec3(
      back_xz[0] * cy - back_xz[2] * sy,
      0,
      back_xz[0] * sy + back_xz[2] * cy
    );

    //Base offset
    let offset = vec3(
      back_xz[0] * this.camera_distance,
      this.camera_height,
      back_xz[2] * this.camera_distance
    );
    const right = vec3(0, 1, 0).cross(back_xz);
    const rn = right.norm();
    if (rn > 0.01) {
      const r = right.times(1 / rn);
      offset = Mat4.rotation(this.camera_orbit_pitch, r[0], r[1], r[2]).times(offset.to4(1)).to3();
    }
    const desired_cam_pos = this.glider_pos.plus(offset);
    //Look 7 units ahead on the horizontal plane
    const desired_look = this.glider_pos.plus(fwd_xz_norm.times(7));

    if (!this.camera_pos || !this.camera_look) {
      this.camera_pos = desired_cam_pos;
      this.camera_look = desired_look;
    } else {
      const alpha = 1.0 - Math.exp(-7.0 * dt);
      this.camera_pos = this.camera_pos.times(1 - alpha).plus(desired_cam_pos.times(alpha));
      this.camera_look = this.camera_look.times(1 - alpha).plus(desired_look.times(alpha));
    }

    Shader.assign_camera(Mat4.look_at(this.camera_pos, this.camera_look, vec3(0, 1, 0)), this.uniforms);
    this.uniforms.projection_transform = Mat4.perspective(Math.PI / 4, caller.width / caller.height, 0.5, 700);
    this.uniforms.night_mode = this.night_mode ? 1.0 : 0.0;
    if (this.night_mode) {
      this.uniforms.lights = [
        defs.Phong_Shader.light_source(vec4(45, 95, 70, 1),   color(0.75, 0.82, 0.95, 1), 180000), //cool moon
        defs.Phong_Shader.light_source(vec4(  0, 200,  0, 1), color(0.15, 0.18, 0.35, 1),  40000), //sky fill
        defs.Phong_Shader.light_source(vec4(-90,  30,-70, 1), color(0.25, 0.30, 0.50, 1),  18000), //rim
        defs.Phong_Shader.light_source(vec4( 60,  50, 150, 1), color(0.30, 0.35, 0.55, 1), 28000), //front fill
      ];
    } else {
      this.uniforms.lights = [
        defs.Phong_Shader.light_source(vec4(120, 85, 100, 1),  color(1.00, 0.92, 0.72, 1), 220000), //warm sun
        defs.Phong_Shader.light_source(vec4(  0, 200,  0, 1),  color(0.45, 0.65, 1.00, 1),  50000), //sky fill
        defs.Phong_Shader.light_source(vec4(-90,  30,-70, 1),  color(0.55, 0.65, 0.90, 1),  22000), //rim
        defs.Phong_Shader.light_source(vec4( 60,  50, 150, 1), color(0.70, 0.78, 0.95, 1),  35000), //front fill
      ];
    }

    //Tick ring-flash timer every frame regardless of game state
    if (this.ring_flash_timer > 0) this.ring_flash_timer = Math.max(0, this.ring_flash_timer - dt);

    if (!this.crashed && !this.finished) this.step_physics(dt);

    this.draw_scene(caller);
  }

  step_physics(dt) {
    //Save previous position for ring plane-crossing check
    this.prev_glider_pos = this.glider_pos.copy();

    //Update orientation: positive pitch_input = nose up, positive yaw_input = turn right
    this.glider_pitch += this.pitch_input * this.turn_speed * dt;
    this.glider_yaw += this.yaw_input * this.turn_speed * dt;
    this.glider_pitch = Math.max(-0.65, Math.min(0.65, this.glider_pitch));
    //Gentle auto-level: pitch decays slowly
    if (this.pitch_input === 0) {
      this.glider_pitch *= Math.pow(0.965, dt * 60);
    }

    //Smooth banking/roll
    const target_bank = this.yaw_input * 0.42;
    this.glider_bank += (target_bank - this.glider_bank) * Math.min(1, dt * 4.5);

    const forward = forward_dir_from_yaw_pitch(this.glider_yaw, this.glider_pitch);
    const up = vec3(0, 1, 0);
    const right = up.cross(forward).normalized();
    const lateral_strength = 4.5;

    //Flight dynamics
    let accel = this.gravity.copy();

    //Horizontal-only steering
    const target_speed = this.base_speed + (this.thrust_on ? this.boost_speed : 0);
    const fwd_flat = vec3(forward[0], 0, forward[2]);
    const fwd_flat_len = Math.sqrt(fwd_flat[0] ** 2 + fwd_flat[2] ** 2);
    const fwd_flat_norm = fwd_flat_len > 0.01 ? fwd_flat.times(1 / fwd_flat_len) : vec3(0, 0, 1);
    const desired_horiz = fwd_flat_norm.times(target_speed);
    const vel_horiz = vec3(this.glider_velocity[0], 0, this.glider_velocity[2]);
    accel = accel.plus(desired_horiz.minus(vel_horiz).times(this.steer_strength));

    //Lateral force for turning
    if (this.yaw_input !== 0 && right.norm() > 0.01)
      accel = accel.plus(right.times(this.yaw_input * lateral_strength));

    //Lift: angle-of-attack model
    //Nose up further → climb. Nose down → dive
    const horiz_speed = Math.max(0, this.glider_velocity.dot(fwd_flat_norm));
    const aoa_factor  = Math.max(0, 0.55 + Math.sin(this.glider_pitch) * 2.6);
    const lift_mag    = this.lift_strength * horiz_speed * horiz_speed * aoa_factor;
    accel = accel.plus(vec3(0, lift_mag, 0));

    //Integrate velocity & position
    this.glider_velocity = this.glider_velocity.plus(accel.times(dt));

    //Damping (stable across dt)
    const drag_factor = Math.pow(this.drag, dt * 60);
    this.glider_velocity = this.glider_velocity.times(drag_factor);
    this.glider_pos = this.glider_pos.plus(this.glider_velocity.times(dt));

    //Wind zones: boost along glider heading
    this.in_wind_zone = false;
    for (const zone of this.wind_zones) {
      if (is_inside_wind_zone(this.glider_pos, zone, this.uniforms.animation_time || 0)) {
        this.in_wind_zone = true;

        const forward = forward_dir_from_yaw_pitch(this.glider_yaw, this.glider_pitch);
        const zone_boost = zone.forward_boost ?? 0;
        this.glider_velocity = this.glider_velocity.plus(forward.times(zone_boost * dt));
        this.glider_velocity = this.glider_velocity.plus(vec3(0, 2.0 * dt, 0));
      }
    }

    //Collisions / game rules
    //Path-based obstacle positions
    const t = this.uniforms.animation_time || 0;
    this.obstacle_positions = this.obstacles.map(o => this.obstacle_position(o, t));

    //Collision: glider vs moving obstacles
    for (const obs_pos of this.obstacle_positions) {
      if (sphere_sphere_collision(this.glider_pos, this.glider_radius, obs_pos, this.obstacle_radius)) {
        this.crashed = true;
        return;
      }
    }

    //Collision: glider vs islands
    for (const isl of this.islands) {
      for (const blob of isl.blobs) {
        const blob_center = blob.off.plus(isl.pos);
        const s = blob.scale;
        const blob_radius = Math.max(s[0], s[1], s[2]) / 2;
        if (sphere_sphere_collision(this.glider_pos, this.glider_radius, blob_center, blob_radius)) {
          this.crashed = true;
          return;
        }
      }
    }

    //Ring pass detection (checkpoint order)
    if (this.next_ring_index < this.ring_centers.length) {
      const rc = this.ring_centers[this.next_ring_index];

      const prev_z = this.prev_glider_pos[2] - rc[2];
      const curr_z = this.glider_pos[2] - rc[2];

      if (prev_z < 0 && curr_z >= 0) {
        if (ring_crossed(this.prev_glider_pos, this.glider_pos, rc, this.ring_radius)) {
          this.ring_flash_center = rc;
          this.ring_flash_timer  = this.ring_flash_duration;
          this.score += this.points_per_ring;
        } else {
          this.missed_rings.add(this.next_ring_index);
        }

        this.next_ring_index++;
      }
    }

    //Win condition- passed all rings and reached finish
    if (this.next_ring_index >= this.ring_centers.length && this.glider_pos[2] >= this.finish_z) {
      this.finished = true;
      return;
    }

    //Soft bounds / failure conditions
    if (this.glider_pos[1] < 4) this.crashed = true; //fell below the cloud floor
    if (Math.abs(this.glider_pos[0]) > 90) this.crashed = true; //flew too far out of bounds
  }

  draw_scene(caller) {
    const curr_time = this.uniforms.animation_time || 0;
    const t_ms = curr_time;
    const gl = caller.context;

    //Skybox sphere (follows camera)
    const sky_t = Mat4.translation(
      this.camera_pos[0],
      this.camera_pos[1],
      this.camera_pos[2]
    ).times(Mat4.scale(500, 500, 500));
    this.shapes.sky_sphere.draw(caller, this.uniforms, sky_t, this.materials.sky);

    //Sun / Moon sphere
    {
      const sd = this.night_mode ? vec3(45, 95, 70) : vec3(60, 130, 60);
      const sn = sd.times(1 / sd.norm());
      const sp = this.camera_pos.plus(sn.times(440));
      const sun_t = Mat4.translation(sp[0], sp[1], sp[2]).times(Mat4.scale(this.night_mode ? 14 : 18, this.night_mode ? 14 : 18, this.night_mode ? 14 : 18));
      const sun_mat = this.night_mode ? { ...this.materials.sun_mat, color: color(0.88, 0.92, 1.0, 1) } : this.materials.sun_mat;
      this.shapes.cockpit.draw(caller, this.uniforms, sun_t, sun_mat);
    }

    //Ocean (water plane below, follows glider, faces up)
    const oceanY = -35;
    const oceanSize = 600;
    gl.disable(gl.CULL_FACE);
    for (let dz = -400; dz <= 400; dz += 400) {
      const ocean_t = Mat4.translation(this.glider_pos[0], oceanY, this.glider_pos[2] + dz)
        .times(Mat4.rotation(-Math.PI / 2, 1, 0, 0))
        .times(Mat4.scale(oceanSize, oceanSize, 1));
      this.shapes.sky_quad.draw(caller, this.uniforms, ocean_t, this.materials.ocean);
    }
    gl.enable(gl.CULL_FACE);

    //Clouds (drifting, volumetric multi-blob)
    //Disable culling so clouds render solid from all angles (no hollow look)
    gl.disable(gl.CULL_FACE);
    const cloud_top_mat  = this.night_mode ? { ...this.materials.cloud, color: color(0.15, 0.18, 0.25, 1), ambient: 0.9 } : this.materials.cloud;
    const cloud_base_mat = this.night_mode ? { ...this.materials.cloud, color: color(0.10, 0.12, 0.18, 1), ambient: 0.85 } : { ...this.materials.cloud, color: color(0.88, 0.90, 0.92, 1), ambient: 0.75 };
    const C_BLOBS = [
      // [dx, dy, dz, rel_scale, top?]
      [ 0.00,  0.00,  0.00, 1.00, true ],
      [ 0.62,  0.14,  0.20, 0.76, true ],
      [-0.55,  0.10,  0.18, 0.71, true ],
      [ 0.20,  0.28, -0.42, 0.65, true ],
      [-0.28,  0.22,  0.50, 0.60, true ],
      [ 0.42, -0.10, -0.32, 0.54, false ],  //underside — slightly gray
    ];
    for (const c of this.clouds) {
      const z = c.base[2] + (t_ms / 1000) * c.drift;
      const z_wrapped = ((z + 140) % 240) - 140;
      const wobble = Math.sin((t_ms / 1000) * 0.7 + c.base[0] * 0.03) * 0.8;
      const cx = c.base[0] + wobble, cy = c.base[1], cz = z_wrapped + 80;
      const sc = c.scale;
      for (const [dx, dy, dz, rs, top] of C_BLOBS) {
        const ct = Mat4.translation(cx + dx * sc, cy + dy * sc, cz + dz * sc)
          .times(Mat4.scale(sc * rs, sc * rs * 0.68, sc * rs));
        this.shapes.cloud.draw(caller, this.uniforms, ct, top ? cloud_top_mat : cloud_base_mat);
      }
    }

    //Organic floating islands (blobs + trees)
    const island_mat = (this.textures.grass && this.textures.grass.ready) ? this.materials.island : this.materials.island_fallback;
    const rock_mat   = (this.textures.rock  && this.textures.rock.ready)  ? this.materials.rock   : this.materials.rock_fallback;
    const type_mat   = { grass: island_mat, sand: this.materials.island_sand, rock: rock_mat, dark: this.materials.island_rock_dark };
    for (const isl of this.islands) {
      for (const blob of isl.blobs) {
        const c = blob.off.plus(isl.pos);
        const s = blob.scale;
        const blob_t = Mat4.translation(c[0], c[1], c[2]).times(Mat4.scale(s[0], s[1], s[2]));
        const bmat = type_mat[blob.type] ?? (blob.top ? island_mat : rock_mat);
        this.shapes.island_blob.draw(caller, this.uniforms, blob_t, bmat);
      }
      for (let ti = 0; ti < isl.trees.length; ti++) {
        const tree = isl.trees[ti];
        const base = isl.pos.plus(tree.off);
        if (ti % 2 === 1) {
          this.draw_pine_tree(caller, base, tree.trunkHeight, tree.foliageScale);
        } else {
          this.draw_round_tree(caller, base, tree.trunkHeight, tree.foliageScale);
        }
      }
      for (const vine of (isl.vines || [])) {
        this.draw_leaf_vine(caller, isl.pos, vine, t_ms);
      }
    }
    gl.enable(gl.CULL_FACE);

    //Procedural rings
    for (let i = 0; i < this.ring_centers.length; i++) {
      const rc = this.ring_centers[i];
      const ring_t = Mat4.translation(rc[0], rc[1], rc[2])
        .times(Mat4.rotation(Math.PI / 2, 0, 0, 1))
        .times(Mat4.scale(this.ring_radius, this.ring_radius, 1.5));

    const mat = this.missed_rings.has(i) ? this.materials.ring_missed
              : (i < this.next_ring_index) ? this.materials.ring_passed
              : (i === this.next_ring_index) ? this.materials.ring_next
              : this.materials.ring;

      this.shapes.ring.draw(caller, this.uniforms, ring_t, mat);
    }

    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);
    for (const zone of this.wind_zones) {
      const [hw, hh, hd] = zone.halfSize;
      const zc = wind_zone_center(zone, t_ms);
      //Translucent bounding box (at drifted position)
      const box_t = Mat4.translation(zc[0], zc[1], zc[2])
        .times(Mat4.scale(hw, hh, hd));
      this.shapes.wind_box.draw(caller, this.uniforms, box_t, this.materials.wind);

      //Animated forward-streaming streaks inside the zone
      for (let k = 0; k < 6; k++) {
        const phase = ((t_ms / 1000) * 1.6 + k * (1 / 6)) % 1.0;
        const sz = zc[2] - hd + phase * hd * 2;
        const sx = zc[0] + (k - 2.5) * hw * 0.32;
        const sy = zc[1] + Math.sin(k * 1.3 + t_ms * 0.0009) * hh * 0.45;
        const st = Mat4.translation(sx, sy, sz).times(Mat4.scale(0.08, 0.08, 1.1));
        this.shapes.fuselage.draw(caller, this.uniforms, st, this.materials.wind_streak);
      }
    }
    gl.enable(gl.CULL_FACE);
    gl.depthMask(true);

    //path-animated obstacles
    for (const pos of this.obstacle_positions) {
      const obs_t = Mat4.translation(pos[0], pos[1], pos[2])
        .times(Mat4.scale(this.obstacle_radius, this.obstacle_radius, this.obstacle_radius));
      this.shapes.obstacle.draw(caller, this.uniforms, obs_t, this.materials.obstacle);
    }

    //Ring pass flash animation
    if (this.ring_flash_timer > 0 && this.ring_flash_center) {
      const prog = 1.0 - this.ring_flash_timer / this.ring_flash_duration;
      gl.depthMask(false);
      gl.disable(gl.CULL_FACE);
      //Three expanding concentric rings
      for (let k = 0; k < 3; k++) {
        const kp = Math.min(1, Math.max(0, prog * 1.5 - k * 0.22));
        if (kp <= 0) continue;
        const scale = this.ring_radius * (0.85 + kp * 4.2);
        const alpha = Math.max(0, 1 - kp) * (k === 0 ? 0.95 : 0.65);
        const fc = color(1, 1 - k * 0.18, 0.1 + k * 0.12, alpha);
        const fm = { shader: this.shader, color: fc, ambient: 1, diffusivity: 0, specularity: 0, smoothness: 1 };
        const rc = this.ring_flash_center;
        const ft = Mat4.translation(rc[0], rc[1], rc[2])
          .times(Mat4.rotation(Math.PI / 2, 0, 0, 1))
          .times(Mat4.scale(scale, scale, 0.4));
        this.shapes.ring.draw(caller, this.uniforms, ft, fm);
      }
      //Central bright sphere burst
      const bs = this.ring_radius * 0.75 * Math.max(0, 1 - prog * 1.3);
      if (bs > 0) {
        const ba = Math.max(0, 1 - prog) * 0.92;
        const bm = { shader: this.shader, color: color(1, 0.98, 0.55, ba), ambient: 1, diffusivity: 0, specularity: 0, smoothness: 1 };
        const rc = this.ring_flash_center;
        this.shapes.cockpit.draw(caller, this.uniforms,
          Mat4.translation(rc[0], rc[1], rc[2]).times(Mat4.scale(bs, bs, bs)), bm);
      }
      gl.enable(gl.CULL_FACE);
      gl.depthMask(true);
    }

    //glider model
    const base = Mat4.translation(this.glider_pos[0], this.glider_pos[1], this.glider_pos[2])
      .times(Mat4.rotation(this.glider_yaw, 0, 1, 0))
      .times(Mat4.rotation(this.glider_pitch, 1, 0, 0))
      .times(Mat4.rotation(this.glider_bank, 0, 0, 1));

    const body_mat = this.materials.glider;

    //Forward fuselage pod
    this.shapes.fuselage.draw(caller, this.uniforms,
      base.times(Mat4.translation(0, 0, 0.9)).times(Mat4.scale(0.27, 0.21, 2.0)), body_mat);

    //Tail boom
    this.shapes.fuselage.draw(caller, this.uniforms,
      base.times(Mat4.translation(0, -0.04, -1.5)).times(Mat4.scale(0.12, 0.12, 1.65)), body_mat);

    //Nose cone
    this.shapes.nose_cone.draw(caller, this.uniforms,
      base.times(Mat4.translation(0, 0, 2.92)).times(Mat4.scale(0.27, 0.21, 0.95)), body_mat);

    //Racing stripe along fuselage
    this.shapes.wing.draw(caller, this.uniforms,
      base.times(Mat4.translation(0, -0.03, 0.3)).times(Mat4.scale(0.29, 0.075, 2.55)),
      this.materials.glider_accent);

    //Cockpit canopy
    this.shapes.cockpit.draw(caller, this.uniforms,
      base.times(Mat4.translation(0, 0.26, 0.92)).times(Mat4.scale(0.21, 0.21, 0.72)),
      this.materials.glider_cockpit);

    //Canopy frame
    this.shapes.wing.draw(caller, this.uniforms,
      base.times(Mat4.translation(0, 0.44, 0.92)).times(Mat4.scale(0.22, 0.038, 0.74)),
      this.materials.glider_accent);

    //Wing root fairing (smooth junction between wing and body)
    this.shapes.fuselage.draw(caller, this.uniforms,
      base.times(Mat4.translation(0, 0.05, 0.1)).times(Mat4.scale(0.50, 0.11, 0.60)), body_mat);

    //Right wing
    this.shapes.wing_tri.draw(caller, this.uniforms,
      base.times(Mat4.translation(3.60, 0.14, 0.30))
          .times(Mat4.rotation(0.09, 0, 0, 1))
          .times(Mat4.rotation(Math.PI / 2, 0, 1, 0))
          .times(Mat4.scale(1.02, 0.072, 3.60)),
      this.materials.glider_wing);

    //Left wing
    this.shapes.wing_tri.draw(caller, this.uniforms,
      base.times(Mat4.translation(-3.60, 0.14, 0.30))
          .times(Mat4.rotation(-0.09, 0, 0, 1))
          .times(Mat4.rotation(-Math.PI / 2, 0, 1, 0))
          .times(Mat4.scale(1.02, 0.072, 3.60)),
      this.materials.glider_wing);

    //Winglets 
    for (const sx of [1, -1]) {
      this.shapes.wing.draw(caller, this.uniforms,
        base.times(Mat4.translation(sx * 6.48, 0.32, 0.10))
            .times(Mat4.rotation(sx * 0.18, 0, 0, 1))
            .times(Mat4.scale(0.065, 0.48, 0.18)),
        this.materials.glider_accent);
    }

    //Vertical stabilizer
    this.shapes.wing_tri.draw(caller, this.uniforms,
      base.times(Mat4.translation(0, 0.15, -2.05))
          .times(Mat4.rotation(-Math.PI / 2, 0, 0, 1))
          .times(Mat4.rotation(-0.18, 1, 0, 0))
          .times(Mat4.scale(0.52, 0.068, 0.62)),
      this.materials.glider_wing);

    //Horizontal stabilizer
    this.shapes.wing.draw(caller, this.uniforms,
      base.times(Mat4.translation(0, 0.76, -2.05)).times(Mat4.scale(1.20, 0.058, 0.42)),
      this.materials.glider_wing);
  }

  render_explanation() {
    this.document_region.innerHTML += `
      <p><strong>Sky Island Glider</strong> — Fly a glider through floating islands and clouds, pass rings in order,
      avoid moving obstacles, and adjust for wind zones.</p>
      <p>Uses (1) <em>flight dynamics with external forces</em> (gravity + lift + wind), (2) <em>path-based animation</em> for moving obstacles and clouds,
      (3) <em>collision detection</em> for rings and obstacles, and (4) <em>procedural placement</em> of the course.</p>
    `;
  }
};

export default Sky_Island_Glider;
