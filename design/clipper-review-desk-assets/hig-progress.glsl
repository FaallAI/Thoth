precision mediump float;
/** @resolution */
uniform vec2 u_resolution;
/** @time */
uniform float u_time;
/**
 * @label Animation enabled
 * @default 1
 * @range 0, 1
 */
uniform float u_motion;
void main() {
  vec2 uv = gl_FragCoord.xy / u_resolution;
  float head = fract(u_time * 0.30) * 1.7 - 0.35;
  float pulse = (1.0 - smoothstep(0.02, 0.31, abs(uv.x - head))) * u_motion;
  vec3 color = mix(vec3(0.34, 0.19, 0.67), vec3(0.61, 0.39, 0.91), pulse * 0.56);
  gl_FragColor = vec4(color, 1.0);
}