export const VERT = 'attribute vec2 a_position;void main(){gl_Position=vec4(a_position,0.0,1.0);}'

export const FRAG = `#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform vec3 u_colors[4];
uniform vec4 u_scene;   // resolution.xy, time, pattern (0 flow, 1 waves, 2 mesh, 3 swirl, 4 halftone)
uniform vec4 u_shape;   // scale, intensity, drift, blur
uniform vec4 u_finish;  // grain, vignette, brightness, unused

float hash21(vec2 p){p=fract(p*vec2(234.34,435.345));p+=dot(p,p+34.23);return fract(p.x*p.y);}
float grainHash(vec2 p){vec3 p3=fract(vec3(p.xyx)*0.1031);p3+=dot(p3,p3.yzx+33.33);return fract((p3.x+p3.y)*p3.z);}
float noise(vec2 p){vec2 i=floor(p);vec2 f=fract(p);vec2 u=f*f*(3.0-2.0*f);
  return mix(mix(hash21(i),hash21(i+vec2(1.0,0.0)),u.x),mix(hash21(i+vec2(0.0,1.0)),hash21(i+vec2(1.0,1.0)),u.x),u.y);}
float fbm(vec2 p){float v=0.0;float a=0.5;for(int i=0;i<5;i++){v+=a*noise(p);p=p*2.03+vec2(17.0,9.2);a*=0.5;}return v;}
vec3 palette(float x){float f=clamp(x,0.0,1.0)*3.0;vec3 c=u_colors[0];
  c=mix(c,u_colors[1],smoothstep(0.0,1.0,clamp(f,0.0,1.0)));
  c=mix(c,u_colors[2],smoothstep(0.0,1.0,clamp(f-1.0,0.0,1.0)));
  return mix(c,u_colors[3],smoothstep(0.0,1.0,clamp(f-2.0,0.0,1.0)));}

// Ordered (Bayer) dither threshold, 0..1, for a pixel cell.
float bayer2(vec2 a){a=floor(a);return fract(dot(a,vec2(0.5,a.y*0.75)));}
float bayer4(vec2 a){return bayer2(0.5*a)*0.25+bayer2(a);}

// px: this sample's pixel position, for the patterns drawn on a pixel grid (swirl's dither, halftone's dots).
vec3 shade(vec2 uv,vec2 p,float t,vec2 px){
  float k=u_scene.w;
  if(k<0.5){
    float a=fbm(p*2.0+7.0)*6.2831;
    vec2 dir=vec2(cos(a),sin(a));
    return palette(fbm(p*3.0+dir*(u_shape.y*2.0)+t*0.12));
  }
  if(k<1.5){
    float y=uv.y+sin(uv.x*(3.0+u_shape.y*9.0)+t*0.8)*0.08+(fbm(p*2.0+t*0.1)-0.5)*u_shape.y*0.6;
    return palette(y);
  }
  if(k<2.5){
    // Mesh: four colour blobs drifting over a dark gradient and blending where they meet.
    vec2 m=p+(vec2(fbm(p+t*0.05),fbm(p+vec2(4.1,7.3)-t*0.04))-0.5)*u_shape.y*1.6;
    vec3 col=mix(u_colors[0],u_colors[1],0.15+0.35*uv.y);
    for(int i=0;i<4;i++){
      float fi=float(i);
      vec2 c=vec2(sin(t*0.13*(fi+1.0)+fi*1.7),cos(t*0.11*(fi+1.3)+fi*2.3))*0.6*u_shape.x;
      vec2 d=m-c;
      col=mix(col,palette(0.45+0.18*fi),0.9*exp(-dot(d,d)*4.0/u_shape.x));
    }
    return col;
  }
  if(k<3.5){
    // Swirl: spiral arms that tighten towards the centre, in four dithered steps.
    float rad=length(p);
    float ang=atan(p.y,p.x);
    float twist=ang+u_shape.y*2.5/(rad+0.35)-t*0.25;
    float v=0.5+0.5*sin(3.0*twist+rad*6.0-t*0.6+(fbm(p*2.0+t*0.1)-0.5)*3.0*u_shape.y);
    v*=smoothstep(1.6,0.2,rad*0.6);
    float level=floor(v*3.0+bayer4(px/2.0))/3.0;
    return palette(clamp(level,0.0,1.0)*0.92);
  }
  // Halftone: a dot screen at 28 degrees, each dot sized by a slow field sampled at its centre.
  mat2 rot=mat2(0.883,-0.469,0.469,0.883);
  float cell=max(7.0,min(u_scene.x,u_scene.y)/55.0);
  vec2 g=rot*px/cell;
  vec2 c=floor(g)+0.5;
  vec2 pc=p+((c-g)*cell*rot)/min(u_scene.x,u_scene.y)*u_shape.x;
  float v=smoothstep(0.3,0.75,fbm(pc*1.4+t*0.08+u_shape.y*fbm(pc*3.0-t*0.05)));
  float d=length(g-c);
  float aa=1.2/cell;
  float spot=1.0-smoothstep(0.5*sqrt(v)-aa,0.5*sqrt(v)+aa,d);
  return mix(palette(v*0.3),palette(0.45+0.55*v),spot);
}

void main(){
  vec2 res=u_scene.xy;float t=u_scene.z;
  vec2 screenUv=gl_FragCoord.xy/res;
  vec2 p=(gl_FragCoord.xy-0.5*res)/min(res.x,res.y);
  vec2 uv=p*min(res.x,res.y)/res+0.5;
  p*=u_shape.x;
  if(abs(u_scene.w-1.0)<0.5){float r=4.5029;p=mat2(cos(r),-sin(r),sin(r),cos(r))*p;p+=vec2(0.16,0.05);
    p+=0.126*(vec2(fbm(p*3.296+7.0),fbm(p*3.296+vec2(5.2,1.3)))-0.5);}
  p+=u_shape.z*vec2(sin(t*0.31),cos(t*0.23));
  vec3 col;
  float e=u_shape.w;
  vec2 px=gl_FragCoord.xy;
  if(e>0.0){float pe=e*u_shape.x;vec2 uvE=vec2(e)*min(res.x,res.y)/res;float pxE=e*min(res.x,res.y);
    col=shade(uv,p,t,px)*0.36+shade(uv+vec2(uvE.x,0.0),p+vec2(pe,0.0),t,px+vec2(pxE,0.0))*0.16+shade(uv-vec2(uvE.x,0.0),p-vec2(pe,0.0),t,px-vec2(pxE,0.0))*0.16
      +shade(uv+vec2(0.0,uvE.y),p+vec2(0.0,pe),t,px+vec2(0.0,pxE))*0.16+shade(uv-vec2(0.0,uvE.y),p-vec2(0.0,pe),t,px-vec2(0.0,pxE))*0.16;
  } else col=shade(uv,p,t,px);
  col=(col-0.5)*0.924+0.5;
  col+=u_finish.z;
  float vd=length(screenUv-0.5)*1.41421356;
  col*=1.0-u_finish.y*smoothstep(0.35,1.0,vd);
  col+=(grainHash(gl_FragCoord.xy+vec2(119.0,217.0))-0.5)*u_finish.x;
  gl_FragColor=vec4(clamp(col,0.0,1.0),1.0);
}`

export const hexToRgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
