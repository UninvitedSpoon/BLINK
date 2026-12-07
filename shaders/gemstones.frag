#version 300 es
precision highp float;
in vec2 vTexCoord;
in vec3 vWorldNormal, vWorldPosition;
uniform sampler2D uBaseA,uNormalA,uRoughA,uMetalA,uBaseB,uNormalB,uRoughB,uMetalB;
uniform sampler2D uAOA,uAOB,uHeightA,uHeightB;
uniform sampler2D uSpecA,uSpecB;
uniform float uSpecMapStrength;
uniform float uAOStrength,uHeightScale;
uniform int uHeightMethod;
uniform bool uHasTexture;
uniform vec3 uFallbackColor,uTint,uCameraPosition,uDirectionalDirection,uPointPosition,uPointColor,uPoint2Position,uPoint2Color,uAmbientColor,uDirectionalColor;
uniform float uAmbient,uDirectional,uPoint,uPoint2,uShininess,uSpecularStrength,uDiffuse,uBlend,uScale,uRotation,uNormalStrength,uRoughStrength,uMetalStrength,uMetalBase,uRoughBase;
out vec4 fragColor;
in float vRegion;
uniform float uEffectTime,uIntensity,uFrequency,uHue,uTextureVisibility,uSensitivity,uPulse,uThreshold;
uniform vec3 uColorA,uColorB;
uniform int uMode,uMaterialA,uMaterialB;
uniform sampler2D uEffectMask;
vec3 rainbow(float h)
{
    return clamp(abs(mod(h*6.0+vec3(0.,4.,2.),6.)-3.)-1.,0.,1.);
}
// Reconstruct tangent space from world-position and UV derivatives.
mat3 tangentFrame(vec3 N, vec2 uv)
{
    vec3 px=dFdx(vWorldPosition), py=dFdy(vWorldPosition);
    vec2 tx=dFdx(uv), ty=dFdy(uv);
    float det=tx.x*ty.y-tx.y*ty.x;
    if(abs(det)<1e-10) return mat3(vec3(0.0),vec3(0.0),N);
    vec3 T=(px*ty.y-py*tx.y)/det;
    vec3 B=(py*tx.x-px*ty.x)/det;
    T-=N*dot(N,T);
    if(length(T)<1e-8 || length(B)<1e-8) return mat3(vec3(0.0),vec3(0.0),N);
    T=normalize(T);
    B=normalize(cross(N,T))*sign(dot(cross(N,T),B));
    return mat3(T,B,N);
}
// White height is the reference surface; darker areas are recessed.
float depthAt(vec2 uv, vec2 dx, vec2 dy)
{
    return 1.0-mix(textureGrad(uHeightA,uv,dx,dy).r,textureGrad(uHeightB,uv,dx,dy).r,uBlend);
}
vec2 parallaxUV(vec2 uv, vec3 viewTS, vec2 dx, vec2 dy)
{
    if(!uHasTexture || uHeightScale<=0.0 || viewTS.z<=0.0) return uv;
    vec2 offset=viewTS.xy/max(viewTS.z,0.15)*uHeightScale*smoothstep(0.0,0.2,viewTS.z);
    if(uHeightMethod==0) return uv-offset*depthAt(uv,dx,dy);
    float layers=mix(32.0,8.0,clamp(viewTS.z,0.0,1.0));
    float stepDepth=1.0/layers;
    vec2 stepUV=offset/layers;
    vec2 pos=uv;
    float layer=0.0, depth=depthAt(pos,dx,dy);
    for(int i=0;i<32;i++)
    {
        if(layer>=depth) break;
        pos-=stepUV;
        layer+=stepDepth;
        depth=depthAt(pos,dx,dy);
    }
    if(layer==0.0) return uv;
    vec2 prev=pos+stepUV;
    float after=layer-depth;
    float before=depthAt(prev,dx,dy)-(layer-stepDepth);
    return mix(pos,prev,clamp(after/max(after+before,1e-6),0.0,1.0));
}
vec3 contribution(vec3 N,vec3 L,vec3 V,vec3 base,vec3 color,float intensity,float metal,float exponent,vec3 specMap)
{
    float diffuse=max(dot(N,L),0.0);
    vec3 halfVector=L+V;
    float spec=diffuse>0.0 && length(halfVector)>1e-6 ? pow(max(dot(N,normalize(halfVector)),0.0),exponent):0.0;
    return color*intensity*(base*diffuse*uDiffuse*(1.0-metal)+mix(vec3(1.0),base,metal)*spec*uSpecularStrength*specMap);
}
vec3 pointLight(vec3 N,vec3 V,vec3 base,vec3 pos,vec3 color,float power,float metal,float exponent,vec3 specMap)
{
    vec3 delta=pos-vWorldPosition;
    float d=length(delta);
    return contribution(N,delta/max(d,1e-6),V,base,color,power/(1.0+0.2*d+0.15*d*d),metal,exponent,specMap);
}
void main()
{
    float c=cos(uRotation),s=sin(uRotation);
    vec2 uv=mat2(c,s,-s,c)*(vTexCoord-0.5)*uScale+0.5;
    vec3 N=normalize(vWorldNormal);
    if(!gl_FrontFacing) N=-N;
    vec3 V=normalize(uCameraPosition-vWorldPosition);
    vec2 dx=dFdx(uv),dy=dFdy(uv);
    mat3 frame=tangentFrame(N,uv);
    uv=parallaxUV(uv,transpose(frame)*V,dx,dy);
    vec3 base=mix(textureGrad(uBaseA,uv,dx,dy).rgb,textureGrad(uBaseB,uv,dx,dy).rgb,uBlend);
    vec3 mapN=mix(textureGrad(uNormalA,uv,dx,dy).rgb,textureGrad(uNormalB,uv,dx,dy).rgb,uBlend)*2.0-1.0;
    mapN=normalize(vec3(mapN.xy*uNormalStrength,max(mapN.z,0.01)));
    float rough=mix(textureGrad(uRoughA,uv,dx,dy).r,textureGrad(uRoughB,uv,dx,dy).r,uBlend);
    float metal=mix(textureGrad(uMetalA,uv,dx,dy).r,textureGrad(uMetalB,uv,dx,dy).r,uBlend);
    vec3 perturbed=normalize(frame*mapN);
    if(uHasTexture && uNormalStrength>0.0) N=perturbed;
    base=(uHasTexture?base:uFallbackColor)*uTint;
    rough=mix(uRoughBase,rough,uHasTexture?uRoughStrength:0.0);
    metal=mix(uMetalBase,metal,uHasTexture?uMetalStrength:0.0);
    float exponent=clamp(uShininess*exp2((0.5-rough)*6.0),2.0,512.0);
    float ao=mix(textureGrad(uAOA,uv,dx,dy).r,textureGrad(uAOB,uv,dx,dy).r,uBlend);
    ao=mix(1.0,ao,uHasTexture?uAOStrength:0.0);
    vec3 specMap=mix(textureGrad(uSpecA,uv,dx,dy).rgb,textureGrad(uSpecB,uv,dx,dy).rgb,uBlend);
    specMap=mix(vec3(1.0),specMap,uHasTexture?uSpecMapStrength:0.0);
    vec3 result=base*uAmbient*uAmbientColor*ao;
    result+=contribution(N,normalize(uDirectionalDirection),V,base,uDirectionalColor,uDirectional,metal,exponent,specMap);
    result+=pointLight(N,V,base,uPointPosition,uPointColor,uPoint,metal,exponent,specMap);
    result+=pointLight(N,V,base,uPoint2Position,uPoint2Color,uPoint2,metal,exponent,specMap);
    if(uHasTexture)
    {
        vec2 mask=texture(uEffectMask,uv).rg;
        float weight=(uMaterialA==1?1.-uBlend:0.)+(uMaterialB==1?uBlend:0.);
        float gem=mask.r*weight;
        vec3 glow=base;
        if(uMode==1) glow=uColorA;
        if(uMode==2||uMode==3) glow=rainbow(mask.g*uFrequency+uHue+(uMode==3?uEffectTime:0.));
        if(uMode==1||uMode==2||uMode==3)
        {
            float detail=max(max(base.r,base.g),base.b);
            glow=glow*detail;
            vec3 recolored=glow;
            vec3 lit= recolored*uAmbient*uAmbientColor*ao;
            lit+=contribution(N,normalize(uDirectionalDirection),V,recolored,uDirectionalColor,uDirectional,metal,exponent,specMap);
            lit+=pointLight(N,V,recolored,uPointPosition,uPointColor,uPoint,metal,exponent,specMap);
            lit+=pointLight(N,V,recolored,uPoint2Position,uPoint2Color,uPoint2,metal,exponent,specMap);
            result=mix(result,lit,gem);
        }
        float pulse=uMode==4?mix(1.,0.5+0.5*sin(uEffectTime*6.283+mask.g*6.283),uPulse):1.;
        result=mix(result,result*uTextureVisibility,weight*(1.-mask.r))+glow*gem*uIntensity*pulse;
    }
    fragColor=vec4(result,1.0);
}