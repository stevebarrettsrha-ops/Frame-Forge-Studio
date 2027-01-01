// The compositor. WebGL2, premultiplied alpha, v = 0 is the top. Used by the live preview and by export workers.
import { clamp, end, resolve, animAt, rgb, getProp, setProp } from './model.js';
import { FX, TR, LIB, BLENDS } from './effects.js';
import { mk, drawText, textMetrics, textMargin, drawShape, drawViz, vizSize } from './draw2d.js';

const VS = `#version 300 es
out vec2 uv;uniform float flip;void main(){vec2 p=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.);uv=p*.5+.5;gl_Position=vec4(p.x,p.y*flip,0.,1.);}`;
const HEAD = `#version 300 es
precision highp float;precision highp int;precision highp sampler3D;in vec2 uv;out vec4 o;`;

const BASE = HEAD + LIB + `
uniform sampler2D T,U,V,CV;uniform sampler3D LUT;uniform int yuv,useCv;uniform float lutMix,lutN;
uniform vec4 box;uniform vec4 crop;uniform vec2 flipv;uniform vec3 inner;uniform vec2 px;uniform vec2 sz;
uniform float A[20];uniform vec3 lift,gam,gain;
uniform int mk_;uniform vec4 mr;uniform vec4 mp;uniform vec2 sh;
vec4 smp(vec2 q){if(yuv==1){float y=(texture(T,q).r-.0627)*1.1644;float u=texture(U,q).r-.502,v=texture(V,q).r-.502;return vec4(clamp(vec3(y+1.7927*v,y-.2132*u-.5329*v,y+2.1124*u),0.,1.),1.);}return texture(T,q);}
float sdf(vec2 p,vec2 b){p=rot(p,-mp.x);
 if(mk_==1)return length(p)-min(b.x,b.y);if(mk_==2){float r=mp.z*min(b.x,b.y);vec2 q=abs(p)-b+r;return length(max(q,0.))+min(max(q.x,q.y),0.)-r;}
 if(mk_==3){float k=length(p/b);return (k-1.)*min(b.x,b.y);}if(mk_==4){vec2 q=abs(p)/b;return (q.x+q.y-1.)*min(b.x,b.y)*.707;}
 if(mk_==5)return p.y;if(mk_==6)return abs(p.y)-b.y;
 if(mk_==7){float an=atan(p.x,-p.y),k=.628318,r=length(p);float m=abs(mod(an+k,2.*k)-k)/k;return r-min(b.x,b.y)*mix(1.,.5,m)*(1.+.12*sin(m*3.14159)*-1.);}
 if(mk_==8){vec2 q=p/min(b.x,b.y)*vec2(1.,-1.)*.62+vec2(0.,.52);q.x=abs(q.x);float d=q.x+q.y>1.?length(q-vec2(.25,.75))-.35355:sqrt(min(dot(q-vec2(0.,1.),q-vec2(0.,1.)),dot(q-.5*max(q.x+q.y,0.),q-.5*max(q.x+q.y,0.))))*sign(q.x-q.y);return d*min(b.x,b.y)/.62;}
 if(mk_==9){vec2 q=abs(p);return max(q.x*.866+q.y*.5,q.y)-min(b.x,b.y)*.866;}return -1e5;}
void main(){
 vec2 q=(uv-box.xy)/box.zw;vec2 e=px/box.zw;
 vec2 z=(q-.5)/inner.x+.5-inner.yz;vec2 w=mix(z,1.-z,flipv);vec2 src=crop.xy+clamp(w,0.,1.)*crop.zw;
 vec4 c=smp(src);float al=c.a;vec3 r=al>0.?c.rgb/al:vec3(0);
#ifdef PLAIN
 vec2 e0=step(vec2(0.),q)*step(q,vec2(1.));o=vec4(clamp(r,0.,1.),1.)*al*e0.x*e0.y;return;
#endif
 if(A[10]>.001){vec2 d=crop.zw*e*1.2;vec3 b=(smp(src+vec2(d.x,0.)).rgb+smp(src-vec2(d.x,0.)).rgb+smp(src+vec2(0.,d.y)).rgb+smp(src-vec2(0.,d.y)).rgb)*.25;r+=(r-b/max(al,.001))*A[10]*1.6;}
 if(A[18]>.001||A[18]<-.001){vec3 b=vec3(0);float j=fract(52.98*fract(dot(gl_FragCoord.xy,vec2(.0671,.00584))))*6.283;for(int i=0;i<40;i++){float f=float(i);b+=smp(src+sqrt((f+.5)/40.)*vec2(cos(f*2.39996+j),sin(f*2.39996+j))*crop.zw*e*34.).rgb;}float d=lum(r)-lum(b/40.);r+=d*A[18]*.9;}
 r=clamp(r,0.,1.);
 r*=exp2(A[11])*A[0];
 r=r*(1.+vec3(.25,0.,-.25)*A[4])+vec3(.06,-.06,.06)*A[12];
 float L=lum(clamp(r,0.,1.));
 r+=A[13]*.45*smoothstep(.35,1.,L)*(1.-L*.35)+A[14]*.45*(1.-smoothstep(0.,.6,L))*(L+.12);r+=A[15]*.25*smoothstep(.6,1.,L)+A[16]*.2*(1.-smoothstep(0.,.35,L));
 r=(r-.5)*A[1]+.5;
 r=pow(max(r*gain+lift*(1.-r),0.),1./max(gam,vec3(.05)));
 float g=lum(r);r=mix(vec3(g),r,A[2]);float mx=max(r.r,max(r.g,r.b)),mn=min(r.r,min(r.g,r.b));r=mix(vec3(lum(r)),r,1.+A[17]*(1.-clamp(mx-mn,0.,1.)));
 if(A[3]!=0.)r=hue(r,A[3]);
 if(A[5]>0.)r=mix(r,vec3(dot(r,vec3(.393,.769,.189)),dot(r,vec3(.349,.686,.168)),dot(r,vec3(.272,.534,.131))),A[5]);
 r=mix(r,vec3(lum(r)),A[6]);if(A[7]>.5)r=1.-r;r=clamp(r,0.,1.);r=mix(r,r*.78+.14,A[19]);
 if(useCv==1){r=vec3(texture(CV,vec2(r.r*.9961+.00195,.5)).r,texture(CV,vec2(r.g*.9961+.00195,.5)).g,texture(CV,vec2(r.b*.9961+.00195,.5)).b);}
 if(lutMix>0.)r=mix(r,texture(LUT,r*(lutN-1.)/lutN+.5/lutN).rgb,lutMix);
 if(A[9]>0.){vec2 d=(q-.5)*1.4142;r*=1.-A[9]*smoothstep(.35,1.05,length(d));}
 float m=1.;if(mk_>0){float f=max(mp.y,.75);float d=sdf((q-.5)*sz-mr.xy,mr.zw);m=mk_==5?smoothstep(f,-f,d):smoothstep(f*.5,-f*.5,d);if(mp.w>.5)m=1.-m;}
 vec2 ed=smoothstep(vec2(0.),e,q)*smoothstep(vec2(0.),e,1.-q);if(sh.x<.5){ed=step(vec2(0.),q)*step(q,vec2(1.));}
 o=vec4(r,1.)*al*m*ed.x*ed.y;}`;

const COMP = HEAD + LIB + `
uniform sampler2D L,D,M;uniform mat3 H[12];uniform int nH,mode,matte;uniform float op;uniform vec4 clipv;uniform vec2 size;uniform vec4 pad;
vec3 sl(vec3 c,float l){float d=l-lum(c);c+=d;float g=lum(c),n=min(c.r,min(c.g,c.b)),x=max(c.r,max(c.g,c.b));if(n<0.)c=g+(c-g)*g/(g-n);if(x>1.)c=g+(c-g)*(1.-g)/(x-g);return c;}
float sat(vec3 c){return max(c.r,max(c.g,c.b))-min(c.r,min(c.g,c.b));}
vec3 ss(vec3 c,float s){float n=min(c.r,min(c.g,c.b)),x=max(c.r,max(c.g,c.b));return x>n?(c-n)/(x-n)*s:vec3(0);}
vec3 bl(vec3 b,vec3 s){
 if(mode==1)return b*s;if(mode==2)return 1.-(1.-b)*(1.-s);if(mode==3)return mix(2.*b*s,1.-2.*(1.-b)*(1.-s),step(.5,b));if(mode==4)return mix(b-(1.-2.*s)*b*(1.-b),b+(2.*s-1.)*(sqrt(b)-b),step(.5,s));
 if(mode==5)return mix(2.*b*s,1.-2.*(1.-b)*(1.-s),step(.5,s));if(mode==6)return max(b,s);if(mode==7)return min(b,s);if(mode==8)return min(b/max(1.-s,.001),1.);if(mode==9)return 1.-min((1.-b)/max(s,.001),1.);
 if(mode==10)return max(b+s-1.,0.);if(mode==11)return min(b+s,1.);if(mode==12)return max(b-s,0.);if(mode==13)return abs(b-s);if(mode==14)return b+s-2.*b*s;if(mode==15)return min(b/max(s,.001),1.);
 if(mode==16)return sl(ss(s,sat(b)),lum(b));if(mode==17)return sl(ss(b,sat(s)),lum(b));if(mode==18)return sl(s,lum(b));if(mode==19)return sl(b,lum(s));return s;}
void main(){vec2 P=uv*size;vec4 c=vec4(0);
#ifdef FAST
 vec3 q0=H[0]*vec3(P,1.);if(q0.z<=0.)discard;vec2 w0=q0.xy/q0.z;if(any(lessThan(w0,vec2(0)))||any(greaterThan(w0,vec2(1))))discard;o=texture(L,w0)*op;return;
#endif
 for(int i=0;i<nH;i++){vec3 q=H[i]*vec3(P,1.);if(q.z<=0.)continue;vec2 w=q.xy/q.z;vec2 r=(w-pad.xy)/pad.zw;if(r.x<clipv.x||r.x>clipv.y)continue;if(clipv.z>=0.&&length((r-.5)*2.)>clipv.z*1.4143)continue;if(any(lessThan(w,vec2(0)))||any(greaterThan(w,vec2(1))))continue;c+=texture(L,w);}
 c=c/float(nH)*op;
 if(matte>0){vec4 m=texture(M,uv);float k=matte<3?m.a:lum(m.rgb);c*=(matte==2||matte==4)?1.-k:k;}
 if(mode==0){o=c;return;}
 vec4 b=texture(D,uv);vec3 cb=b.a>0.?b.rgb/b.a:vec3(0),cs=c.a>0.?c.rgb/c.a:vec3(0);
 vec3 r=mix(cs,clamp(bl(cb,cs),0.,1.),b.a);o=vec4(r*c.a+b.rgb*(1.-c.a),c.a+b.a*(1.-c.a));}`;
const COPY = HEAD + `uniform sampler2D T;uniform vec4 tint;void main(){o=texture(T,uv)*tint;}`;
const FILL = HEAD + `uniform vec4 c;void main(){o=c;}`;
// packs the picture as planar 4:2:0 (BT.709, video range) into RGBA texels, ready for FFmpeg
const PACK = HEAD + `uniform sampler2D T;uniform vec2 sz;
float Y(vec2 p){vec3 c=texelFetch(T,ivec2(p),0).rgb;return .0627+.8588*dot(c,vec3(.2126,.7152,.0722));}
vec2 UV(vec2 p){vec3 c=texture(T,(p*2.+1.)/sz).rgb;return .502+.8784*vec2(dot(c,vec3(-.1146,-.3854,.5)),dot(c,vec3(.5,-.4542,-.0458)));}
void main(){vec2 f=floor(gl_FragCoord.xy);if(f.y<sz.y){float x=f.x*4.;o=vec4(Y(vec2(x,f.y)),Y(vec2(x+1.,f.y)),Y(vec2(x+2.,f.y)),Y(vec2(x+3.,f.y)));}
 else{float y=f.y-sz.y;bool v=y>=sz.y*.25;if(v)y-=sz.y*.25;float hw=sz.x*.5;float i=y*sz.x+f.x*4.;vec4 r;for(int k=0;k<4;k++){float j=i+float(k);vec2 q=vec2(mod(j,hw),floor(j/hw));vec2 u=UV(q);r[k]=v?u.y:u.x;}o=r;}}`;

const FXLIB = LIB + `
uniform sampler2D T;uniform vec2 R,dir;uniform float S,t;
vec4 s(vec2 q){
#if EDGE==1
 vec2 e=step(vec2(0.),q)*step(q,vec2(1.));return texture(T,q)*e.x*e.y;
#elif EDGE==2
 return texture(T,1.-abs(1.-mod(q,2.)));
#else
 return texture(T,clamp(q,.5/R,1.-.5/R));
#endif
}
vec4 gauss(vec2 q,vec2 r){float m=length(r);if(m<.3)return s(q);vec4 c=vec4(0);float w=0.;float n=min(24.,ceil(m));for(float i=-n;i<=n;i++){float k=exp(-4.5*i*i/(n*n));c+=s(q+r*i/n/R)*k;w+=k;}return c/w;}
float edge(vec2 q,float w){vec2 d=w/R;float a=lum(s(q+d*vec2(-1,-1)).rgb),b=lum(s(q+d*vec2(0,-1)).rgb),c=lum(s(q+d*vec2(1,-1)).rgb),e=lum(s(q+d*vec2(-1,0)).rgb),f=lum(s(q+d*vec2(1,0)).rgb),g=lum(s(q+d*vec2(-1,1)).rgb),h=lum(s(q+d*vec2(0,1)).rgb),i=lum(s(q+d*vec2(1,1)).rgb);return length(vec2(c+2.*f+i-a-2.*e-g,g+2.*h+i-a-2.*b-c));}
vec4 kuwa(vec2 q,float r){vec4 best=vec4(0);float bv=1e9;for(int k=0;k<4;k++){vec2 sg=vec2(k%2==0?-1.:1.,k<2?-1.:1.);vec4 m=vec4(0);vec3 v=vec3(0);for(int i=0;i<4;i++)for(int j=0;j<4;j++){vec4 c=s(q+sg*vec2(i,j)*r/3./R);m+=c;v+=c.rgb*c.rgb;}m/=16.;v=abs(v/16.-m.rgb*m.rgb);float x=v.r+v.g+v.b;if(x<bv){bv=x;best=m;}}return best;}
`;
const CLIP = new Set(['camera', 'skew', 'split', 'bulge', 'fisheye', 'twirl', 'shadow', 'outline']), MIRROR = new Set(['wave', 'ripple', 'haze', 'displace', 'shake', 'spinblur', 'zoomblur', 'beat', 'glitch', 'vhs', 'badtv', 'rgbsplit']);
export const MASK_IDS = { none: 0, circle: 1, rounded: 2, ellipse: 3, diamond: 4, linear: 5, band: 6, star: 7, heart: 8, hexagon: 9 };
export const MASKS = [['none', 'None'], ['circle', 'Circle'], ['rounded', 'Rounded'], ['ellipse', 'Oval'], ['diamond', 'Diamond'], ['hexagon', 'Hexagon'], ['star', 'Star'], ['heart', 'Heart'], ['linear', 'Split'], ['band', 'Band']];

// 3x3 helpers, row-major
export const mul = (a, b) => { const r = new Array(9); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j]; return r; };
export const inv = m => { const [a, b, c, d, e, f, g, h, i] = m, A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, D = a * A + b * B + c * C || 1e-9; return [A / D, (c * h - b * i) / D, (b * f - c * e) / D, B / D, (a * i - c * g) / D, (c * d - a * f) / D, C / D, (b * g - a * h) / D, (a * e - b * d) / D]; };
const TT = (x, y) => [1, 0, x, 0, 1, y, 0, 0, 1], SC = (x, y = x) => [x, 0, 0, 0, y, 0, 0, 0, 1], RO = d => { const a = d * Math.PI / 180, c = Math.cos(a), s = Math.sin(a); return [c, -s, 0, s, c, 0, 0, 0, 1]; };
export const applyM = (m, x, y) => { const w = m[6] * x + m[7] * y + m[8]; return [(m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w]; };

export const cropOf = c => { const k = c.crop || {}; return ['l', 't', 'r', 'b'].map(x => clamp(+k[x] || 0, 0, .49)); };
// unscaled size of an element in project units
export function baseSize(c, env, l = null) {
  const { W, H } = env;
  if (c.type === 'text') { const m = textMetrics(c, l); return [m.w, m.h]; }
  if (c.type === 'shape') return [c.w * (c.sx || 1), c.h * (c.sy || 1)];
  if (c.type === 'viz') return vizSize(c, env);
  if (c.type === 'adjust') return [W, H];
  let mw = W, mh = H; const m = env.media[c.mediaId];
  if (m?.width && c.type !== 'color') { const [a, t, r, b] = cropOf(c); mw = m.width * (1 - a - r); mh = m.height * (1 - t - b); }
  if (c.fit === 'stretch') { mw = W; mh = H; } else { const k = c.fit === 'cover' ? Math.max(W / mw, H / mh) : Math.min(W / mw, H / mh); mw *= k; mh *= k; }
  return [mw * (c.sx || 1), mh * (c.sy || 1)];
}
// element plane (centred, project units) -> frame (project units, origin top-left)
export function matrixOf(r, A, env, gc, resolveParent) {
  const { W, H } = env, x = (r.x || 0), y = (r.y || 0), ax = r.ax || 0, ay = r.ay || 0, s = r.scale ?? 1;
  const g = gc || { x, y };
  let m = mul(TT(W / 2 + x + ax + A.dx, H / 2 + y + ay + A.dy), RO((r.rot || 0) + A.rot));
  if (gc && (A.z !== 1 || A.rot)) { // grouped: animate round the group's centre
    m = mul(mul(mul(TT(W / 2 + g.x + A.dx, H / 2 + g.y + A.dy), RO(A.rot)), SC(A.z)), mul(TT(x + ax - g.x, y + ay - g.y), RO(r.rot || 0)));
  } else m = mul(m, SC(A.z));
  const rx = ((r.rotX || 0) + A.rx) * Math.PI / 180, ry = ((r.rotY || 0) + A.ry) * Math.PI / 180;
  if (rx || ry) { const f = 1.6 * Math.max(W, H), cx = Math.cos(rx), sx = Math.sin(rx), cy = Math.cos(ry), sy = Math.sin(ry); m = mul(m, [cy, sx * sy, 0, 0, cx, 0, sy / f, -sx * cy / f, 1]); }
  m = mul(m, mul(SC(s * A.zx, s * A.zy), TT(-ax, -ay)));
  if (r.parent && resolveParent) { const D = resolveParent(r.parent, r.parentRest); if (D) m = mul(mul(TT(W / 2, H / 2), mul(D, TT(-W / 2, -H / 2))), m); }
  return m;
}
export const aff = o => mul(mul(TT(o.x || 0, o.y || 0), RO(o.rot || 0)), SC(o.scale ?? 1));

export function groupCentres(p, env) {
  const g = {};
  for (const c of p.clips) if (c.groupId && c.type !== 'audio') {
    const [w, h] = baseSize(c, env), s = c.scale ?? 1, a = (c.rot || 0) * Math.PI / 180, W = (Math.abs(w * Math.cos(a)) + Math.abs(h * Math.sin(a))) * s / 2, H = (Math.abs(w * Math.sin(a)) + Math.abs(h * Math.cos(a))) * s / 2, b = g[c.groupId] ||= [1e9, 1e9, -1e9, -1e9];
    b[0] = Math.min(b[0], c.x - W); b[1] = Math.min(b[1], c.y - H); b[2] = Math.max(b[2], c.x + W); b[3] = Math.max(b[3], c.y + H);
  }
  for (const k in g) { const b = g[k]; g[k] = { x: (b[0] + b[2]) / 2, y: (b[1] + b[3]) / 2 }; }
  return g;
}

const TEXT_KEYS = ['text', 'font', 'size', 'color', 'bold', 'italic', 'align', 'stroke', 'strokeW', 'stroke2', 'stroke2W', 'shadow', 'shadowC', 'glow', 'bgOn', 'bg', 'bgOpacity', 'bgR', 'bgPad', 'bgLines', 'lineH', 'letter', 'gradOn', 'color2', 'gradAng', 'hollow', 'underline', 'upper', 'curve', 'wrap'];
const SHAPE_KEYS = ['shape', 'w', 'h', 'sx', 'sy', 'color', 'color2', 'gradOn', 'gradAng', 'stroke', 'strokeW', 'fillOn', 'radius', 'points', 'inner', 'trim', 'dash'];
const ADJK = ['brightness', 'contrast', 'saturation', 'hue', 'temp', 'sepia', 'gray', 'invert', 'blur', 'vignette', 'sharpen', 'exposure', 'tint', 'highlights', 'shadows', 'whites', 'blacks', 'vibrance', 'clarity', 'fade'];
const WHITE3 = [1, 1, 1], ZERO3 = [0, 0, 0];

export class Engine {
  constructor(canvas) {
    this.cv = canvas;
    const gl = this.gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, premultipliedAlpha: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
    if (!gl) throw new Error('This browser has no WebGL2. Use an up-to-date Edge, Chrome or Firefox.');
    this.progs = {}; this.free = new Map(); this.used = []; this.texts = new Map(); this.dyn = new Map(); this.lutTex = new Map(); this.cvTex = new Map(); this.fb = gl.createFramebuffer();
    gl.bindVertexArray(gl.createVertexArray()); gl.disable(gl.DEPTH_TEST); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.pixelStorei(gl.PACK_ALIGNMENT, 1);
    this.maxT = Math.min(8192, gl.getParameter(gl.MAX_TEXTURE_SIZE));
    this.blank = this.tex(); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    this.blank3 = gl.createTexture(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_3D, this.blank3); gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, 1, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_3D, k, gl.LINEAR);
  }
  size(w, h) { this.w = w; this.h = h; if (this.cv.width !== w || this.cv.height !== h) { this.cv.width = w; this.cv.height = h; } }
  tex(filter) { const gl = this.gl, t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t); filter ||= gl.LINEAR; gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); return t; }
  prog(key, src) {
    let p = this.progs[key]; if (p) return p;
    const gl = this.gl, sh = (t, s) => { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(`Shader ${key}: ${gl.getShaderInfoLog(x)}`); return x; };
    const P = gl.createProgram(); gl.attachShader(P, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(P, sh(gl.FRAGMENT_SHADER, typeof src === 'function' ? src() : src)); gl.linkProgram(P);
    if (!gl.getProgramParameter(P, gl.LINK_STATUS)) throw new Error(`Shader ${key}: ${gl.getProgramInfoLog(P)}`);
    const u = {}; for (let i = 0, n = gl.getProgramParameter(P, gl.ACTIVE_UNIFORMS); i < n; i++) { const a = gl.getActiveUniform(P, i), nm = a.name.replace('[0]', ''); u[nm] = { l: gl.getUniformLocation(P, a.name), t: a.type, n: a.size }; }
    return this.progs[key] = { P, u };
  }
  // draw a full pass:  uniforms are numbers, arrays, or {tex}
  pass(p, dst, uni, o = {}) {
    const gl = this.gl; gl.useProgram(p.P); let unit = 0;
    if (dst) { gl.bindFramebuffer(gl.FRAMEBUFFER, this.fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, dst.t, 0); gl.viewport(0, 0, dst.w, dst.h); } else { gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, this.cv.width, this.cv.height); }
    if (o.clear) { gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); }
    if (o.blend) { gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); } else gl.disable(gl.BLEND);
    gl.uniform1f(p.u.flip.l, dst ? 1 : -1);
    for (const k in p.u) {
      const u = p.u[k], v = uni[k]; if (k === 'flip' || (v === undefined && u.t !== gl.SAMPLER_2D && u.t !== gl.SAMPLER_3D)) continue;
      switch (u.t) {
        case gl.SAMPLER_2D: gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, v || this.blank); gl.uniform1i(u.l, unit++); break;
        case gl.SAMPLER_3D: gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_3D, v || this.blank3); gl.uniform1i(u.l, unit++); break;
        case gl.INT: gl.uniform1i(u.l, v); break; case gl.FLOAT: u.n > 1 ? gl.uniform1fv(u.l, v) : gl.uniform1f(u.l, v); break;
        case gl.FLOAT_VEC2: gl.uniform2fv(u.l, v); break; case gl.FLOAT_VEC3: gl.uniform3fv(u.l, v); break; case gl.FLOAT_VEC4: gl.uniform4fv(u.l, v); break; case gl.FLOAT_MAT3: gl.uniformMatrix3fv(u.l, true, v); break;
      }
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  target(w, h) {
    w = clamp(Math.round(w), 2, this.maxT); h = clamp(Math.round(h), 2, this.maxT);
    const key = w * 10000 + h, l = this.free.get(key); let r = l?.pop();
    if (!r) { const gl = this.gl; r = { t: this.tex(), w, h, key }; gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); }
    r.f = this.frame; this.used.push(r); return r;
  }
  done(r) { const i = this.used.indexOf(r); if (i >= 0) this.used.splice(i, 1); let l = this.free.get(r.key); if (!l) this.free.set(r.key, l = []); l.push(r); }
  endFrame() { for (const r of [...this.used]) this.done(r); if (this.frame % 60 === 0) for (const [k, l] of this.free) { this.free.set(k, l.filter(r => this.frame - r.f < 90 || (this.gl.deleteTexture(r.t), false))); if (!this.free.get(k).length) this.free.delete(k); } }
  clear(dst, c) { const gl = this.gl; gl.bindFramebuffer(gl.FRAMEBUFFER, this.fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, dst.t, 0); gl.clearColor(...c); gl.clear(gl.COLOR_BUFFER_BIT); }

  // 2D canvas -> texture. Static content is cached by key, moving content reuses one canvas per clip.
  canvasTex(id, key, w, h, paint) {
    const gl = this.gl;
    if (key) { const hit = this.texts.get(key); if (hit) { this.texts.delete(key); this.texts.set(key, hit); return hit; } }
    let d = key ? null : this.dyn.get(id);
    w = clamp(Math.ceil(w), 2, this.maxT); h = clamp(Math.ceil(h), 2, this.maxT);
    if (!d) d = { c: mk(w, h), t: this.tex(), w: 0, h: 0 };
    if (d.c.width !== w || d.c.height !== h) { d.c.width = w; d.c.height = h; }
    d.g ||= d.c.getContext('2d'); d.g.setTransform(1, 0, 0, 1, 0, 0); d.g.globalAlpha = 1; d.g.globalCompositeOperation = 'source-over'; d.g.clearRect(0, 0, w, h); d.g.save(); paint(d.g); d.g.restore();
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, d.t); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, d.c); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    d.w = w; d.h = h; d.seen = this.frame;
    if (key) { d.c = d.g = null; this.texts.set(key, d); if (this.texts.size > 80) { const [k, o] = this.texts.entries().next().value; gl.deleteTexture(o.t); this.texts.delete(k); } }
    else { this.dyn.set(id, d); if (this.dyn.size > 24) for (const [k, o] of this.dyn) if (this.frame - o.seen > 120) { gl.deleteTexture(o.t); this.dyn.delete(k); } }
    return d;
  }
  flushText() { for (const d of this.texts.values()) this.gl.deleteTexture(d.t); this.texts.clear(); }

  curveTex(cv) {
    const key = JSON.stringify(cv); let t = this.cvTex.get(key); if (t) return t;
    const gl = this.gl, d = new Uint8Array(1024), ch = ['r', 'g', 'b'].map(k => curveLut(cv[k])), m = curveLut(cv.m);
    for (let i = 0; i < 256; i++) for (let k = 0; k < 3; k++) d[i * 4 + k] = Math.round(ch[k][Math.round(clamp(m[i], 0, 1) * 255)] * 255);
    t = this.tex(); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, d); this.cvTex.set(key, t); if (this.cvTex.size > 40) { const [k, o] = this.cvTex.entries().next().value; gl.deleteTexture(o); this.cvTex.delete(k); } return t;
  }
  lut(id, env) {
    const L = id && env.lut?.(id); if (!L) return null; let t = this.lutTex.get(id); if (t) return t;
    const gl = this.gl; t = { n: L.n, t: gl.createTexture() }; gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_3D, t.t); gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB8, L.n, L.n, L.n, 0, gl.RGB, gl.UNSIGNED_BYTE, L.data);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_3D, k, v);
    this.lutTex.set(id, t); return t;
  }

  // ---------------------------------------------------------------- one element -> its own texture
  raster(c, r, l, t, env, src, A) {
    const S = this.S, [bw, bh] = baseSize(r, env, l), kfS = c.kf?.scale?.length > 1 || (c.animIn || 'none') !== 'none' || (c.animOut || 'none') !== 'none' || c.wiggle?.on;
    let k = Math.max(.02, r.scale ?? 1) * S; if (kfS) k = 2 ** (Math.ceil(Math.log2(k) * 2) / 2);
    const fx = []; if (r.adj?.blur > .05) fx.push({ id: '_b', type: 'blur', p: { amt: r.adj.blur * 2 } }); if (A.blur > .3) fx.push({ id: '_a', type: 'blur', p: { amt: A.blur } });
    for (const f of r.effects || []) if (f.on !== false && FX[f.type]) fx.push(f);
    let pad = 0; for (const f of fx) pad += (FX[f.type].pad?.(f.p) || 0); if (A.blur > .3 && c.type !== 'text') pad += A.blur; pad = Math.min(pad, 400);
    let mg = 0, T, box, crop = [0, 0, 1, 1], yuv = 0, U, V;
    if (c.type === 'text' || c.type === 'shape' || c.type === 'viz') {
      mg = c.type === 'text' ? textMargin(r) : c.type === 'shape' ? (r.strokeW || (['line', 'check', 'wave', 'bracket', 'ring'].includes(r.shape) ? 12 : 0)) + 2 : (['vinyl', 'circbars', 'blob', 'timer', 'progress'].includes(r.viz) ? 4 : 0);
      const lim = Math.min(1, this.maxT / ((bw + 2 * mg) * k), this.maxT / ((bh + 2 * mg) * k), Math.max(1, 2.2 * Math.max(this.w, this.h) / (Math.max(bw, bh) * k))); k *= lim;
      const still = c.type === 'text' ? (r.textAnim || 'none') === 'none' && !r.counter?.on : c.type === 'shape';
      const key = still ? (c.type === 'text' ? TEXT_KEYS : SHAPE_KEYS).map(q => r[q]).join('\u0001') + '|' + k.toFixed(4) + (env.fontV || 0) : null;
      T = this.canvasTex(c.id, key, (bw + 2 * mg) * k, (bh + 2 * mg) * k, g => { g.translate((bw / 2 + mg) * k, (bh / 2 + mg) * k); g.scale(k, k); if (c.type === 'text') drawText(g, r, still ? null : l, env); else if (c.type === 'shape') drawShape(g, r); else drawViz(g, r, l, env, k, t); });
    } else if (c.type === 'color') { T = null; }
    else if (c.type === 'adjust') { T = { t: src.t }; }
    else { T = src; if (!T) return null; const [a, tt, rr, b] = cropOf(r); crop = [a, tt, 1 - a - rr, 1 - tt - b]; if (T.yuv) { yuv = 1;[, U, V] = T.yuv; } }
    const w = bw + 2 * mg, h = bh + 2 * mg; k = Math.min(k, this.maxT / (Math.max(w, h) + 2 * pad), 2.5 * Math.max(this.w, this.h) / Math.max(w, h));
    const W = w + 2 * pad, H = h + 2 * pad; let out = this.target(W * k, H * k); box = [pad / W, pad / H, w / W, h / H];
    if (c.type === 'color') { const q = this.canvasTex(null, 'solid' + r.color, 2, 2, g => { g.fillStyle = r.color; g.fillRect(0, 0, 2, 2); }); T = q; }
    const a = r.adj || {}, mp = r.maskP || {}, mk_ = MASK_IDS[r.mask || 'none'] || 0, cw = r.wheels, lut = this.lut(r.lut, env), cvs = r.curves && ['m', 'r', 'g', 'b'].some(q => r.curves[q]?.length) ? this.curveTex(r.curves) : null;
    const Q = ADJK.map(q => a[q] ?? (q === 'brightness' || q === 'contrast' || q === 'saturation' ? 1 : 0)); Q[3] *= Math.PI / 180;
    const sh0 = c.type === 'adjust' || mg || !(r.rot || r.rotX || r.rotY || r.parent || A.rot || A.rx || A.ry || c.kf?.rot || c.wiggle?.on || pad) ? 0 : 1;
    const plain = !cvs && !lut && !cw && !mk_ && !sh0 && Q.every((v, i) => i === 8 || v === (i < 3 ? 1 : 0));
    this.pass(plain ? this.prog('plain', () => BASE.replace(HEAD, HEAD + '\n#define PLAIN\n')) : this.prog('base', BASE), out, { T: yuv ? T.yuv[0] : T.t, U, V, CV: cvs, useCv: cvs ? 1 : 0, LUT: lut?.t, lutN: lut?.n || 2, lutMix: lut ? (r.lutMix ?? 1) : 0, yuv, box, crop, flipv: [r.flipH ? 1 : 0, r.flipV ? 1 : 0], inner: [A.iz, A.ix, A.iy], px: [1 / out.w, 1 / out.h], sz: [bw, bh], A: Q,
      lift: cw?.lift ? cw.lift.map(v => v * .5) : ZERO3, gam: cw?.gamma ? cw.gamma.map(v => 1 + v) : WHITE3, gain: cw?.gain ? cw.gain.map(v => 1 + v) : WHITE3, sh: [sh0, 0],
      mk_, mr: [(mp.x || 0) * bw, (mp.y || 0) * bh, bw / 2 * (mp.w ?? 1), bh / 2 * (mp.h ?? mp.w ?? 1)], mp: [(mp.rot || 0) * Math.PI / 180, (mp.feather || 0) * Math.min(bw, bh) / 2 + 1 / k, r.maskR ?? .25, mp.inv ? 1 : 0] });
    for (const f of fx) out = this.effect(f, out, l, k, W, H);
    return { ...out, ref: out, W, H, k, bw, bh, box };
  }
  effect(f, src, l, k) {
    const d = FX[f.type], p = {}, edge = CLIP.has(f.type) ? 1 : MIRROR.has(f.type) ? 2 : 0;
    for (const q of d.params) { const v = f.p?.[q.k] ?? q.def; p[q.k] = q.type === 'color' ? rgb(v) : v; }
    const pr = this.prog('fx_' + f.type, () => `${HEAD}\n#define EDGE ${edge}\n${FXLIB}\n${d.params.map(q => `uniform ${q.type === 'color' ? 'vec3' : 'float'} ${q.k};`).join('')}\nvoid main(){o=vec4(0);${d.glsl}\n${d.cat === 'Light' ? 'o.rgb=min(o.rgb,vec3(o.a));' : ''}}`);
    for (let i = 0; i < (d.passes || 1); i++) { const out = this.target(src.w, src.h); this.pass(pr, out, { ...p, T: src.t, R: [src.w, src.h], S: k, t: l % 60, dir: i ? [0, 1] : [1, 0] }); this.done(src); src = out; }
    return src;
  }
  matrices(c, l, env, isMain) {
    const r = resolve(c, l), A = animAt(r, l, env.W, env.H, isMain);
    return { r, A, m: matrixOf(r, A, env, c.groupId ? env.groups?.[c.groupId] : null, (id, rest) => { const q = env.clip(id); if (!q || q.id === c.id) return null; const pr = resolve(q, this.t - q.start), B = animAt(pr, this.t - q.start, env.W, env.H, false); return mul(aff({ x: (pr.x || 0) + B.dx, y: (pr.y || 0) + B.dy, rot: (pr.rot || 0) + B.rot, scale: (pr.scale ?? 1) * B.z }), inv(aff(rest || {}))); }) };
  }
  // draws one clip into dst (a comp target); returns the target that now holds the picture
  layer(c, t, env, dst, isMain, matteTex, matteMode) {
    const l = t - c.start, { r, A, m } = this.matrices(c, l, env, isMain);
    const op = clamp((r.opacity ?? 1) * A.a, 0, 1); if (op <= .001) return dst;
    let src = null; if (c.type === 'video' || c.type === 'image') { src = env.source(this, c, l); if (!src) return dst; } else if (c.type === 'adjust') src = dst;
    const L = this.raster(c, r, l, t, env, src, A); if (!L) return dst;
    const toUv = q => mul(mul([1 / L.W, 0, .5, 0, 1 / L.H, .5, 0, 0, 1], inv(q)), [1, 0, 0, 0, 1, 0, 0, 0, 1]);
    const Hs = [toUv(m)], mbOn = (r.mblur || env.mblur) && c.type !== 'adjust';
    if (mbOn) { const N = 10, sh = (r.mblurAmt ?? .5) / env.fps; Hs.length = 0; for (let i = 0; i < N; i++) Hs.push(toUv(this.matrices(c, l + (i / (N - 1) - .5) * sh, env, isMain).m)); }
    const flat = new Float32Array(9 * 12); Hs.forEach((h, i) => flat.set(h, i * 9)); const mode = Math.max(0, BLENDS.indexOf(r.blend || 'normal'));
    const U = { L: L.t, H: flat, nH: Hs.length, mode, op, size: [env.W, env.H], pad: L.box, clipv: [A.wipe ? A.wipe[0] : -1e3, A.wipe ? A.wipe[1] : 1e3, A.iris ?? -1, 0], matte: matteMode || 0, M: matteTex };
    const fast = mode === 0 && Hs.length === 1 && !A.wipe && A.iris == null && !matteMode, P = fast ? this.prog('compf', () => COMP.replace(HEAD, HEAD + '\n#define FAST\n')) : this.prog('comp', COMP);
    if (mode === 0 && c.type !== 'adjust') this.pass(P, dst, U, { blend: true });
    else if (mode === 0) { const out = this.target(dst.w, dst.h); this.pass(this.prog('copy', COPY), out, { T: dst.t, tint: [1, 1, 1, 1].map(() => 1) }); this.pass(P, out, U, { blend: true }); this.done(dst); dst = out; }
    else { const out = this.target(dst.w, dst.h); this.pass(P, out, { ...U, D: dst.t }); this.done(dst); dst = out; }
    this.done(L.ref); return dst;
  }
  // main-track fade to / from black
  fadeOf(c, t) { const l = t - c.start; let f = 1; if (c.fadeIn > 0) f = Math.min(f, clamp(l / c.fadeIn, 0, 1)); if (c.fadeOut > 0) f = Math.min(f, clamp((c.dur - l) / c.fadeOut, 0, 1)); return f; }
  black(dst, f) { if (f < 1) this.pass(this.prog('fill', FILL), dst, { c: [0, 0, 0, 1 - f] }, { blend: true }); }

  // ---------------------------------------------------------------- a whole frame. env: see player.js / exportworker.js
  render(p, layers, t, env, toScreen = true) {
    this.frame = (this.frame || 0) + 1; this.t = t; this.S = this.h / env.H; const bg = env.transparent ? [0, 0, 0, 0] : [...rgb(p.bg), 1];
    let dst = this.target(this.w, this.h); this.clear(dst, bg);
    for (let i = 0; i < layers.length; i++) {
      const L = layers[i], isMain = L.tr.id === env.main;
      if (L.c?.isMatte) continue;
      if (L.w) {
        const { A, B, s, e, type } = L.w, side = c => { let k = this.target(this.w, this.h); this.clear(k, isMain ? bg : [0, 0, 0, 0]); k = this.layer(c, t, env, k, isMain); if (isMain) this.black(k, this.fadeOf(c, t)); return k; };
        const a = side(A), b = side(B), d = TR[type] || TR.fade, pr = this.prog('tr_' + d.id, () => `${HEAD}${LIB}uniform sampler2D TA,TB;uniform float p,a;vec4 A(vec2 q){return texture(TA,clamp(q,0.,1.));}vec4 B(vec2 q){return texture(TB,clamp(q,0.,1.));}void main(){${d.glsl}}`);
        this.pass(pr, dst, { TA: a.t, TB: b.t, p: clamp((t - s) / (e - s), 0, 1), a: this.w / this.h }, { blend: true }); this.done(a); this.done(b); continue;
      }
      const c = L.c; let mt = null, mm = 0;
      if (c.matte && c.matte !== 'none') { const up = layers[i + 1]?.c; if (up?.isMatte) { mt = this.target(this.w, this.h); this.clear(mt, [0, 0, 0, 0]); mt = this.layer(up, t, env, mt, false); mm = { alpha: 1, alphaInv: 2, luma: 3, lumaInv: 4 }[c.matte]; } else mm = 0; }
      dst = this.layer(c, t, env, dst, isMain, mt?.t, mm); if (mt) this.done(mt);
      if (isMain) this.black(dst, this.fadeOf(c, t));
    }
    if (toScreen) this.pass(this.prog('copy', COPY), null, { T: dst.t, tint: [1, 1, 1, 1] });
    else this.last = dst;
    if (toScreen) this.endFrame();
    return dst;
  }
  // ---------------------------------------------------------------- read back for export (double-buffered so the GPU never waits)
  read(dst, rgba) {
    const gl = this.gl, w = this.w, h = this.h; let src = dst, pw = w, ph = h;
    if (!rgba) { pw = w / 4; ph = h * 1.5; src = this.target(pw, ph); gl.activeTexture(gl.TEXTURE0); this.pass(this.prog('pack', PACK), src, { T: dst.t, sz: [w, h] }); }
    else { src = this.target(w, h); this.pass(this.prog('unpre', HEAD + `uniform sampler2D T;void main(){vec4 c=texture(T,uv);o=vec4(c.a>0.?c.rgb/c.a:vec3(0),c.a);}`), src, { T: dst.t }); }
    const n = pw * ph * 4, b = (this.pbos ||= []).pop() || gl.createBuffer(); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, b); gl.bufferData(gl.PIXEL_PACK_BUFFER, n, gl.STREAM_READ);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, src.t, 0); gl.readPixels(0, 0, pw, ph, gl.RGBA, gl.UNSIGNED_BYTE, 0); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null); gl.flush();
    this.endFrame(); return { b, n };
  }
  fetch(q, out, off) { const gl = this.gl; gl.bindBuffer(gl.PIXEL_PACK_BUFFER, q.b); gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, out, off, q.n); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null); this.pbos.push(q.b); }
}

// smooth monotone curve through [[x,y]...] -> 256 values
export function curveLut(pts) {
  const out = new Float32Array(256); if (!pts || !pts.length) { for (let i = 0; i < 256; i++) out[i] = i / 255; return out; }
  const p = [...pts].sort((a, b) => a[0] - b[0]); if (p[0][0] > 0) p.unshift([0, p.length > 1 ? 0 : 0]); if (p[p.length - 1][0] < 1) p.push([1, 1]);
  const n = p.length, d = [], m = []; for (let i = 0; i < n - 1; i++) d.push((p[i + 1][1] - p[i][1]) / (p[i + 1][0] - p[i][0] || 1e-6)); m[0] = d[0]; m[n - 1] = d[n - 2]; for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : 2 * d[i - 1] * d[i] / (d[i - 1] + d[i]);
  for (let i = 0, j = 0; i < 256; i++) { const x = i / 255; while (j < n - 2 && x > p[j + 1][0]) j++; const h = p[j + 1][0] - p[j][0] || 1e-6, u = (x - p[j][0]) / h, u2 = u * u, u3 = u2 * u; out[i] = clamp((2 * u3 - 3 * u2 + 1) * p[j][1] + (u3 - 2 * u2 + u) * h * m[j] + (-2 * u3 + 3 * u2) * p[j + 1][1] + (u3 - u2) * h * m[j + 1], 0, 1); }
  return out;
}
