precision highp float;
/** @resolution */
uniform vec2 u_resolution;
/** @sdf */
uniform sampler2D u_shape;
/** @backdrop @mipmap */
uniform sampler2D u_backdrop;
/** @label Tint
 * @color
 * @default #DFE9F472
 */
uniform vec4 u_tint;
/** @label Bevel width
 * @default 18
 * @range 2, 44
 */
uniform float u_bevel;
/** @label Refraction
 * @default 31
 * @range 0, 70
 */
uniform float u_depth;
/** @label Frost radius
 * @default 7
 * @range 0, 23
 */
uniform float u_frost;
/** @label Edge highlights
 * @default 0.7
 * @range 0, 1.5
 */
uniform float u_sheen;
void main() {
  vec2 uv = gl_FragCoord.xy / u_resolution;
  vec4 field = texture2D(u_shape, uv);
  float d = max(0.0, field.r);
  vec2 inward = field.gb / max(length(field.gb), 0.0001);
  float edge = 1.0 - smoothstep(0.0, max(1.0, u_bevel), d);
  float tilt = edge * edge;
  vec2 offset = inward * u_depth * tilt / u_resolution;
  vec2 q = uv + offset;
  vec3 back = texture2D(u_backdrop, q).rgb * 0.24;
  for (int i = 0; i < 8; ++i) {
    float phase = float(i) * 0.785398;
    float r = (mod(float(i), 2.0) * 0.28 + 0.72) * u_frost;
    vec2 sampleOffset = vec2(cos(phase), sin(phase)) * r / u_resolution;
    back += texture2D(u_backdrop, q + sampleOffset).rgb * 0.095;
  }
  vec3 color = mix(back, u_tint.rgb, u_tint.a);
  vec2 normal = -inward;
  float top = pow(max(0.0, dot(normal, normalize(vec2(-0.32, 0.95)))), 1.35);
  float bottom = pow(max(0.0, dot(normal, normalize(vec2(0.48, -0.87)))), 2.0);
  float edgeLine = exp(-pow((d - 1.0) / 0.78, 2.0));
  float shoulder = exp(-d / 6.5);
  float innerLine = exp(-pow((d - 3.7) / 1.45, 2.0));
  float sheen = (0.15 + 0.74 * top + 0.32 * bottom) * edgeLine;
  sheen += shoulder * (0.13 * top + 0.09 * bottom);
  color *= 1.0 - innerLine * (0.06 + 0.17 * bottom);
  color = mix(color, vec3(1.0, 0.998, 0.985), clamp(u_sheen * sheen, 0.0, 0.95));
  gl_FragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
}