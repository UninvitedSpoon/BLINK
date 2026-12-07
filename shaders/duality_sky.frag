#version 300 es
precision highp float;
in vec2 uv;
out vec4 fragColor;
uniform mat4 invVP;
uniform vec3 eye,lightA,lightB;
uniform sampler2D panorama;
uniform float clock,fogAmount,fogLight;
uniform int corrupt,composite;
uniform sampler2D sceneImage,sceneDepth;
uniform vec3 audioBands;
uniform float pulseStrength;
uniform int auroraEnabled;
const float PI=3.14159265359;
float hash(vec3 p)
{
    return fract(sin(dot(p,vec3(127.1,311.7,74.7)))*43758.5453);
}
float noise(vec3 p)
{
    vec3 i=floor(p),f=fract(p);
    f=f*f*(3.-2.*f);
    return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y),f.z);
}
float fbm(vec3 p)
{
    float a=0.,w=.5;
    for(int i=0;i<4;i++)
    {
        a+=w*noise(p);
        p=p*2.03+17.;
        w*=.5;
    }
    return a;
}
vec3 palette(float f)
{
    const float stops[12]=float[12](0.,.12,.25,.40,.55,.68,.755,.78,.80,.84,.94,1.);
    const vec3 cols[12]=vec3[12](vec3(0),vec3(5,2,12),vec3(25,8,52),vec3(52,19,108),vec3(79,32,155),vec3(111,56,188),vec3(86,55,180),vec3(25,170,255),vec3(65,185,195),vec3(159,182,44),vec3(198,211,59),vec3(211,221,84));
    for(int i=0;i<11;i++)
    {
        if(f<=stops[i+1])return mix(cols[i],cols[i+1],smoothstep(stops[i],stops[i+1],f))/255.;
    }
    return cols[11]/255.;
}
// Integer angular harmonics keep the pattern periodic around the horizon.
float flame(float a,float d,float phase)
{
    float t=clock*.40;
    float bend=.82*sin(d*7.2+2.*a+phase+t*.24)+.32*sin(d*13.-3.*a-t*.16)+.14*sin(d*19.+3.*a);
    float q=a+bend*.22;
    float r=7.*q+phase+.32*sin(3.*q+d*7.);
    float ridge=sin(r);
    float shape=.5+.5*cos(r);
    float tip=pow(shape,2.8)*.12*(.68+.32*sin(3.*q+phase+t*.13));
    float limit=.425+tip-.055*sin(4.*q+phase);
    float envelope=1.-smoothstep(limit-.15,limit,d);
    float thickness=.07+.23*pow(.5+.5*sin(4.*q+d*5.+phase),2.);
    float cut=smoothstep(thickness,thickness+.31,abs(ridge));
    float pc=.22+.075*sin(6.*q+phase);
    float pool=exp(-pow((d-pc)/.135,2.));
    float local=.5+.5*sin(5.*q+d*5.6+phase-t*.15);
    float f=clamp((.31+.39*pow(abs(ridge),.55)+.35*pool*(.3+.7*local))*(.10+.90*cut),0.,1.);
    return f*pow(envelope*smoothstep(0.,.13,d),.55);
}
// Floating faceted shards: intersect eight planes of a rotated octahedron.
mat2 rot(float a)
{
    return mat2(cos(a),-sin(a),sin(a),cos(a));
}
float shardHit(vec3 o,vec3 r,out vec3 normal)
{
    float nearT=0.,farT=100.;
    normal=vec3(0);
    for(int i=0;i<8;i++)
    {
        vec3 n=vec3((i&1)==0?1.:-1.,(i&2)==0?1.:-1.,(i&4)==0?1.:-1.);
        float v=dot(n,r),d=1.-dot(n,o);
        if(abs(v)<.00001)
        {
            if(d<0.)return -1.;
            continue;
        }
        float t=d/v;
        if(v<0.)
        {
            if(t>nearT)
            {
                nearT=t;
                normal=n;
            }
        }
        else farT=min(farT,t);
        if(nearT>farT)return -1.;
    }
    return nearT>0.?nearT:-1.;
}
void main()
{
    vec4 p=invVP*vec4(uv*2.-1.,1.,1.);
    vec3 ray=normalize(p.xyz/p.w-eye);
    float a=atan(ray.z,ray.x);
    float lat=asin(clamp(ray.y,-1.,1.));
    vec3 col;
    if(corrupt==0)
    {
        col=texture(panorama,vec2(fract(a/(2.*PI)+.5),.5-lat/PI)).rgb*.83;
    }
    else
    {
        float v=.5-lat/(PI*.5);
        col=vec3(0);
        if(v>0.&&v<1.)col=palette(max(flame(a*3.,v,0.),flame(a*3.,1.-v,2.35)))*.70;
    }
    if(auroraEnabled==1&&lat>.04)
    {
        float wave=.30+.09*sin(3.*a+clock*.16)+.055*sin(7.*a-clock*.12);
        float curtain=exp(-pow((lat-wave)/.075,2.))*(.45+.55*pow(.5+.5*sin(18.*a+2.*sin(5.*a)+clock*.15),2.));
        vec3 ac=corrupt==1?mix(vec3(.36,.05,.85),vec3(.55,.85,.12),.5+.5*sin(4.*a)):mix(vec3(.95,.55,.82),vec3(.35,.9,.82),.5+.5*sin(4.*a));
        col=mix(col,ac,clamp(curtain*(.16+.22*audioBands.y*pulseStrength),0.,.65));
    }
    if(composite==0)
    {
        fragColor=vec4(col,0.);
        return;
    }
    vec4 scene=texture(sceneImage,uv);
    col=scene.rgb;
    float depth=texture(sceneDepth,uv).r;
    vec4 hit=invVP*vec4(uv*2.-1.,depth*2.-1.,1.);
    float maxDist=depth<.999999?length(hit.xyz/hit.w-eye):35.;
    // Sparse shards in a ring outside the statue's clear space.
    for(int j=0;j<18;j++)
    {
        float k=float(j);
        float h=hash(vec3(k,21.,3.));
        float angle=k*2.39996+clock*.035;
        float radius=2.6+3.4*h;
        vec3 center=vec3(cos(angle)*radius,.55+2.5*hash(vec3(k,7.,9.))+.22*sin(clock*.4+k),sin(angle)*radius);
        float size=.09+.14*hash(vec3(k,3.,8.));
        vec3 o=eye-center,r=ray;
        float turn=clock*(corrupt==1?.45:.20)+k;
        mat2 A=rot(turn),B=rot(turn*.67+k);
        o.xz=A*o.xz;
        r.xz=A*r.xz;
        o.xy=B*o.xy;
        r.xy=B*r.xy;
        vec3 scale=vec3(size,size*1.65,size*.75);
        vec3 n;
        float t=shardHit(o/scale,r/scale,n);
        if(t>0.&&t<maxDist)
        {
            vec3 hitLocal=(o+r*t)/scale;
            float edge=1.-smoothstep(.025,.12,min(abs(hitLocal.x),min(abs(hitLocal.y),abs(hitLocal.z))));
            n=normalize(n/scale);
            float l=.25+.75*abs(dot(n,normalize(vec3(.4,.8,.5))));
            vec3 tint=corrupt==1?mix(vec3(.35,.06,.85),vec3(.62,.85,.12),h):mix(vec3(.88,.56,.83),vec3(.48,.88,.84),h);
            col=corrupt==1?vec3(.035,.025,.055)*l+tint*edge*.8:tint*l+vec3(.16)*edge;
            maxDist=t;
        }
    }
    // A world-space hovering halo, independent of the bust rotation.
    // Use the existing smoothed bass (45-180 Hz) and midrange audio bands.
    float bass=clamp(audioBands.x*pulseStrength,0.,1.5);
    float mid=clamp(audioBands.y*pulseStrength,0.,1.5);
    float beat=corrupt==1?pow(bass,1.5):bass;
    vec3 hc=vec3(0.,1.24+.055*sin(clock*1.15)+(corrupt==1?.018*sin(clock*3.1):0.),0.);
    vec3 hn=normalize(vec3(.13*sin(clock*.42),1.,.16*cos(clock*.36)));
    float hr=.55*(1.+.12*beat), tube=.024+.008*beat;
    vec3 ho=eye-hc;
    // Bound the torus ray march to a small sphere around the ring.
    float hb=dot(ho,ray), hd=hb*hb-dot(ho,ho)+pow(hr+tube+.025,2.);
    if(hd>=0.)
    {
        float ht=max(0.,-hb-sqrt(hd)), he=min(maxDist,-hb+sqrt(hd));
        for(int i=0;i<48;i++)
        {
            if(ht>=he)break;
            vec3 hp=ho+ray*ht;
            float hy=dot(hp,hn);
            vec3 radialOffset=hp-hn*hy;
            float rr=length(radialOffset);
            float sd=length(vec2(rr-hr,hy))-tube;
            if(sd<.0015)
            {
                vec3 axis=normalize(cross(hn,vec3(0.,0.,1.)));
                vec3 tangent=cross(hn,axis);
                float angle=atan(dot(radialOffset,tangent),dot(radialOffset,axis));
                float blend=.5+.5*sin(angle*2.+clock*.65);
                vec3 tint=corrupt==1?mix(vec3(.38,.045,1.),vec3(.68,1.,.12),blend):mix(vec3(1.,.55,.86),vec3(.42,1.,.88),blend);
                vec3 normal=normalize(radialOffset/max(rr,.0001)*(rr-hr)+hn*hy);
                float rim=pow(1.-abs(dot(normal,ray)),1.4);
                float power=.85+.65*beat+.25*mid;
                col=corrupt==1?tint*(.42+1.25*rim)*power+vec3(.035):tint*(.9+.35*rim)*power;
                maxDist=ht;
                break;
            }
            ht+=max(sd,.0015);
        }
    }
    // World-space clouds, clipped to the nearest opaque surface.
    float trans=1.;
    vec3 cloud=vec3(0);
    float lo=-3.0,hi=2.8;
    float dy=ray.y;
    if(abs(dy)>.0001)
    {
        float s0=(lo-eye.y)/dy,s1=(hi-eye.y)/dy;
        float start=max(0.,min(s0,s1)),end=min(maxDist,max(s0,s1));
        if(end>start)
        {
            float stepLen=(end-start)/48.;
            for(int i=0;i<48;i++)
            {
                vec3 pos=eye+ray*(start+(float(i)+.5)*stepLen);
                float y=(pos.y-lo)/(hi-lo);
                vec3 drift=vec3(clock*.045,0,clock*.025);
                // Overlapping rounded lobes form a deep cumulus bank, not a flat fog sheet.
                vec3 q=pos+drift;
                vec2 cell=floor(q.xz/1.35);
                float lobes=-2.;
                for(int ix=-1;ix<=1;ix++)
                {
                    for(int iz=-1;iz<=1;iz++)
                    {
                        vec2 id=cell+vec2(float(ix),float(iz));
                        float h=hash(vec3(id,4.));
                        vec2 center=(id+vec2(.2+.6*h,.2+.6*hash(vec3(id,8.))))*1.35;
                        float cy=-1.35+.65*h;
                        float radius=.85+.45*hash(vec3(id,12.));
                        vec3 delta=vec3((q.x-center.x)/radius,(q.y-cy)/(radius*1.15),(q.z-center.y)/radius);
                        lobes=max(lobes,1.-length(delta));
                    }
                }
                // Detached wisps drift above the bank, outside the central clearing.
                float radial=length(pos.xz);
                vec3 wq=pos+vec3(clock*.07,-clock*.025,clock*.04);
                vec2 wi=floor(wq.xz/3.8);
                float wh=hash(vec3(wi,31.));
                vec2 wc=(wi+vec2(.3+.4*wh,.3+.4*hash(vec3(wi,32.))))*3.8;
                float wy=.85+1.15*wh+.18*sin(clock*.3+wh*20.);
                float wisp=(1.-smoothstep(.25,1.,length(vec3((wq.x-wc.x)/.85,(pos.y-wy)/.32,(wq.z-wc.y)/.65))))*smoothstep(2.2,3.5,radial)*step(.45,wh);
                if(lobes<-.2&&wisp<.001)continue;
                float billow=fbm(q*1.65);
                float n=clamp(.55+lobes*.65+(billow-.48)*.65,0.,1.);
                float body=smoothstep(-.12,.24,lobes+(billow-.48)*.48);
                float cap=mix(-.72,.35,smoothstep(1.0,3.0,radial));
                float groundMask=1.-smoothstep(cap-.18,cap,pos.y);
                float den=(body*smoothstep(-3.,-2.6,pos.y)*groundMask*3.0+wisp*(.35+.65*billow)*.85)*fogAmount;
                float alpha=1.-exp(-den*stepLen*2.4);
                vec3 base=corrupt==1?vec3(.09,.045,.14):vec3(.68,.59,.78);
                vec3 ca=corrupt==1?vec3(.58,.83,.10):vec3(1.,.55,.79);
                vec3 cb=corrupt==1?vec3(.38,.08,.95):vec3(.38,.95,.82);
                float la=exp(-length(pos-lightA)*.55),lb=exp(-length(pos-lightB)*.55);
                vec3 extra=vec3(0);
                for(int j=0;j<6;j++)
                {
                    float k=float(j);
                    float angle=k*1.0472+clock*.035;
                    vec3 lp=vec3(cos(angle)*5.2,-.95,sin(angle)*5.2);
                    vec3 tint=j%3==0?ca:j%3==1?cb:(corrupt==1?vec3(.12,.32,.9):vec3(.72,.56,.95));
                    float pulse=j<3?1.+pulseStrength*audioBands[j]*1.8:1.;
                    extra+=tint*exp(-length(pos-lp)*.75)*pulse*.65;
                }
                vec3 lit=base*(.45+.75*n)+fogLight*(corrupt==1?1.:.38)*(ca*la+cb*lb+extra);
                cloud+=trans*alpha*lit;
                trans*=1.-alpha;
                if(trans<.02)break;
            }
        }
    }
    fragColor=vec4(col*trans+cloud,scene.a*trans);
}