precision highp float;

/** @resolution */
uniform vec2 u_resolution;

/** @time */
uniform float u_time;

/**
 * @label Color A
 * @color
 * @default #1B1464
 */
uniform vec3 u_colorA;

/**
 * @label Color B
 * @color
 * @default #FF7A3D
 */
uniform vec3 u_colorB;

/**
 * @label Color C
 * @color
 * @default #F4D9C6
 */
uniform vec3 u_colorC;

/**
 * @label Scale
 * @default 1.6
 * @range 0.4, 6
 */
uniform float u_scale;

/**
 * @label Softness
 * @default 0.45
 * @range 0.05, 1
 */
uniform float u_softness;

/**
 * @label Grain
 * @default 0.08
 * @range 0, 0.4
 */
uniform float u_grain;

/**
 * @label Drift
 * @default 0.04
 * @range 0, 0.5
 */
uniform float u_drift;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
             mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}

void main() {
  vec2 uv = gl_FragCoord.xy / u_resolution;
  vec2 p = uv * vec2(u_resolution.x / u_resolution.y, 1.0) * u_scale;
  float t = u_time * u_drift;
  vec2 warp = vec2(noise(p * 0.9 + vec2(t, 3.1)), noise(p * 0.9 + vec2(7.3, -t)));
  float a = noise(p + warp * 1.6 + vec2(0.0, t));
  float b = noise(p * 0.6 - warp * 1.2 + vec2(4.2, 1.7 - t));
  float lo = 0.5 - u_softness * 0.5;
  float hi = 0.5 + u_softness * 0.5;
  vec3 color = mix(u_colorA, u_colorB, smoothstep(lo, hi, a));
  color = mix(color, u_colorC, smoothstep(0.52, 0.52 + u_softness * 0.6, b) * 0.85);
  color += (hash(gl_FragCoord.xy) - 0.5) * u_grain;
  gl_FragColor = vec4(color, 1.0);
}
