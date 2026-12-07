import { setupAudio } from './audio.js';
import { createSceneRenderer } from './level4.js';
// main.js — STUDENT FILE. Loads a model and its texture, then draws it every frame.
//
// Read this file top to bottom: main() runs the startup steps in order,
// loadModel() shows how we wait for files, and render() draws one frame.

import { parseOBJ } from './obj-loader.js';
import
    {
        loadText, loadImage, showError, getWebGL2Context, resizeCanvasToDisplaySize,
        createProgram, getUniforms, createAttributeBuffer, createIndexBuffer, createTexture,
        OrbitCamera,
    } from './helpers.js';

const { mat3, mat4 } = glMatrix;

// -----------------------------------------------------------------------------
// Settings

// Each entry in the model dropdown (index.html) must have a matching key here.
const MODELS = {
    spot: { obj: 'models/spot.obj', texture: 'models/spot_texture.webp' },
    teapot: { obj: 'models/teapot.obj', texture: 'models/bricks.webp' },
    helios: { obj: 'models/helios.obj' },
    sphere: { procedural: true }
};

// Must match the layout(location = N) numbers in shaders/basic.vert.
// Add future texture choices here and in the HTML dropdown.
const MATERIALS = {
    dark_stone: ['Asphalt_002_COLOR.jpg', 'Asphalt_002_NORM.jpg', 'Asphalt_002_ROUGH.jpg', null, 'Asphalt_002_OCC.jpg', 'Asphalt_002_DISP.png'],
    white_marble: ['White_Marble_002_COLOR.jpg', 'White_Marble_002_NRM.jpg', null, null, 'White_Marble_002_OCC.jpg', 'White_Marble_002_DISP.jpg', 'White_Marble_002_SPEC.jpg'],
    "bricks": [
        "bricks.webp"
    ],
    "spot": [
        "spot_texture.webp"
    ],
    "green_marble": [
        "Green_Marble_Gold_Encrusted_001_basecolor.png",
        "Green_Marble_Gold_Encrusted_001_normal.png",
        "Green_Marble_Gold_Encrusted_001_roughness.png",
        "Green_Marble_Gold_Encrusted_001_metallic.png",
        "Green_Marble_Gold_Encrusted_001_ambientOcclusion.png",
        "Green_Marble_Gold_Encrusted_001_height.png"
    ],
    "red_marble": [
        "Marble_Red_004_basecolor.jpg",
        "Marble_Red_004_normal.jpg",
        "Marble_Red_004_roughness.jpg",
        null,
        "Marble_Red_004_ambientOcclusion.jpg",
        "Marble_Red_004_height.png"
    ],
    "gems": [
        "Encrusted_Gems_002_COLOR.jpg",
        "Encrusted_Gems_002_NORM.jpg",
        "Encrusted_Gems_002_ROUGH.jpg",
        null,
        "Encrusted_Gems_002_OCC.jpg",
        "Encrusted_Gems_002_DISP.png"
    ],
    "ripples": [
        "Abstract_004_COLOR.jpg",
        "Abstract_004_NRM.jpg",
        null,
        null,
        "Abstract_004_OCC.jpg",
        "Abstract_004_DISP.png",
        "Abstract_004_SPEC.jpg"
    ],
    "organic": [
        "Abstract_Organic_005_basecolor.jpg",
        "Abstract_Organic_005_normal.jpg",
        "Abstract_Organic_005_roughness.jpg",
        null,
        "Abstract_Organic_005_ambientOcclusion.jpg",
        "Abstract_Organic_005_height.png"
    ]
};
const BASIC = { charcoal: ['#18191c', .88, 0, .12, 8], ceramic: ['#f2f0eb', .18, 0, .85, 96], silver: ['#c4c9d0', .12, 1, 1, 128], matte_white: ['#e8e8e8', .9, 0, .1, 8] };
const materialFields = ['tint', 'rough-base', 'metal-base', 'specular', 'shininess', 'diffuse'];
let activeBasic = null, savedTextured = null;

// ------------------------------------------------------------------------------------------------------
// Section 1: Apply a basic material preset

// Apply a basic material preset.
// param:
// key = material preset key
// returns:
// nothing
function applyBasic(key)
{
    const b = BASIC[key];
    if (b && !activeBasic) savedTextured = { values: materialFields.map(id => document.getElementById(id).value), preset: document.getElementById('preset').value };
    if (b && activeBasic === key) return;
    const values = b ? [...b, 1] : activeBasic ? savedTextured?.values : null;
    if (values)
    {
        materialFields.forEach((id, i) =>
        {
            const el = document.getElementById(id);
            el.value = values[i];
            el.dispatchEvent(new Event('input'));
        });
        document.getElementById('preset').value = b ? 'Custom' : savedTextured.preset;
    }
    activeBasic = b ? key : null;
}
const textureCache = new Map();
let fallbackTextures;
const ATTRIB = { position: 0, normal: 1, texCoord: 2 };

const BACKGROUND_COLOR = [0.035, 0.035, 0.045, 1.0];
const FALLBACK_COLOR = [0.72, 0.72, 0.72]; // neutral untextured material
const FIELD_OF_VIEW = (45 * Math.PI) / 180;

// A float has about 7 significant digits. If time grew forever, animations in
// the shader would get choppy after a few hours, so we wrap it around instead.
const TIME_WRAP_SECONDS = 1000;

// -----------------------------------------------------------------------------
// State shared between the functions below

let sceneRenderer;
let gl;              // the WebGL2 context
const programs = {};
let effectMasks = {};
let effectTimes = {};
let lastFrame = null;
let modelRotation = mat4.create();
let program;         // the compiled shader program
let uniforms;        // uniform locations, by name
let camera;          // OrbitCamera from helpers.js
let currentModel = null; // what render() draws: { vao, indexCount, texture, hasUVs, buffers }
let latestLoadId = 0;    // see loadModel()

// -----------------------------------------------------------------------------
// Startup

// main() is async, so any error inside it becomes a rejected Promise.
// .catch(showError) puts that error on the page instead of failing silently.
const range = (key, label, min, max, step, value) => ({ key, label, min, max, step, value });
const choice = (label, options) => ({ key: 'mode', label, options });
const col = (key, label, value) => ({ key, label, value, color: true });
const intensity = range('intensity', 'Intensity', 0, 3, .05, 1.2), frequency = range('frequency', 'Frequency', .2, 8, .1, 1.4), hue = range('hue', 'Hue offset', 0, 1, .01, 0), visibility = range('visibility', 'Surface brightness', 0, 1, .01, .35), pulse = range('pulse', 'Pulse strength', 0, 1, .01, .7);
const EFFECTS = {
    iridescence: { static: true, name: 'Iridescence', texture: 'ceramic', controls: [range('intensity', 'Pearlescence', 0, 2, .05, 1.15), range('frequency', 'Film frequency', .2, 4, .1, 1.2), hue, range('sensitivity', 'Angle sensitivity', .1, 4, .1, 1), range('visibility', 'Pastel softness', 0, 1, .01, .35)] },
    neon_silhouette: { name: 'Neon Silhouette', texture: 'charcoal', speed: .05, controls: [col('colorA', 'Primary color', '#ed289f'), col('colorB', 'Secondary color', '#00b8e6'), col('colorC', 'Rim color', '#ff2445'), range('intensity', 'Primary intensity', 0, 2, .05, .8), range('sensitivity', 'Secondary intensity', 0, 2, .05, .6), range('pulse', 'Rim intensity', 0, 2, .05, .4), range('frequency', 'Rim falloff', .2, 8, .1, 3), range('visibility', 'Ambient brightness', 0, 1, .01, .1), hue] },
    gemstones: { name: 'Prismatic Gemstones', texture: 'gems', controls: [choice('Gem color', ['Original', 'Solid', 'Multicolor', 'Rainbow cycle', 'Color pulse']), col('colorA', 'Gem color', '#00ccff'), intensity, frequency, hue, range('visibility', 'Surface brightness', 0, 1, .01, .89), pulse] },
    molten_marble: { name: 'Molten Marble', texture: 'red_marble', controls: [col('colorA', 'Vein color', '#ff6500'), intensity, frequency, visibility, pulse, range('threshold', 'Red vein threshold', .02, .8, .01, .2)] },
    prismatic_elevation: { name: 'Elevation Pulse', texture: 'ripples', controls: [choice('Direction', ['Upward', 'Downward']), col('colorA', 'Dark blue', '#173c75'), col('colorB', 'Light blue', '#80cfff'), range('intensity', 'Pulse intensity', 0, 1, .01, .65), range('frequency', 'Pulse frequency', .2, 8, .1, 1.5), range('visibility', 'Original texture visibility', 0, 1, .01, .55)] }
};

// ------------------------------------------------------------------------------------------------------
// Section 2: Build the custom effect controls

// Build the custom effect controls.
// param:
// none
// returns:
// nothing
function setupEffects()
{
    const select = document.getElementById('active-effect'), host = document.getElementById('effect-controls');
    for (const [key, e] of Object.entries(EFFECTS))
    {
        select.add(new Option(e.name, key));
        const group = document.createElement('fieldset');
        group.id = 'effect-group-' + key;
        group.hidden = true;
        for (const c of [...e.controls, ...(e.static ? [] : [range('speed', 'Animation speed', 0, 2, .01, e.speed ?? .2)])])
        {
            const label = document.createElement('label');
            label.textContent = c.label;
            let input;
            if (c.options)
            {
                input = document.createElement('select');
                c.options.forEach((s, i) => input.add(new Option(s, i)));
            } else 
            {
                input = document.createElement('input');
                input.type = c.color ? 'color' : 'range';
                if (!c.color) Object.assign(input, { min: c.min, max: c.max, step: c.step });
                input.value = c.value;
            }
            input.id = key + '-' + c.key;
            label.append(input);
            group.append(label);
        }
        const label = document.createElement('label');
        label.className = 'check';
        const check = document.createElement('input');
        check.type = 'checkbox';
        check.id = key + '-animate';
        check.checked = true;
        label.append(check, 'Enable animation');
        if (!e.static) group.append(label);
        const reset = document.createElement('button');
        reset.textContent = 'Reset effect settings';
        reset.onclick = () =>
        {
            for (const c of [...e.controls, ...(e.static ? [] : [range('speed', '', 0, 2, .01, e.speed ?? .2)])])
            {
                const input = document.getElementById(key + '-' + c.key);
                input.value = c.options ? 0 : c.value;
                input.dispatchEvent(new Event('input'));
            }
            check.checked = true;
            effectTimes[key] = 0;
        };
        group.append(reset);
        host.append(group);
    }
    select.onchange = () =>
    {
        for (const key of Object.keys(EFFECTS)) document.getElementById('effect-group-' + key).hidden = key !== select.value;
        const e = EFFECTS[select.value];
        if (e?.texture && document.getElementById('auto-texture').checked)
        {
            const t = document.getElementById('texture-select');
            if (!(select.value === 'molten_marble' && t.value === 'green_marble')) t.value = e.texture;
            document.getElementById('blend').value = 0;
            document.getElementById('blend').dispatchEvent(new Event('input'));
            document.getElementById('texturing').checked = true;
            t.dispatchEvent(new Event('change'));
        }
    };
}

main().catch(showError);

// ------------------------------------------------------------------------------------------------------
// Section 3: Initialize WebGL, resources and the rendering loop

// Initialize WebGL, resources and the rendering loop.
// param:
// none
// returns:
// Promise for initialization
async function main() 
{
    const canvas = document.getElementById('canvas');
    gl = getWebGL2Context(canvas);
    gl.enable(gl.DEPTH_TEST);
    // Back-face culling stays OFF: the teapot has open edges (around the lid and
    // spout), and culling would make the inside of those openings disappear.

    // Step 1: load both shader files *at the same time*, then wait for both.
    // Promise.all resolves when every promise in the list has resolved.
    const vertexSource = await loadText('shaders/basic.vert');
    const shaderNames = ['basic', ...Object.keys(EFFECTS)];
    await Promise.all(shaderNames.map(async name => 
    {
        const source = await loadText(`shaders/${name}.frag`);
        const compiled = createProgram(gl, vertexSource, source);
        const locations = getUniforms(gl, compiled, [
            'uModel', 'uView', 'uProjection', 'uNormalMatrix',
            'uTexture', 'uHasTexture', 'uFallbackColor', 'uTime',
            'uCameraPosition', 'uAmbient', 'uDirectional', 'uPoint', 'uPointColor',
            'uShininess', 'uDirectionalDirection', 'uPointPosition', 'uSpecularStrength',
            ...['uBaseA', 'uNormalA', 'uRoughA', 'uMetalA', 'uAOA', 'uHeightA', 'uSpecA', 'uBaseB', 'uNormalB', 'uRoughB', 'uMetalB', 'uAOB', 'uHeightB', 'uSpecB', 'uBlend', 'uScale', 'uRotation', 'uNormalStrength', 'uRoughStrength', 'uMetalStrength', 'uDiffuse', 'uTint', 'uAmbientColor', 'uDirectionalColor', 'uPoint2', 'uPoint2Color', 'uPoint2Position', 'uMetalBase', 'uRoughBase', 'uAOStrength', 'uHeightScale', 'uHeightMethod', 'uSpecMapStrength'].map(x => x),
            , ...['uEffectTime', 'uIntensity', 'uFrequency', 'uHue', 'uTextureVisibility', 'uSensitivity', 'uPulse', 'uThreshold', 'uColorA', 'uColorB', 'uColorC', 'uMode', 'uMaterialA', 'uMaterialB', 'uEffectMask', 'uCorruptRim']]);
        programs[name] = { program: compiled, uniforms: locations };
    }));
    effectMasks.gemstones = await loadImage('models/gem_regions.png').then(img => createTexture(gl, img));
    gl.bindTexture(gl.TEXTURE_2D, effectMasks.gemstones);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

    camera = new OrbitCamera(canvas);
    const originalReset = camera.reset.bind(camera);
    camera.reset = () =>
    {
        originalReset();
        if (document.getElementById('scene-select').value === 'vapor') camera.distance = 5.8;
    };
    fallbackTextures = [[184, 184, 184, 255], [128, 128, 255, 255], [128, 128, 128, 255], [0, 0, 0, 255], [255, 255, 255, 255], [255, 255, 255, 255], [255, 255, 255, 255]].map(makeSolid);
    setupEffects();
    setupUI();
    sceneRenderer = await createSceneRenderer(gl, { createProgram, loadText, loadImage });
    setupScenes();

    // Step 2: load the first model. `await` pauses main() here until the OBJ
    // file AND its texture image have both arrived, so render() never runs
    // with a missing texture (the classic "black model" bug).
    const modelSelect = document.getElementById('model-select');
    applyBasic(document.getElementById('texture-select').value);
    await loadModel(modelSelect.value);

    // Step 3: hook up the page controls.
    modelSelect.addEventListener('change', () => 
    {
        loadModel(modelSelect.value).catch(showError);
    });
    document.getElementById('reset-view').addEventListener('click', () => camera.reset());

    for (const id of ['texture-select', 'texture-secondary']) document.getElementById(id).addEventListener('change', () => 
    {
        if (id === 'texture-select') applyBasic(document.getElementById(id).value);
        loadModel(modelSelect.value, false).catch(showError);
    });

    // Step 4: everything is ready, so start drawing.
    requestAnimationFrame(render);
}

// -----------------------------------------------------------------------------
// Loading a model

/** Generate a unit UV sphere with smooth normals and outward-facing triangles. */

// ------------------------------------------------------------------------------------------------------
// Section 4: Generate the sphere mesh

// Generate the sphere mesh.
// param:
// latitudes, longitudes = subdivision counts
// returns:
// mesh data
function generateSphere(latitudes = 128, longitudes = 128) 
{
    const positions = [], normals = [], uvs = [], indices = [];
    for (let i = 0; i <= latitudes; i++) 
    {
        const theta = Math.PI * i / latitudes;
        for (let j = 0; j <= longitudes; j++) 
        {
            const phi = 2 * Math.PI * j / longitudes;
            const x = Math.sin(theta) * Math.cos(phi);
            const y = Math.cos(theta);
            const z = Math.sin(theta) * Math.sin(phi);
            positions.push(x, y, z);
            normals.push(x, y, z);
            uvs.push(j / longitudes, 1 - i / latitudes);
        }
    }
    const stride = longitudes + 1;
    for (let i = 0; i < latitudes; i++) 
    {
        for (let j = 0; j < longitudes; j++) 
        {
            const a = i * stride + j, b = a + stride;
            if (i !== 0) indices.push(a, a + 1, b);
            if (i !== latitudes - 1) indices.push(a + 1, b + 1, b);
        }
    }
    return {        
positions: new Float32Array(positions), normals: new Float32Array(normals),
        uvs: new Float32Array(uvs), indices: new Uint32Array(indices), hasUVs: true    
};
}

// ------------------------------------------------------------------------------------------------------
// Section 5: Load and upload the selected model and materials

// Load and upload the selected model and materials.
// param:
// name = model key; resetView = reset camera flag
// returns:
// Promise for model loading
async function loadModel(name, resetView = true) 
{
    const files = MODELS[name];
    if (!files) throw new Error(`No model named "${name}" in MODELS (main.js).`);

    // If the user picks another model before this one finishes loading, the
    // newer request should win. Each call takes a ticket number; when the files
    // arrive we check that our ticket is still the latest.
    const loadId = ++latestLoadId;
    setStatus(`Loading ${name}…`);

    const keyA = document.getElementById('texture-select').value, keyB = document.getElementById('texture-secondary').value;
    const [mesh, mapsA, mapsB] = await Promise.all([
        files.procedural ? generateSphere() : loadText(files.obj).then(parseOBJ), loadMaterial(document.getElementById('texture-select').value, name),
        loadMaterial(document.getElementById('texture-secondary').value, name)
    ]);
    if (loadId !== latestLoadId) return; // a newer loadModel() call took over

    const newModel = uploadModel(mesh, mapsA, mapsB);

    // Swap in the new model only now that it is complete. Until this line,
    // render() keeps drawing the previous one.
    if (currentModel) deleteModel(currentModel);
    currentModel = newModel;
    currentModel.keyA = keyA;
    currentModel.keyB = keyB;
    currentModel.hasUVs = mesh.hasUVs;
    if (resetView) camera.reset();

    const triangles = mesh.indices.length / 3;
    const vertices = mesh.positions.length / 3;
    setStatus(`${name}: ${triangles.toLocaleString()} triangles, ${vertices.toLocaleString()} vertices`);
}

/** Copy mesh data and the texture image into GPU memory. */

// ------------------------------------------------------------------------------------------------------
// Section 6: Upload mesh attributes and texture maps to WebGL

// Upload mesh attributes and texture maps to WebGL.
// param:
// mesh = geometry; mapsA, mapsB = material maps
// returns:
// GPU model data
function uploadModel(mesh, mapsA, mapsB) 
{
    // A vertex array object (VAO) records which buffers feed which attributes,
    // so drawing later only needs gl.bindVertexArray(vao).
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const buffers = [
        createAttributeBuffer(gl, ATTRIB.position, mesh.positions, 3),
        createAttributeBuffer(gl, ATTRIB.normal, mesh.normals, 3),
        createAttributeBuffer(gl, ATTRIB.texCoord, mesh.uvs, 2),
        createAttributeBuffer(gl, 3, Float32Array.from({ length: mesh.positions.length / 3 }, (_, i) => mesh.positions[i * 3] >= 0 ? 1 : 0), 1),
        createIndexBuffer(gl, mesh.indices),
    ];
    gl.bindVertexArray(null);

    return {
        vao,
        buffers,
        indexCount: mesh.indices.length,
        mapsA, mapsB,
        hasUVs: mesh.hasUVs,
    };
}

/** Free the GPU memory of a model we no longer draw. */

// ------------------------------------------------------------------------------------------------------
// Section 7: Release model GPU resources

// Release model GPU resources.
// param:
// model = GPU model data
// returns:
// nothing
function deleteModel(model) 
{
    gl.deleteVertexArray(model.vao);
    model.buffers.forEach((buffer) => gl.deleteBuffer(buffer));
    // Material textures are cached and shared across models.
}

// ------------------------------------------------------------------------------------------------------
// Section 8: Update the status text

// Update the status text.
// param:
// text = status message
// returns:
// nothing
function setStatus(text) 
{
    document.getElementById('status').textContent = text;
}

// -----------------------------------------------------------------------------
// Drawing

// The browser calls render() once per screen refresh (usually 60 times a
// second) and passes the time in milliseconds since the page loaded.

// ------------------------------------------------------------------------------------------------------
// Section 9: Draw a frame using the selected scene and material

// Draw a frame using the selected scene and material.
// param:
// timeMs = animation timestamp in milliseconds
// returns:
// nothing
function render(timeMs) 
{
    resizeCanvasToDisplaySize(gl.canvas);
    const scene = document.getElementById('scene-select').value;
    if (scene === 'vapor') sceneRenderer.begin();
    updateVapor(timeMs, scene);

    gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);
    gl.clearColor(...BACKGROUND_COLOR);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    // --- Matrices ---
    // The loader already centered the model and scaled it to fit in [-1, 1],
    // so the model matrix starts as the identity.
    const dt = lastFrame === null ? 0 : Math.min((timeMs - lastFrame) / 1000, 0.1);
    lastFrame = timeMs;
    if (document.getElementById('spin-enabled').checked)
    {
        const axis = document.getElementById('spin-axis').value;
        const angle = dt * Number(document.getElementById('spin-speed').value) * Math.PI / 180;
        const step = mat4.create();
        mat4.rotate(step, step, angle, axis === 'x' ? [1, 0, 0] : axis === 'y' ? [0, 1, 0] : [0, 0, 1]);
        mat4.multiply(modelRotation, step, modelRotation);
    }
    const model = modelRotation;
    const view = camera.getViewMatrix();
    const aspect = gl.canvas.width / gl.canvas.height;
    const projection = mat4.perspective(mat4.create(), FIELD_OF_VIEW, aspect, 0.05, 100);
    // Normals need the inverse transpose of the model matrix so they stay
    // perpendicular to the surface under non-uniform scaling.
    const normalMatrix = mat3.normalFromMat4(mat3.create(), model);
    if (scene === 'vapor') 
    {
        const inv = mat4.invert(mat4.create(), mat4.multiply(mat4.create(), projection, view));
        sceneRenderer.background(inv, camera.getPosition(), sceneClock, corrupt, [Math.cos(sceneClock * .24) * 2, -1.05, Math.sin(sceneClock * .24) * 2], [Math.cos(-sceneClock * .24 + 2.4) * 2, -1.05, Math.sin(-sceneClock * .24 + 2.4) * 2], readAudio());
    }

    const effect = scene === 'vapor' ? (corrupt ? 'basic' : 'iridescence') : document.getElementById('active-effect').value;
    ({ program, uniforms } = programs[effect]);
    gl.useProgram(program);
    gl.uniform1f(uniforms.uCorruptRim, scene === 'vapor' && corrupt ? 1 : 0);
    gl.uniformMatrix4fv(uniforms.uModel, false, model);
    gl.uniformMatrix4fv(uniforms.uView, false, view);
    gl.uniformMatrix4fv(uniforms.uProjection, false, projection);
    gl.uniformMatrix3fv(uniforms.uNormalMatrix, false, normalMatrix);
    gl.uniform1f(uniforms.uTime, (timeMs / 1000) % TIME_WRAP_SECONDS);

    const number = id => Number(document.getElementById(id).value);
    const checked = id => document.getElementById(id).checked;
    const color = id => [1, 3, 5].map(i => parseInt(document.getElementById(id).value.slice(i, i + 2), 16) / 255);
    const f = (name, value) => gl.uniform1f(uniforms[name], value);
    const v = (name, value) => gl.uniform3fv(uniforms[name], value);
    const names = ['uBaseA', 'uNormalA', 'uRoughA', 'uMetalA', 'uAOA', 'uHeightA', 'uSpecA', 'uBaseB', 'uNormalB', 'uRoughB', 'uMetalB', 'uAOB', 'uHeightB', 'uSpecB'];
    [...(scene === 'vapor' && dualityMaps ? dualityMaps[corrupt ? 1 : 0] : currentModel.mapsA), ...currentModel.mapsB].forEach((tex, i) =>
    {
        gl.activeTexture(gl.TEXTURE0 + i);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.uniform1i(uniforms[names[i]], i);
    });
    gl.uniform1i(uniforms.uHasTexture, (currentModel.hasUVs || !!BASIC[currentModel.keyA]) && checked('texturing'));
    v('uFallbackColor', FALLBACK_COLOR);
    v('uCameraPosition', camera.getPosition());
    for (const [u, id] of [['uBlend', 'blend'], ['uScale', 'scale'], ['uShininess', 'shininess'], ['uSpecularStrength', 'specular'], ['uDiffuse', 'diffuse'], ['uMetalBase', 'metal-base'], ['uRoughBase', 'rough-base']]) f(u, scene === 'vapor' && corrupt ? ({ blend: 0, scale: 2.25, shininess: 12, specular: .10, 'metal-base': 0, 'rough-base': .9, diffuse: 1 }[id] ?? number(id)) : number(id));
    f('uRotation', number('rotation') * Math.PI / 180);
    for (const [u, id] of [['uNormalStrength', 'normal'], ['uRoughStrength', 'rough'], ['uMetalStrength', 'metal']]) f(u, checked(id + '-enabled') && (!BASIC[currentModel.keyA] || (scene === 'vapor' && corrupt)) ? number(id + '-strength') : 0);
    f('uSpecMapStrength', checked('spec-map-enabled') ? number('spec-map-strength') : 0);
    f('uAOStrength', checked('ao-enabled') ? number('ao-strength') : 0);
    f('uHeightScale', checked('height-enabled') ? number('height-scale') : 0);
    gl.uniform1i(uniforms.uHeightMethod, number('height-method'));
    v('uTint', scene === 'vapor' && corrupt ? [.85, .85, .88] : color('tint'));
    for (const [u, id] of [['uAmbient', 'ambient'], ['uDirectional', 'directional'], ['uPoint', 'point'], ['uPoint2', 'point2']]) f(u, checked(id + '-enabled') ? number(id) * (scene === 'studio' ? 1.6 : 1) : 0);
    for (const [u, id] of [['uAmbientColor', 'ambient-color'], ['uDirectionalColor', 'directional-color'], ['uPointColor', 'point-color'], ['uPoint2Color', 'point2-color']]) v(u, color(id));
    const az = number('azimuth') * Math.PI / 180, el = number('elevation') * Math.PI / 180;
    v('uDirectionalDirection', [Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)]);
    for (const [u, id] of [['uPointPosition', 'point'], ['uPoint2Position', 'point2']]) v(u, ['x', 'y', 'z'].map(axis => number(id + '-' + axis)));

    if (effect !== 'basic') 
    {
        const e = EFFECTS[effect], val = k => document.getElementById(effect + '-' + k);
        effectTimes[effect] = (effectTimes[effect] || 0) + (val('animate')?.checked ? dt * Number(val('speed').value) : 0);
        f('uEffectTime', effectTimes[effect]);
        for (const [k, u, def] of [['intensity', 'uIntensity', 1], ['frequency', 'uFrequency', 1], ['hue', 'uHue', 0], ['visibility', 'uTextureVisibility', 0.3], ['sensitivity', 'uSensitivity', 1], ['pulse', 'uPulse', 0.7], ['threshold', 'uThreshold', 0.2]]) f(u, val(k) ? Number(val(k).value) : def);
        for (const [k, u] of [['colorA', 'uColorA'], ['colorB', 'uColorB'], ['colorC', 'uColorC']]) v(u, val(k) ? color(effect + '-' + k) : [1, 1, 1]);
        gl.uniform1i(uniforms.uMode, val('mode') ? Number(val('mode').value) : 0);
        const materialCode = k => ({ gems: 1, green_marble: 3, red_marble: 4 }[k] || 0);
        gl.uniform1i(uniforms.uMaterialA, materialCode(currentModel.keyA));
        gl.uniform1i(uniforms.uMaterialB, materialCode(currentModel.keyB));
        gl.activeTexture(gl.TEXTURE0 + 14);
        gl.bindTexture(gl.TEXTURE_2D, effectMasks[effect] || fallbackTextures[0]);
        gl.uniform1i(uniforms.uEffectMask, 14);
    }

    // --- Draw ---
    gl.bindVertexArray(currentModel.vao);
    const draw = () => gl.drawElements(gl.TRIANGLES, currentModel.indexCount, gl.UNSIGNED_INT, 0);
    draw();
    gl.bindVertexArray(null);

    if (scene === 'vapor') sceneRenderer.finish(glitch, sceneClock);
    requestAnimationFrame(render);
}

// Cache image uploads; absent optional maps use neutral data textures.

// ------------------------------------------------------------------------------------------------------
// Section 10: Create a solid-color fallback texture

// Create a solid-color fallback texture.
// param:
// pixel = RGBA values
// returns:
// WebGL texture
function makeSolid(pixel) 
{
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(pixel));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    return t;
}

// ------------------------------------------------------------------------------------------------------
// Section 11: Load the texture maps for a material

// Load the texture maps for a material.
// param:
// key = material key; model = model key
// returns:
// Promise for material maps
async function loadMaterial(key, model) 
{
    if (key === 'default') key = model === 'spot' ? 'spot' : model === 'teapot' ? 'bricks' : 'matte_white';
    if (BASIC[key]) 
    {
        if (!textureCache.has(key)) textureCache.set(key, [makeSolid([255, 255, 255, 255]), ...fallbackTextures.slice(1)]);
        return textureCache.get(key);
    }
    const paths = MATERIALS[key] || [];
    return Promise.all(fallbackTextures.map(async (fallback, i) =>
    {
        if (!paths[i]) return fallback;
        const path = 'models/' + paths[i];
        if (!textureCache.has(path)) textureCache.set(path, loadImage(path).then(img => createTexture(gl, img)).catch(err =>
        {
            textureCache.delete(path);
            throw err;
        }));
        try 
        {
            return await textureCache.get(path);
        } catch (err) 
        {
            if (i === 0) throw err;
            console.warn(err);
            return fallback;
        }
    }));
}

// ------------------------------------------------------------------------------------------------------
// Section 12: Connect the interface controls

// Connect the interface controls.
// param:
// none
// returns:
// nothing
function setupUI()
{
    document.getElementById('spin-reset').onclick = () =>
    {
        mat4.identity(modelRotation);
        document.getElementById('spin-enabled').checked = false;
    };
    for (const button of document.querySelectorAll('[data-panel]')) button.onclick = () =>
    {
        const panel = document.getElementById(button.dataset.panel);
        const open = panel.hidden;
        document.querySelectorAll('.popup').forEach(p => p.hidden = true);
        panel.hidden = !open;
    };
    for (const button of document.querySelectorAll('[data-close]')) button.onclick = () => button.closest('.popup').hidden = true;
    window.addEventListener('keydown', e =>
    {
        if (e.key === 'Escape') document.querySelectorAll('.popup').forEach(p => p.hidden = true);
    });
    for (const input of document.querySelectorAll('input[type=range]')) 
    {
        const out = document.createElement('output');
        input.after(out);
        const update = () => out.value = input.value;
        input.addEventListener('input', update);
        update();
    }
    const preset = document.getElementById('preset');
    preset.onchange = () =>
    {
        const values = { Matte: [4, .05, 1, 0, .8], Satin: [24, .35, .9, 0, .4], Glossy: [96, .8, .8, 0, .12], Metallic: [128, 1, .5, 1, .15] }[preset.value];
        if (values) ['shininess', 'specular', 'diffuse', 'metal-base', 'rough-base'].forEach((id, i) =>
        {
            const el = document.getElementById(id);
            el.value = values[i];
            el.dispatchEvent(new Event('input'));
        });
    };
    document.querySelectorAll('#material-panel input').forEach(el => el.addEventListener('change', () => preset.value = 'Custom'));
}

let studioSnapshot = null, sceneClock = 0, sceneLast = null, corrupt = false, glitch = 0, transition = null, nextSwitch = 30, dualityMaps = null;
let readAudio = () => [0, 0, 0];

// ------------------------------------------------------------------------------------------------------
// Section 13: Initialize scene switching and audio analysis

// Initialize scene switching and audio analysis.
// param:
// none
// returns:
// nothing
function setupScenes()
{
    readAudio = setupAudio();
    const selector = document.getElementById('scene-select');
    const fields = () => Array.from(document.querySelectorAll('input,select')).filter(e => e.id && !e.id.startsWith('scene-'));
    selector.onchange = () => changeScene().catch(showError);
    // Save or restore studio settings and initialize Duality.
    // param:
    // none
    // returns:
    // Promise for scene change
    async function changeScene()
    {
        const mode = selector.value;
        if (!studioSnapshot && mode !== 'studio') studioSnapshot = fields().map(e => [e.id, e.value, e.checked]);
        if (mode === 'studio' && studioSnapshot)
        {
            for (const [id, value, checked] of studioSnapshot)
            {
                const e = document.getElementById(id);
                e.value = value;
                e.checked = checked;
                e.dispatchEvent(new Event('input'));
            }
            studioSnapshot = null;
            activeBasic = null;
            savedTextured = null;
            document.getElementById('active-effect').dispatchEvent(new Event('change'));
            await loadModel(document.getElementById('model-select').value);
        }
        if (mode === 'vapor')
        {
            corrupt = false;
            glitch = 0;
            transition = null;
            dualityMaps = null;
            nextSwitch = 20 + Math.random() * 20;
            const set = (id, value) =>
            {
                const e = document.getElementById(id);
                if (typeof value === 'boolean') e.checked = value; else e.value = value;
                e.dispatchEvent(new Event('input'));
            };
            set('model-select', 'helios');
            set('active-effect', 'iridescence');
            set('texture-select', 'ceramic');
            applyBasic('ceramic');
            set('blend', 0);
            set('texturing', true);
            set('spin-enabled', true);
            set('spin-axis', 'y');
            set('auto-texture', false);
            set('ambient-enabled', true);
            set('ambient', .18);
            set('directional-enabled', true);
            set('directional', .65);
            set('point-enabled', true);
            set('point2-enabled', true);
            set('point', 1.25);
            set('point2', 1.1);
            set('iridescence-intensity', .85);
            set('iridescence-frequency', 1.5);
            set('iridescence-hue', .43);
            set('iridescence-sensitivity', 1);
            set('iridescence-visibility', .45);
            set('texture-secondary', 'charcoal');
            for (const id of ['normal', 'rough', 'metal', 'spec-map', 'ao'])
            {
                set(id + '-enabled', true);
                set(id + '-strength', 1);
            }
            set('height-enabled', false);
            set('rotation', 0);
            await loadModel('helios');
            dualityMaps = await Promise.all([loadMaterial('ceramic', 'helios'), loadMaterial('dark_stone', 'helios').catch(err =>
            {
                console.error('Corrupt Dark Stone texture failed to load:', err);
                return fallbackTextures;
            })]);
        }
        mat4.identity(modelRotation);
        sceneClock = 0;
        sceneLast = null;
    }
    ;
}

// ------------------------------------------------------------------------------------------------------
// Section 14: Update Duality choreography and transitions

// Update Duality choreography and transitions.
// param:
// ms = timestamp; scene = active scene key
// returns:
// nothing
function updateVapor(ms, scene)
{
    if (scene !== 'vapor') return;
    const e = id => document.getElementById(id);
    const dt = sceneLast === null ? 0 : Math.min(.1, (ms - sceneLast) / 1000);
    sceneLast = ms;
    if (e('scene-play').checked) sceneClock += dt;
    const mode = e('scene-state').value;
    const desired = mode === 'auto' ? !corrupt : mode === 'corrupt';
    if (!transition && dualityMaps && desired !== corrupt && (mode !== 'auto' || (e('scene-play').checked && sceneClock >= nextSwitch))) transition = { elapsed: 0, target: desired, switched: false };
    if (transition)
    {
        transition.elapsed += dt;
        const p = Math.min(1, transition.elapsed / .25);
        glitch = p < 1 ? 1 : 0;
        if (p >= .5 && !transition.switched)
        {
            corrupt = transition.target;
            transition.switched = true;
            e('texture-select').value = corrupt ? 'dark_stone' : 'ceramic';
            e('active-effect').value = corrupt ? 'basic' : 'iridescence';
            e('active-effect').dispatchEvent(new Event('change'));
            e('scale').value = corrupt ? 2.25 : 1;
            e('scale').dispatchEvent(new Event('input'));
        }
        if (p >= 1)
        {
            transition = null;
            glitch = 0;
            nextSwitch = sceneClock + (corrupt ? 15 + Math.random() * 15 : 20 + Math.random() * 20);
        }
    }

    e('spin-enabled').checked = e('scene-play').checked && +e('scene-speed').value > 0;
    e('spin-speed').value = e('scene-speed').value;
    const t = sceneClock * .24;
    for (const [prefix, a] of [['point', t], ['point2', -t + 2.4]])
    {
        e(prefix + '-x').value = 3 * Math.cos(a);
        e(prefix + '-z').value = 3 * Math.sin(a);
        e(prefix + '-y').value = 1.5 + .7 * Math.sin(a * .7);
    }
    e('point-color').value = corrupt ? '#baff32' : e('scene-pastel').checked ? '#ffd5ee' : '#ffffff';
    e('point2-color').value = corrupt ? '#7625ff' : e('scene-pastel').checked ? '#c5fff0' : '#ffffff';
    e('directional-color').value = corrupt ? '#5a427b' : '#ffffff';
    e('ambient').value = corrupt ? .09 : .18;
    e('directional').value = corrupt ? .35 : .65;
}
