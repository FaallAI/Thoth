precision mediump float;
/** @resolution */
uniform vec2 u_resolution;
/** @time */
uniform float u_time;
void main() {
  vec2 uv = gl_FragCoord.xy / u_resolution;
  float head = fract(u_time * 0.45) * 1.4 - 0.20;
  float wave = 1.0 - smoothstep(0.0, 0.23, abs(uv.x - head));
  vec3 color = mix(vec3(0.20,0.44,0.67),vec3(0.63,0.97,0.90),wave);
  gl_FragColor = vec4(color, 1.0);
}