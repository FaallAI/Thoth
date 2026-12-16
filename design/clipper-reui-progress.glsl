/** @resolution */
uniform vec2 u_resolution;
/** @time */
uniform float u_time;
void main(){
 float x=gl_FragCoord.x/u_resolution.x;
 float sweep=1.0-smoothstep(0.0,0.13,abs(x-(fract(u_time*0.57)*1.45-0.22)));
 float a=0.22*sweep;
 gl_FragColor=vec4(vec3(0.92,0.83,1.0)*a,a);
}