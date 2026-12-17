(function exposePanorama() {
  const faces = ["Front", "Right", "Back", "Left", "Up", "Down"];
  const allowed = new Set(["image/jpeg", "image/png", "image/webp", "image/avif", "image/gif"]);
  const atlasModes = new Set(["atlas", "homestyler"]);
  const standardStrip = [0, 1, 2, 3, 4, 5];
  const coronaStrip = [4, 1, 5, 0, 2, 3];
  const cross = [[1, 1], [2, 1], [3, 1], [0, 1], [1, 0], [1, 2]];
  const maxBytes = 72 * 1024 * 1024;

  function readImage(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve({ type: file.type, data: reader.result.split(",", 2)[1] });
      reader.onerror = () => reject(new Error("A selected image could not be read."));
      reader.readAsDataURL(file);
    });
  }

  function atlasLayout(width, height, mode) {
    if (width === height * 6) {
      const order = mode === "homestyler" ? coronaStrip : standardStrip;
      return { size: height, positions: order.map((index) => [index, 0]) };
    }
    if (mode === "atlas" && width * 3 === height * 4 && width % 4 === 0) return { size: width / 4, positions: cross };
    throw new Error(mode === "homestyler" ? "Choose a 6×1 Homestyler/Corona strip." : "Choose a 6×1 cubemap strip or a 4×3 cubemap cross.");
  }

  function samplePixels(image, width, height) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    context.drawImage(image, 0, 0, width, height);
    return context.getImageData(0, 0, width, height).data;
  }

  function crossHasBlankCorners(image) {
    const width = 16;
    const pixels = samplePixels(image, width, 12);
    const background = pixels.slice(0, 4);
    const matches = (offset) => background.every((value, channel) => Math.abs(value - pixels[offset + channel]) <= 14);
    let hasFaceContent = false;
    for (let row = 0; row < 12; row++) {
      for (let column = 0; column < width; column++) {
        const face = row >= 4 && row < 8 || column >= 4 && column < 8;
        const blank = matches((row * width + column) * 4);
        if (!face && !blank) return false;
        if (face && !blank) hasFaceContent = true;
      }
    }
    return hasFaceContent;
  }

  function stripFormat(image, filename) {
    // A real cubemap has matching colors on adjacent face edges. Compare the two supported strip conventions.
    const size = 16;
    const width = size * 6;
    const pixels = samplePixels(image, width, size);
    const seams = [[0, 1, 1, 0], [1, 1, 2, 0], [2, 1, 3, 0], [3, 1, 0, 0],
      [0, 2, 4, 3], [1, 2, 4, 1, true], [2, 2, 4, 2, true], [3, 2, 4, 0],
      [0, 3, 5, 2], [1, 3, 5, 1], [2, 3, 5, 3, true], [3, 3, 5, 0, true]];
    const edgePixel = (face, edge, offset, order, mirrored) => {
      const x = edge < 2 ? edge * (size - 1) : offset;
      const y = edge < 2 ? offset : (edge - 2) * (size - 1);
      return (y * width + order[face] * size + (mirrored ? size - 1 - x : x)) * 4;
    };
    const error = (order, mirrored) => {
      let sum = 0;
      for (const [a, aEdge, b, bEdge, reversed] of seams) {
        for (let step = 1; step < size - 1; step++) {
          const first = edgePixel(a, aEdge, step, order, mirrored);
          const second = edgePixel(b, bEdge, reversed ? size - 1 - step : step, order, mirrored);
          for (let channel = 0; channel < 3; channel++) sum += Math.abs(pixels[first + channel] - pixels[second + channel]);
        }
      }
      return sum / (seams.length * (size - 2) * 3);
    };
    const standard = error(standardStrip, false);
    const corona = error(coronaStrip, true);
    if (Math.abs(standard - corona) <= 3 && /homestyler|corona/i.test(filename ?? "")) return "homestyler";
    return corona + 3 < standard ? "homestyler" : "atlas";
  }

  async function resolveFormat(mode, files) {
    if (!files.length || files.some((file) => !file)) throw new Error("Choose the required images first.");
    if (files.some((file) => !allowed.has(file.type))) throw new Error("Choose JPEG, PNG, WebP, AVIF, or GIF images.");
    if (files.reduce((size, file) => size + file.size, 0) > maxBytes) throw new Error("Images must total 72 MB or less.");
    if (mode === "cube") {
      if (files.length !== 6) throw new Error("Choose all six cubemap faces.");
      let size;
      for (const file of files) {
        const bitmap = await createImageBitmap(file);
        const { width, height } = bitmap;
        bitmap.close();
        size ??= width;
        if (width !== size || height !== size) throw new Error("All six cubemap faces must be square and the same size.");
      }
      return mode;
    }
    if (files.length !== 1) throw new Error("Choose one image.");
    const [file] = files;
    const bitmap = await createImageBitmap(file);
    try {
      const { width, height } = bitmap;
      const spherical = Math.abs(width / height - 2) <= .05;
      if (mode === "equirectangular" && !spherical) throw new Error("A full 360° panorama needs a 2:1 image.");
      if (atlasModes.has(mode)) atlasLayout(width, height, mode);
      if (mode !== "auto") return mode;
      if (file.type === "image/gif") return "image";
      if (width === height * 6) return stripFormat(bitmap, file.name);
      if (width * 3 === height * 4 && width % 4 === 0 && crossHasBlankCorners(bitmap)) return "atlas";
      return spherical ? "equirectangular" : "image";
    } finally { bitmap.close(); }
  }

  async function prepare(mode, files) {
    const format = await resolveFormat(mode, files);
    return { mode: format, images: await Promise.all(files.map(readImage)) };
  }

  function atlasTiles(image, mode, limit) {
    const { size, positions } = atlasLayout(image.width, image.height, mode);
    return positions.map(([x, y]) => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = Math.min(size, limit, 3072);
      const context = canvas.getContext("2d");
      if (mode === "homestyler") context.setTransform(-1, 0, 0, 1, canvas.width, 0);
      context.drawImage(image, x * size, y * size, size, size, 0, 0, canvas.width, canvas.height);
      return canvas;
    });
  }

  const vertexSource = `
    attribute vec2 corner;
    varying vec2 screen;
    void main() { screen = corner; gl_Position = vec4(corner, 0.0, 1.0); }
  `;
  const fragmentSource = `
    precision mediump float;
    varying vec2 screen;
    uniform vec3 direction, horizontal, vertical;
    uniform vec2 view;
    uniform sampler2D panorama;
    uniform samplerCube cube;
    uniform bool cubemap, flipCubeX;
    void main() {
      vec3 ray = normalize(direction + horizontal * screen.x * view.x + vertical * screen.y * view.y);
      if (cubemap) {
        if (flipCubeX) ray.x = -ray.x;
        gl_FragColor = textureCube(cube, ray);
      }
      else {
        float u = 0.5 + atan(ray.x, ray.z) / 6.28318530718;
        float v = 0.5 - asin(clamp(ray.y, -1.0, 1.0)) / 3.14159265359;
        gl_FragColor = texture2D(panorama, vec2(u, v));
      }
    }
  `;

  function compile(gl, type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error("The panorama shader could not start.");
    return shader;
  }

  function imageAt(url) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("A saved panorama image could not be loaded."));
      image.src = url;
    });
  }

  function fitTexture(image, limit) {
    if (image.width <= limit && image.height <= limit) return image;
    const scale = Math.min(1, limit / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext("2d");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  function textureDefaults(gl, target) {
    gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(target, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(target, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  async function mount(canvas, base, { mode, flipX }, signal, initialView) {
    const isAtlas = atlasModes.has(mode);
    const isCube = mode === "cube" || isAtlas;
    let images = await Promise.all(Array.from({ length: mode === "cube" ? 6 : 1 }, (_, index) => imageAt(`${base}/${index}`)));
    signal.throwIfAborted();
    const gl = canvas.getContext("webgl", { alpha: false });
    if (!gl) throw new Error("This browser needs WebGL to display panoramas.");
    const cubeLimit = gl.getParameter(gl.MAX_CUBE_MAP_TEXTURE_SIZE);
    if (isAtlas) images = atlasTiles(images[0], mode, cubeLimit);
    const vertex = compile(gl, gl.VERTEX_SHADER, vertexSource);
    const fragment = compile(gl, gl.FRAGMENT_SHADER, fragmentSource);
    const program = gl.createProgram();
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error("The panorama viewer could not start.");
    gl.useProgram(program);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const corner = gl.getAttribLocation(program, "corner");
    gl.enableVertexAttribArray(corner);
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
    const uniform = Object.fromEntries(["direction", "horizontal", "vertical", "view", "panorama", "cube", "cubemap", "flipCubeX"]
      .map((name) => [name, gl.getUniformLocation(program, name)]));
    const textures = [gl.createTexture(), gl.createTexture()];
    const blank = new Uint8Array([18, 15, 25, 255]);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, textures[0]);
    if (isCube) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, blank);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, fitTexture(images[0], gl.getParameter(gl.MAX_TEXTURE_SIZE)));
    textureDefaults(gl, gl.TEXTURE_2D);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, textures[1]);
    const cubeTargets = [gl.TEXTURE_CUBE_MAP_POSITIVE_Z, gl.TEXTURE_CUBE_MAP_POSITIVE_X, gl.TEXTURE_CUBE_MAP_NEGATIVE_Z,
      gl.TEXTURE_CUBE_MAP_NEGATIVE_X, gl.TEXTURE_CUBE_MAP_POSITIVE_Y, gl.TEXTURE_CUBE_MAP_NEGATIVE_Y];
    for (const [index, target] of cubeTargets.entries()) {
      if (isCube) gl.texImage2D(target, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, fitTexture(images[index], cubeLimit));
      else gl.texImage2D(target, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, blank);
    }
    textureDefaults(gl, gl.TEXTURE_CUBE_MAP);
    gl.uniform1i(uniform.panorama, 0);
    gl.uniform1i(uniform.cube, 1);
    gl.uniform1i(uniform.cubemap, isCube ? 1 : 0);
    gl.uniform1i(uniform.flipCubeX, isCube && flipX === true ? 1 : 0);

    let { yaw = 0, pitch = 0, degrees = 72 } = initialView ?? {};
    let drag = null;
    const events = new AbortController();
    const listen = (name, handler, options = {}) => canvas.addEventListener(name, handler, { ...options, signal: events.signal });
    function draw() {
      const scale = Math.min(devicePixelRatio || 1, 2);
      const width = Math.max(1, Math.round(canvas.clientWidth * scale));
      const height = Math.max(1, Math.round(canvas.clientHeight * scale));
      if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
      const s = Math.sin(yaw), c = Math.cos(yaw), p = Math.sin(pitch), q = Math.cos(pitch);
      const half = Math.tan(degrees * Math.PI / 360);
      gl.viewport(0, 0, width, height);
      gl.uniform3f(uniform.direction, s * q, p, c * q);
      gl.uniform3f(uniform.horizontal, c, 0, -s);
      gl.uniform3f(uniform.vertical, -s * p, q, -c * p);
      gl.uniform2f(uniform.view, half * width / height, half);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    function aim(dx, dy) {
      yaw += dx;
      pitch = Math.max(-1.55, Math.min(1.55, pitch + dy));
      draw();
    }
    listen("pointerdown", (event) => {
      if (event.button !== 0) return;
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
      canvas.focus();
      canvas.setPointerCapture(event.pointerId);
    });
    listen("pointermove", (event) => {
      if (event.pointerId !== drag?.id) return;
      const sensitivity = degrees / 12500;
      aim((drag.x - event.clientX) * sensitivity, (event.clientY - drag.y) * sensitivity);
      drag.x = event.clientX;
      drag.y = event.clientY;
    });
    for (const name of ["pointerup", "pointercancel", "lostpointercapture"]) listen(name, (event) => { if (event.pointerId === drag?.id) drag = null; });
    listen("wheel", (event) => {
      event.preventDefault();
      degrees = Math.max(25, Math.min(110, degrees + event.deltaY * .05));
      draw();
    }, { passive: false });
    listen("keydown", (event) => {
      const directions = { ArrowLeft: [-.1, 0], ArrowRight: [.1, 0], ArrowUp: [0, .1], ArrowDown: [0, -.1] };
      if (!Object.hasOwn(directions, event.key)) return;
      event.preventDefault();
      aim(...directions[event.key]);
    });
    const resize = new ResizeObserver(draw);
    resize.observe(canvas);
    draw();
    return {
      getView: () => ({ yaw, pitch, degrees }),
      reset() { yaw = 0; pitch = 0; degrees = 72; draw(); },
      dispose({ releaseContext = false } = {}) {
        events.abort();
        resize.disconnect();
        for (const texture of textures) gl.deleteTexture(texture);
        gl.deleteProgram(program);
        gl.deleteBuffer(buffer);
        if (releaseContext) gl.getExtension("WEBGL_lose_context")?.loseContext();
      },
    };
  }

  globalThis.WaymarkPanorama = { faces, prepare, resolveFormat, mount };
})();
