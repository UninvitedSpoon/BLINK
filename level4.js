
// ------------------------------------------------------------------------------------------------------
// Section 1: Create the offscreen renderer and post-processing resources

// Create the offscreen renderer and post-processing resources.
// param:
// gl = WebGL2 context; helpers = WebGL utility functions
// returns:
// Promise for scene renderer
export async function createSceneRenderer(gl, helpers)
{
    const { createProgram, loadText, loadImage } = helpers;
    const fullscreen = `#version 300 es
 out vec2 uv;void main(){vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));uv=p;gl_Position=vec4(p*2.-1.,0,1);}`;
    const post = createProgram(gl, fullscreen, `#version 300 es
 precision highp float;in vec2 uv;out vec4 fragColor;uniform sampler2D image,glow;uniform vec2 stepUV;uniform int mode;uniform float strength,glitch,clock;
 vec3 bars(vec2 p,float seed){float row=floor(p.y*46.);float r=fract(sin(row*73.13+seed*19.1)*43758.5);float x=fract(sin(row*17.7+seed*3.1)*15731.);float len=.08+.55*fract(r*19.7);float bar=step(.70,r)*step(x,p.x)*step(p.x,x+len)*step(.13,fract(p.y*46.))*step(fract(p.y*46.),.78);return (r>.85?vec3(.55,.12,1.):vec3(.70,.92,.12))*bar;}
 vec3 splitBars(vec2 p,float seed){float offset=.008+.012*fract(sin(seed*13.7)*43758.5);return vec3(bars(p+vec2(offset,0),seed).r,bars(p,seed).g,bars(p-vec2(offset,0),seed).b);}
 void main(){vec3 c=texture(image,uv).rgb;if(mode==0){fragColor=vec4(max(c-vec3(.65),0.)*texture(image,uv).a,1);return;}if(mode==1){vec3 b=c*.227027;for(int i=1;i<=4;i++){float w=i==1?.1945946:i==2?.1216216:i==3?.054054:.016216; b+=(texture(image,uv+stepUV*float(i)).rgb+texture(image,uv-stepUV*float(i)).rgb)*w;}fragColor=vec4(b,1);return;}if(glitch>.5){float seed=floor(clock*16.);vec3 ink=splitBars(uv,seed);ink+=.28*splitBars(uv+vec2(.025,.008),seed-1.);ink+=.12*splitBars(uv-vec2(.045,.012),seed-2.);fragColor=vec4(min(ink,vec3(1)),1);return;}c+=texture(glow,uv).rgb*strength;fragColor=vec4(c,1);}`);
    const sky = createProgram(gl, fullscreen, await loadText('shaders/duality_sky.frag'));
    const panorama = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, panorama);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, await loadImage('models/dream_skybox.webp'));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const quad = gl.createVertexArray();
    const hdr = !!gl.getExtension('EXT_color_buffer_float');
    const linear = !!gl.getExtension('OES_texture_float_linear');
    let targets = [], width = 0, height = 0;

    // Allocate a framebuffer and its textures.
    // param:
    // w, h = dimensions; depth = depth texture flag
    // returns:
    // framebuffer target
    function target(w, h, depth)
    {
        const f = gl.createFramebuffer(), t = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.texImage2D(gl.TEXTURE_2D, 0, hdr ? gl.RGBA16F : gl.RGBA8, w, h, 0, gl.RGBA, hdr ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, null);
        for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, !hdr || linear ? gl.LINEAR : gl.NEAREST);
        for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
        gl.bindFramebuffer(gl.FRAMEBUFFER, f);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
        let d = null;
        if (depth)
        {
            d = gl.createTexture();
            gl.bindTexture(gl.TEXTURE_2D, d);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, w, h, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, d, 0);
        }
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw Error('Level 4 framebuffer incomplete');
        return { f, t, d, w, h };
    }

    // Resize render targets if needed and bind the scene framebuffer.
    // param:
    // none
    // returns:
    // nothing
    function begin()
    {
        if (width !== gl.canvas.width || height !== gl.canvas.height)
        {
            for (const a of targets)
            {
                gl.deleteFramebuffer(a.f);
                gl.deleteTexture(a.t);
                if (a.d) gl.deleteTexture(a.d);
            }
            width = gl.canvas.width;
            height = gl.canvas.height;
            targets = [target(width, height, true), target(Math.max(1, width >> 2), Math.max(1, height >> 2)), target(Math.max(1, width >> 2), Math.max(1, height >> 2)), target(width, height, false)];
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, targets[0].f);
        gl.viewport(0, 0, width, height);
    }
    const loc = (p, n) => gl.getUniformLocation(p, n);
    const el = id => document.getElementById(id);
    const bind = (p, n, t, i) =>
    {
        gl.activeTexture(gl.TEXTURE0 + i);
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.uniform1i(loc(p, n), i);
    };

    // Render the procedural sky and set scene uniforms.
    // param:
    // invVP = inverse view-projection; eye = camera position; clock = time; corrupt = state; lightA, lightB = lights; bands = audio bands
    // returns:
    // nothing
    function background(invVP, eye, clock, corrupt, lightA, lightB, bands)
    {
        gl.disable(gl.DEPTH_TEST);
        gl.depthMask(false);
        gl.useProgram(sky);
        gl.bindVertexArray(quad);
        gl.uniformMatrix4fv(loc(sky, 'invVP'), false, invVP);
        gl.uniform3fv(loc(sky, 'eye'), eye);
        gl.uniform3fv(loc(sky, 'lightA'), lightA);
        gl.uniform3fv(loc(sky, 'lightB'), lightB);
        gl.uniform3fv(loc(sky, 'audioBands'), bands);
        gl.uniform1f(loc(sky, 'pulseStrength'), +el('scene-pulse').value);
        gl.uniform1i(loc(sky, 'auroraEnabled'), el('scene-aurora').checked ? 1 : 0);
        gl.uniform1f(loc(sky, 'clock'), clock);
        gl.uniform1i(loc(sky, 'corrupt'), corrupt ? 1 : 0);
        gl.uniform1f(loc(sky, 'fogAmount'), +el('scene-fog').value);
        gl.uniform1f(loc(sky, 'fogLight'), +el('scene-fog-light').value);
        bind(sky, 'panorama', panorama, 0);
        gl.uniform1i(loc(sky, 'composite'), 0);
        bind(sky, 'sceneImage', panorama, 1);
        bind(sky, 'sceneDepth', panorama, 2);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.depthMask(true);
        gl.enable(gl.DEPTH_TEST);
        gl.bindVertexArray(null);
    }

    // Composite the scene, apply bloom and display the final frame.
    // param:
    // glitch = transition amount; clock = time
    // returns:
    // nothing
    function finish(glitch = 0, clock = 0)
    {
        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.BLEND);
        // Composite world-space clouds against the actual model depth, not behind it.
        gl.bindFramebuffer(gl.FRAMEBUFFER, targets[3].f);
        gl.viewport(0, 0, width, height);
        gl.useProgram(sky);
        gl.bindVertexArray(quad);
        gl.uniform1i(loc(sky, 'composite'), 1);
        bind(sky, 'panorama', panorama, 0);
        bind(sky, 'sceneImage', targets[0].t, 1);
        bind(sky, 'sceneDepth', targets[0].d, 2);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.useProgram(post);
        gl.bindVertexArray(quad);

        // Run one fullscreen post-processing pass.
        // param:
        // src, dst = render targets; mode = pass type; x, y = sample offsets
        // returns:
        // nothing
        function pass(src, dst, mode, x = 0, y = 0)
        {
            gl.bindFramebuffer(gl.FRAMEBUFFER, dst?.f ?? null);
            gl.viewport(0, 0, dst?.w ?? width, dst?.h ?? height);
            bind(post, 'image', src.t, 0);
            gl.uniform1i(loc(post, 'mode'), mode);
            gl.uniform2f(loc(post, 'stepUV'), x, y);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
        }
        bind(post, 'glow', targets[0].t, 1);
        pass(targets[3], targets[1], 0);
        for (let i = 0; i < 3; i++)
        {
            pass(targets[1], targets[2], 1, 1 / targets[1].w, 0);
            pass(targets[2], targets[1], 1, 0, 1 / targets[1].h);
        }
        bind(post, 'glow', targets[1].t, 1);
        gl.uniform1f(loc(post, 'strength'), +el('scene-bloom').value);
        gl.uniform1f(loc(post, 'glitch'), glitch);
        gl.uniform1f(loc(post, 'clock'), clock);
        pass(targets[3], null, 2);
        gl.bindVertexArray(null);
        gl.enable(gl.DEPTH_TEST);
    }
    return { begin, background, finish };
}