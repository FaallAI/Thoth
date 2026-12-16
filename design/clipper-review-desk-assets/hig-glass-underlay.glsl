precision mediump float;
/** @resolution */
uniform vec2 u_resolution;
/** @label Page color
 * @color
 * @default #F7F8FA
 */
uniform vec3 u_page;
/** @label Glass underlay
 * @color
 * @default #CBC1ED
 */
uniform vec3 u_violet;
/** @label Secondary underlay
 * @color
 * @default #D4CDEA
 */
uniform vec3 u_lavender;
/** @label Compact composition
 * @default 0
 * @range 0, 1
 */
uniform float u_compact;
/** @label Champagne reflection
 * @color
 * @default #E4C998
 */
uniform vec3 u_champagne;
void main() {
  vec2 uv = gl_FragCoord.xy / u_resolution;
  vec2 p = vec2(gl_FragCoord.x, u_resolution.y - gl_FragCoord.y);
  float sidebar = 1.0 - smoothstep(130.0, 261.0, p.x);
  float header = 1.0 - smoothstep(20.0, 124.0, p.y);
  float bottom = smoothstep(0.0, 1.0, clamp((p.y - u_resolution.y + 146.0) / 146.0, 0.0, 1.0));
  float light = mix(max(sidebar * 0.60, header * 0.65), bottom * 0.83, u_compact);
  float hue = mix(0.25 + 0.52 * p.y / u_resolution.y, smoothstep(0.23, 0.88, uv.x), u_compact);
  vec3 field = mix(u_violet, u_lavender, hue);
  vec3 color = mix(u_page, field, light);
  vec2 logo = (p - vec2(42.0, 30.0)) / vec2(124.0, 111.0);
  vec2 profile = (p - vec2(57.0, u_resolution.y - 32.0)) / vec2(145.0, 124.0);
  vec2 compactProfile = (p - vec2(u_resolution.x - 31.0, 25.0)) / vec2(96.0, 75.0);
  float desktopTint = 0.26 * exp(-dot(logo, logo)) + 0.19 * exp(-dot(profile, profile));
  float compactTint = 0.17 * exp(-dot(compactProfile, compactProfile));
  color = mix(color, u_champagne, mix(desktopTint, compactTint, u_compact));
  gl_FragColor = vec4(color, 1.0);
}