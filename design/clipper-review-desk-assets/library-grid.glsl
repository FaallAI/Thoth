precision mediump float;
/** @resolution */
uniform vec2 u_resolution;
/** @time */
uniform float u_time;
void main() {
  vec2 p = gl_FragCoord.xy;
  vec2 uv = p / u_resolution;
  vec2 cell = min(mod(p, 32.0), 32.0 - mod(p, 32.0));
  float lattice = 1.0 - smoothstep(0.0, 1.4, min(cell.x, cell.y));
  float dist = length((uv - vec2(0.51,0.51)) * vec2(1.0,0.85));
  float mask = 1.0 - smoothstep(0.18, 0.60, dist);
  float head = fract(u_time * 0.14) * 1.6 - 0.30;
  float sweep = 1.0 - smoothstep(0.0,0.28,abs(uv.x + uv.y * 0.21 - head));
  vec3 base = mix(vec3(0.05,0.09,0.15), vec3(0.07,0.15,0.22), mask);
  gl_FragColor = vec4(base + vec3(0.20,0.52,0.57) * lattice * mask * (0.13 + sweep * 0.48), 1.0);
}