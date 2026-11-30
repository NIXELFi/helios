/** GLSL ES 3.00. No extensions: runs on WebView2 (ANGLE, Direct3D 11) and WKWebView (Metal). */

const PLACE = `
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec2 aNrm;
layout(location=2) in vec4 aColor;
layout(location=3) in vec4 iR0;
layout(location=4) in vec4 iR1;
layout(location=5) in vec4 iR2;
uniform vec3 uMin, uSize, uCenter;
uniform mat3 uRot;
uniform vec4 uView; // x scale, y scale, pan x, pan y
uniform vec2 uDepth; // scale, bias
vec3 toWorld(vec3 n){ return vec3(dot(iR0.xyz,n),dot(iR1.xyz,n),dot(iR2.xyz,n)); }
vec3 viewPos(){
  vec4 p=vec4(uMin+uSize*aPos,1.);
  return uRot*(vec3(dot(iR0,p),dot(iR1,p),dot(iR2,p))-uCenter);
}
vec4 project(vec3 v){ return vec4((v.xy-uView.zw)*uView.xy,-v.z*uDepth.x-uDepth.y,1.); }
vec3 unoct(vec2 o){
  vec3 n=vec3(o,1.-abs(o.x)-abs(o.y));
  float t=max(-n.z,0.);
  n.x+=n.x>=0.?-t:t; n.y+=n.y>=0.?-t:t;
  return n;
}`;

export const DEPTH_VS = `#version 300 es
${PLACE}
void main(){ gl_Position=project(viewPos()); }`;
export const DEPTH_FS = `#version 300 es
precision mediump float;
void main(){}`;

export const FACE_VS = `#version 300 es
${PLACE}
centroid out vec3 vN;
out vec3 vP;
flat out vec4 vColor;
void main(){
  vec3 v=viewPos();
  gl_Position=project(v);
  vP=v;
  vN=uRot*toWorld(unoct(aNrm));
  vColor=aColor;
}`;

/**
 * A soft studio that stays with the camera: a large key above left, a fill from
 * the right, a strip behind the top edge, and a floor bounce. Lit colors stay
 * close to what SolidWorks shows.
 */
export const FACE_FS = `#version 300 es
precision highp float;
centroid in vec3 vN;
in vec3 vP;
flat in vec4 vColor;
uniform sampler2D uAo;
uniform vec2 uPixel;
uniform float uAoOn, uDark, uClear, uReach;
out vec4 o;
vec3 lin(vec3 c){ return mix(c/12.92,pow((c+.055)/1.055,vec3(2.4)),step(.04045,c)); }
vec3 srgb(vec3 c){ c=clamp(c,0.,1.); return mix(c*12.92,1.055*pow(c,vec3(1./2.4))-.055,step(.0031308,c)); }
float soft(float d,float w){ return clamp((d+w)/(1.+w),0.,1.); }
float gloss(vec3 n,vec3 l,float p){ vec3 h=normalize(l+vec3(0.,0.,1.)); return pow(max(dot(n,h),0.),p); }
const vec3 KEY=vec3(-.4402,.6820,.5840);
const vec3 FILL=vec3(.7909,.0930,.6049);
const vec3 TOP=vec3(.1960,.9308,-.3086);
void main(){
  vec3 n=vN;
  float l=dot(n,n);
  n=l>1e-6?n/sqrt(l):normalize(cross(dFdx(vP),dFdy(vP)));
  // Inside of something hollow: look at its back. At an outline the normal only
  // just points away, and must not jump.
  if(n.z<-.12)n=-n;
  n=normalize(vec3(n.xy,max(n.z,.02)));
  float ao=uAoOn>0.?mix(1.,texture(uAo,gl_FragCoord.xy*uPixel).r,uAoOn):1.;
  vec3 base=lin(vColor.rgb);
  // Black parts still need a shape.
  base+=max(0.,mix(.008,.022,uDark)-dot(base,vec3(.2126,.7152,.0722)));
  float sky=.5+.5*n.y;
  vec3 amb=mix(vec3(.27,.25,.235),vec3(.415,.408,.402),sky)*mix(1.,.82,uDark);
  float key=soft(dot(n,KEY),.18);
  float fill=soft(dot(n,FILL),.35);
  float top=soft(dot(n,TOP),.1);
  vec3 light=amb*ao
    +vec3(1.,.958,.894)*key*.66*mix(1.,ao,.45)
    +vec3(.975,.98,.985)*fill*.16*ao
    +vec3(1.)*top*.07;
  // Large flat faces are not one flat tone: the key falls off across the object.
  light*=1.+.10*clamp(dot(vP,vec3(-.35,.8,.3))/uReach,-1.,1.);
  vec3 c=base*light;
  float edge=pow(1.-n.z,4.);
  float spec=gloss(n,KEY,34.)*.10+gloss(n,FILL,16.)*.02+gloss(n,TOP,12.)*.02;
  c+=vec3(spec)*mix(1.,ao,.6);
  c+=mix(vec3(.025),vec3(.15,.165,.16),uDark)*edge*ao*(.35+.65*sky);
  // Highlights roll off instead of clipping.
  c=mix(c,1.-.28*exp(-(c-.72)/.28),step(.72,c));
  float a=mix(1.,vColor.a,uClear);
  o=vec4(srgb(c)*a,a);
}`;

export const LINE_VS = `#version 300 es
${PLACE}
flat out vec3 vLine;
uniform float uDark;
void main(){
  gl_Position=project(viewPos());
  float y=dot(aColor.rgb,vec3(.2126,.7152,.0722));
  // Dark lines on light parts, light lines on black ones.
  vLine=y<mix(.2,.3,uDark)?mix(aColor.rgb,vec3(1.),mix(.34,.42,uDark)):aColor.rgb*.34;
}`;
export const LINE_FS = `#version 300 es
precision mediump float;
flat in vec3 vLine;
uniform float uAlpha;
out vec4 o;
void main(){ o=vec4(vLine*uAlpha,uAlpha); }`;

const QUAD_VS = `#version 300 es
void main(){ vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2)); gl_Position=vec4(p*2.-1.,0.,1.); }`;
export { QUAD_VS };

/** Ambient occlusion from depth alone. Orthographic, so depth is linear. */
export const AO_FS = `#version 300 es
precision highp float;
uniform highp sampler2D uZ;
uniform vec2 uTexel;   // 1 / size
uniform vec2 uWorld;   // metres per texel, metres per unit of depth
uniform float uRadius; // texels
out vec4 o;
float z(vec2 p){ return texture(uZ,p).r*uWorld.y; }
void main(){
  vec2 p=gl_FragCoord.xy*uTexel;
  float d0=texture(uZ,p).r;
  if(d0>=1.){ o=vec4(1.); return; }
  float c=d0*uWorld.y;
  // The surface here, from the nearer neighbour on each axis, so that borders
  // do not shade themselves.
  float l=z(p-vec2(uTexel.x,0.)),r=z(p+vec2(uTexel.x,0.)),b=z(p-vec2(0.,uTexel.y)),t=z(p+vec2(0.,uTexel.y));
  float gx=abs(l-c)<abs(r-c)?c-l:r-c, gy=abs(b-c)<abs(t-c)?c-b:t-c;
  float R=uRadius*uWorld.x;
  float a=6.2831853*fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
  float occ=0.;
  for(int i=0;i<14;i++){
    float k=(float(i)+.5)/14.;
    float ang=a+float(i)*2.3999632;
    vec2 s=vec2(cos(ang),sin(ang))*uRadius*sqrt(k);
    s=floor(s+.5);
    float q=z(p+s*uTexel);
    // Height of that point above the tangent plane.
    float h=(c+gx*s.x+gy*s.y)-q;
    float len=length(s)*uWorld.x+1e-9;
    float v=max(0.,h-.03*R)/sqrt(h*h+len*len);
    occ+=v*smoothstep(2.2*R,.6*R,h);
  }
  o=vec4(clamp(1.-1.25*occ/14.,0.,1.));
}`;

export const BLUR_FS = `#version 300 es
precision highp float;
uniform sampler2D uAoRaw;
uniform highp sampler2D uZ;
uniform vec2 uTexel;
uniform vec2 uWorld;
uniform float uRadius;
out vec4 o;
void main(){
  vec2 p=gl_FragCoord.xy*uTexel;
  float c=texture(uZ,p).r;
  float sum=0.,w=0.;
  float tol=uRadius*uWorld.x/uWorld.y*.5+1e-5;
  for(int y=-2;y<2;y++)for(int x=-2;x<2;x++){
    vec2 q=p+(vec2(x,y)+.5)*uTexel;
    float k=max(1e-3,1.-abs(texture(uZ,q).r-c)/tol);
    sum+=texture(uAoRaw,q).r*k; w+=k;
  }
  o=vec4(sum/w);
}`;
