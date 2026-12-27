import { extractDominantColorFromImage } from './rythm-engine.js';

let threeLoadPromise = null;

function ensureThree() {
  if (window.THREE) return Promise.resolve(window.THREE);
  if (threeLoadPromise) return threeLoadPromise;
  threeLoadPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js';
    script.async = true;
    script.crossOrigin = 'anonymous';
    script.onload = () => window.THREE ? resolve(window.THREE) : reject(new Error('Three.js did not initialise.'));
    script.onerror = () => {
      threeLoadPromise = null;
      reject(new Error('The 3D cassette engine could not be loaded.'));
    };
    document.head.appendChild(script);
  });
  return threeLoadPromise;
}

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const trackKey = track => [
  track?.id || [track?.source, track?.title, track?.artist].filter(Boolean).join(':') || '',
  track?.title || '', track?.artist || '', track?.album || '', track?.art || ''
].map(value => String(value)).join('\u001f');
  let cassetteAudioContext = null;
  const playCassetteSound = kind => {
    const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextCtor) return;
    try {
      if (!cassetteAudioContext) cassetteAudioContext = new AudioContextCtor();
      const ctx = cassetteAudioContext;
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      const now = ctx.currentTime;
      const master = ctx.createGain();
      master.gain.setValueAtTime(.16, now);
      master.connect(ctx.destination);
      const click = (offset, frequency, amount) => {
        const at = now + offset;
        const oscillator = ctx.createOscillator();
        const gain = ctx.createGain();
        oscillator.type = 'square';
        oscillator.frequency.setValueAtTime(frequency, at);
        oscillator.frequency.exponentialRampToValueAtTime(Math.max(90, frequency * .34), at + .025);
        gain.gain.setValueAtTime(amount, at);
        gain.gain.exponentialRampToValueAtTime(.0001, at + .045);
        oscillator.connect(gain).connect(master);
        oscillator.start(at);
        oscillator.stop(at + .055);
      };
      if (kind === 'play') {
        click(0, 1450, .13);
        click(.065, 760, .055);
        const motor = ctx.createOscillator();
        const motorGain = ctx.createGain();
        motor.type = 'sawtooth';
        motor.frequency.setValueAtTime(210, now + .02);
        motor.frequency.exponentialRampToValueAtTime(82, now + .34);
        motorGain.gain.setValueAtTime(.0001, now + .02);
        motorGain.gain.linearRampToValueAtTime(.028, now + .07);
        motorGain.gain.exponentialRampToValueAtTime(.0001, now + .4);
        motor.connect(motorGain).connect(master);
        motor.start(now + .02);
        motor.stop(now + .42);
      } else if (kind === 'flip') {
        click(0, 920, .095);
        click(.085, 1120, .07);
      } else {
        click(0, 680, .075);
      }
      setTimeout(() => { try { master.disconnect(); } catch (_) {} }, 650);
    } catch (_) {}
  };


export function createCassetteStage({ mount, onSelect = () => {} } = {}) {
  if (!mount) return { setQueue() {}, setVisible() {}, destroy() {} };

  const canvas = mount.querySelector('canvas');
  if (!canvas) return { setQueue() {}, setVisible() {}, destroy() {} };

  let THREE = null;
  let renderer = null;
  let scene = null;
  let camera = null;
  let shared = null;
  let models = [];
  let disposed = false;
  let initialising = null;
  let frame = 0;
  let lastFrame = 0;
  let requestedVisible = false;
  let inView = false;
  let lastTextureMotion = 0;
  let state = { queue: [], index: 0, playing: false, position: 0, duration: 0 };
  let drag = null;
  const raycaster = { current: null };
  const pointer = { current: null };

  const makeSharedGeometry = () => {
    const rp = (path, width, height, radius, cx, cy) => {
      const x = cx - width / 2;
      const y = cy - height / 2;
      path.moveTo(x + radius, y);
      path.lineTo(x + width - radius, y);
      path.quadraticCurveTo(x + width, y, x + width, y + radius);
      path.lineTo(x + width, y + height - radius);
      path.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
      path.lineTo(x + radius, y + height);
      path.quadraticCurveTo(x, y + height, x, y + height - radius);
      path.lineTo(x, y + radius);
      path.quadraticCurveTo(x, y, x + radius, y);
      return path;
    };
    const trapPath = (path, pad = 0) => {
      path.moveTo(-3.2 - pad, -1.75 + pad);
      path.lineTo(-3.55 - pad, -3.02 - pad);
      path.lineTo(3.55 + pad, -3.02 - pad);
      path.lineTo(3.2 + pad, -1.75 + pad);
      path.closePath();
      return path;
    };
    const outline = () => {
      const shape = new THREE.Shape();
      const w = 4.75, W = 4.82, top = 3.2, bottom = -3.2, y = -1.2, r = .22;
      shape.moveTo(-w + r, top);
      shape.lineTo(w - r, top);
      shape.quadraticCurveTo(w, top, w, top - r);
      shape.lineTo(w, 1.65);
      shape.lineTo(w - .14, 1.5);
      shape.lineTo(w - .14, 1.05);
      shape.lineTo(w, .9);
      shape.lineTo(w, y + .06);
      shape.lineTo(W, y - .02);
      shape.lineTo(W, bottom + r);
      shape.quadraticCurveTo(W, bottom, W - r, bottom);
      shape.lineTo(3.75, bottom);
      shape.lineTo(3.55, -3.115);
      shape.lineTo(-3.55, -3.115);
      shape.lineTo(-3.75, bottom);
      shape.lineTo(-W + r, bottom);
      shape.quadraticCurveTo(-W, bottom, -W, bottom + r);
      shape.lineTo(-W, y - .02);
      shape.lineTo(-w, y + .06);
      shape.lineTo(-w, .9);
      shape.lineTo(-w + .14, 1.05);
      shape.lineTo(-w + .14, 1.5);
      shape.lineTo(-w, 1.65);
      shape.lineTo(-w, top - r);
      shape.quadraticCurveTo(-w, top, -w + r, top);
      return shape;
    };
    const bodyShape = outline();
    bodyShape.holes.push(rp(new THREE.Path(), 5.8, 1.5, .6, 0, -.65));
    bodyShape.holes.push(trapPath(new THREE.Path(), .075));
    const labelShape = outline();
    labelShape.holes.push(rp(new THREE.Path(), 5.8, 1.5, .6, 0, -.65));
    labelShape.holes.push(trapPath(new THREE.Path(), 0));
    const body = new THREE.ExtrudeGeometry(bodyShape, {
      depth: 1.15, bevelThickness: .1, bevelSize: .07, bevelSegments: 5, curveSegments: 24
    });
    body.translate(0, 0, -.575);
    const label = new THREE.ShapeGeometry(labelShape, 24);
    const positions = label.attributes.position;
    const uv = label.attributes.uv;
    for (let i = 0; i < positions.count; i++) {
      uv.setXY(i, positions.getX(i) / 10 + .5, positions.getY(i) / 6.4 + .5);
    }
    const bezelShape = rp(new THREE.Shape(), 5.96, 1.66, .64, 0, -.65);
    bezelShape.holes.push(rp(new THREE.Path(), 5.74, 1.44, .56, 0, -.65));
    const bezel = new THREE.ExtrudeGeometry(bezelShape, {
      depth: .06, bevelThickness: .02, bevelSize: .02, bevelSegments: 3, curveSegments: 24
    });
    bezel.translate(0, 0, -.03);
    const trap = trapPath(new THREE.Shape(), 0);
    const trapGeometry = new THREE.ShapeGeometry(trap, 20);
    return { body, label, bezel, trapGeometry };
  };

  const drawArtwork = (ctx, canvasEl, track, color, side = 'A', motion = 0) => {
    const width = canvasEl.width, height = canvasEl.height;
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = color || '#343444';
    ctx.fillRect(0, 0, width, height);

    const image = track?._cassetteArtwork;
    if (image && image.complete && image.naturalWidth) {
      try {
        const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
        const w = image.naturalWidth * scale, h = image.naturalHeight * scale;
        ctx.drawImage(image, (width - w) / 2, (height - h) / 2, w, h);
      } catch (_) {}
    } else {
      const gradient = ctx.createLinearGradient(0, 0, width, height);
      gradient.addColorStop(0, color || '#30364c');
      gradient.addColorStop(.55, '#171923');
      gradient.addColorStop(1, '#090b12');
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, width, height);
    }

    const shade = ctx.createLinearGradient(0, 0, 0, height);
    shade.addColorStop(0, 'rgba(5,8,16,.26)');
    shade.addColorStop(.44, 'rgba(5,8,16,.62)');
    shade.addColorStop(1, 'rgba(5,8,16,.93)');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, width, height);

    ctx.fillStyle = 'rgba(255,255,255,.9)';
    ctx.font = '700 24px Arial, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('RYTHM  /  SIDE ' + side, 36, 48);
    ctx.textAlign = 'right';
    ctx.font = '700 20px Arial, sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,.72)';
    ctx.fillText(track?.album ? String(track.album).toUpperCase().slice(0, 26) : 'STEREO  ·  HI-FI', width - 36, 48);

    const title = String(track?.title || (track ? 'Untitled track' : 'RYTHM TAPE'));
    const artist = String(track?.artist || 'Unknown artist');
    ctx.textAlign = 'left';
    ctx.fillStyle = '#fff';
    let titleSize = 58;
    ctx.font = '700 ' + titleSize + 'px Arial, sans-serif';
    while (ctx.measureText(title).width > width - 90 && titleSize > 30) {
      titleSize -= 2;
      ctx.font = '700 ' + titleSize + 'px Arial, sans-serif';
    }
    ctx.fillText(title, 36, 242);
    ctx.font = '500 32px Arial, sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,.82)';
    ctx.fillText(artist, 38, 292);

    ctx.fillStyle = 'rgba(255,255,255,.15)';
    ctx.fillRect(36, 334, width - 72, 2);
    const bars = 34;
    const available = width - 72;
    const barGap = 6;
    const barWidth = Math.max(3, (available - (bars - 1) * barGap) / bars);
    for (let i = 0; i < bars; i++) {
      const wave = track && state.playing ? .18 + .82 * Math.abs(Math.sin(motion * 4.2 + i * .62) * Math.cos(motion * 1.7 + i * .21)) : .1 + .08 * Math.sin(i * .4);
      const barHeight = 10 + wave * 42;
      ctx.fillStyle = track && state.playing ? 'rgba(255,255,255,' + (.44 + wave * .5) + ')' : 'rgba(255,255,255,.26)';
      ctx.fillRect(36 + i * (barWidth + barGap), 398 - barHeight, barWidth, barHeight);
    }
  };

  const createModel = () => {
    const group = new THREE.Group();
    const labelCanvas = document.createElement('canvas');
    labelCanvas.width = 1024;
    labelCanvas.height = 430;
    const labelContext = labelCanvas.getContext('2d');
    const labelTexture = new THREE.CanvasTexture(labelCanvas);
    labelTexture.encoding = THREE.sRGBEncoding;
    labelTexture.anisotropy = 4;
    const labelBackCanvas = document.createElement('canvas');
    labelBackCanvas.width = 1024;
    labelBackCanvas.height = 430;
    const labelBackContext = labelBackCanvas.getContext('2d');
    const labelBackTexture = new THREE.CanvasTexture(labelBackCanvas);
    labelBackTexture.encoding = THREE.sRGBEncoding;
    labelBackTexture.anisotropy = 4;

    const shellMaterial = new THREE.MeshPhysicalMaterial({
      color: 0x34384b, roughness: .24, metalness: .1, clearcoat: .95,
      clearcoatRoughness: .08, envMapIntensity: 1.1, transparent: true, opacity: .86
    });
    const shell = new THREE.Mesh(shared.body, shellMaterial);
    shell.castShadow = true;
    shell.receiveShadow = true;
    group.add(shell);

    const frontMaterial = new THREE.MeshBasicMaterial({ map: labelTexture, side: THREE.DoubleSide, toneMapped: false });
    const backMaterial = new THREE.MeshBasicMaterial({ map: labelBackTexture, side: THREE.DoubleSide, toneMapped: false });
    const front = new THREE.Mesh(shared.label, frontMaterial);
    front.position.z = .61;
    group.add(front);
    const back = new THREE.Mesh(shared.label, backMaterial);
    back.position.z = -.61;
    back.rotation.y = Math.PI;
    group.add(back);

    const darkPlastic = new THREE.MeshPhysicalMaterial({
      color: 0x151923, roughness: .28, metalness: .22, clearcoat: .8, clearcoatRoughness: .14
    });
    const bezelMaterial = new THREE.MeshPhysicalMaterial({
      color: 0x697184, roughness: .24, metalness: .58, clearcoat: .9
    });
    const bezelFront = new THREE.Mesh(shared.bezel, bezelMaterial);
    bezelFront.position.z = .58;
    group.add(bezelFront);
    const bezelBack = new THREE.Mesh(shared.bezel, bezelMaterial);
    bezelBack.position.z = -.58;
    bezelBack.rotation.y = Math.PI;
    group.add(bezelBack);

    const windowGlass = new THREE.Mesh(
      new THREE.PlaneGeometry(5.7, 1.42),
      new THREE.MeshPhysicalMaterial({
        color: 0x0a1018, roughness: .12, metalness: .34, transparent: true,
        opacity: .88, clearcoat: 1, clearcoatRoughness: .05
      })
    );
    windowGlass.position.set(0, -.65, .19);
    group.add(windowGlass);

    const tapeGlowMaterial = new THREE.MeshBasicMaterial({
      color: 0x9b8cff, transparent: true, opacity: .18, side: THREE.DoubleSide
    });
    const tapeGlow = new THREE.Mesh(new THREE.PlaneGeometry(5.45, 1.16), tapeGlowMaterial);
    tapeGlow.position.set(0, -.65, .205);
    group.add(tapeGlow);

    const reelMaterial = new THREE.MeshPhysicalMaterial({
      color: 0x3c4656, roughness: .27, metalness: .68, clearcoat: .9
    });
    const reelCoreMaterial = new THREE.MeshPhysicalMaterial({
      color: 0xb6becb, roughness: .2, metalness: .78, clearcoat: 1
    });
    const reels = [];
    [-1.9, 1.9].forEach((x, index) => {
      const reel = new THREE.Group();
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(.87, .87, .34, 64), reelMaterial);
      disc.rotation.x = Math.PI / 2;
      disc.position.z = .02;
      reel.add(disc);
      const spokeMaterial = index === 0 ? reelCoreMaterial : reelMaterial;
      for (let spoke = 0; spoke < 6; spoke++) {
        const arm = new THREE.Mesh(new THREE.BoxGeometry(.115, 1.18, .075), spokeMaterial);
        arm.position.z = .2;
        arm.rotation.z = spoke * Math.PI / 3;
        reel.add(arm);
      }
      const outerRing = new THREE.Mesh(new THREE.TorusGeometry(.77, .045, 10, 56), reelCoreMaterial);
      outerRing.position.z = .25;
      reel.add(outerRing);
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(.27, .27, .16, 36), darkPlastic);
      hub.rotation.x = Math.PI / 2;
      hub.position.z = .28;
      reel.add(hub);
      const hubRing = new THREE.Mesh(new THREE.TorusGeometry(.31, .035, 8, 36), reelCoreMaterial);
      hubRing.position.z = .37;
      reel.add(hubRing);
      const pin = new THREE.Mesh(new THREE.CylinderGeometry(.075, .075, .06, 24), reelCoreMaterial);
      pin.rotation.x = Math.PI / 2;
      pin.position.z = .39;
      reel.add(pin);
      reel.position.set(x, -.65, .23);
      group.add(reel);
      reels.push(reel);
    });

    const ribbonCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-1.9, -.65, .64),
      new THREE.Vector3(-1.12, -1.28, .65),
      new THREE.Vector3(0, -1.42, .65),
      new THREE.Vector3(1.12, -1.28, .65),
      new THREE.Vector3(1.9, -.65, .64)
    ]);
    const ribbonMaterial = new THREE.MeshPhysicalMaterial({
      color: 0x9b7659, roughness: .4, metalness: .28, clearcoat: .48
    });
    const ribbon = new THREE.Mesh(new THREE.TubeGeometry(ribbonCurve, 52, .055, 8, false), ribbonMaterial);
    group.add(ribbon);

    const trapMaterial = new THREE.MeshPhysicalMaterial({
      color: 0x171b25, roughness: .34, metalness: .3, clearcoat: .8
    });
    const trapFloor = new THREE.Mesh(shared.trapGeometry, trapMaterial);
    trapFloor.position.z = .59;
    group.add(trapFloor);

    const screwMaterial = new THREE.MeshStandardMaterial({ color: 0xb9c1ce, metalness: .85, roughness: .22 });
    [[-4.45, 2.78], [4.45, 2.78], [-4.45, -2.78], [4.45, -2.78]].forEach(([x, y]) => {
      const screw = new THREE.Mesh(new THREE.CylinderGeometry(.105, .105, .09, 20), screwMaterial);
      screw.rotation.x = Math.PI / 2;
      screw.position.set(x, y, .63);
      group.add(screw);
      const slot = new THREE.Mesh(new THREE.BoxGeometry(.12, .025, .02), darkPlastic);
      slot.position.set(x, y, .69);
      group.add(slot);
    });

    const edge = new THREE.LineSegments(
      new THREE.EdgesGeometry(shared.body, 22),
      new THREE.LineBasicMaterial({ color: 0xe4e9f5, transparent: true, opacity: .28 })
    );
    edge.position.z = .01;
    group.add(edge);

    const shadow = new THREE.Mesh(
      new THREE.CircleGeometry(4.8, 64),
      new THREE.MeshBasicMaterial({ color: 0x05070c, transparent: true, opacity: .24, depthWrite: false })
    );
    shadow.scale.y = .62;
    shadow.position.set(0, -.18, -.67);
    group.add(shadow);

    const highlight = new THREE.PointLight(0xffffff, .22, 13, 1.7);
    highlight.position.set(0, 1.6, 3.7);
    group.add(highlight);

    const model = {
      group, shellMaterial, frontMaterial, backMaterial, labelCanvas, labelContext,
      labelBackCanvas, labelBackContext, labelTexture, labelBackTexture,
      reels, tapeGlowMaterial, ribbonMaterial, highlight, track: null, key: '',
      queueIndex: -1, relative: 0, targetY: 0, targetZ: 0, targetScale: 1,
      flip: 0, targetFlip: 0, userRotationX: 0, userRotationY: 0, color: '#34384b',
      artwork: null, artworkToken: 0, motionTime: 0
    };
    group.userData.cassetteModel = model;
    group.visible = false;
    return model;
  };

  const setModelTrack = (model, track) => {
    const key = trackKey(track);
    model.track = track;
    if (model.key === key && model.track) return;
    model.key = key;
    model.artwork = null;
    model.artworkToken++;
    const token = model.artworkToken;
    const fallback = '#34384b';
    drawArtwork(model.labelContext, model.labelCanvas, track, model.color || fallback, 'A', 0);
    drawArtwork(model.labelBackContext, model.labelBackCanvas, track, model.color || fallback, 'B', 0);
    model.labelTexture.needsUpdate = true;
    model.labelBackTexture.needsUpdate = true;

    const artUrl = String(track?.art || '').trim();
    if (artUrl) {
      const image = new Image();
      image.crossOrigin = 'anonymous';
      image.onload = () => {
        if (disposed || model.artworkToken !== token || model.key !== key) return;
        model.artwork = image;
        model.track = { ...track, _cassetteArtwork: image };
        drawArtwork(model.labelContext, model.labelCanvas, model.track, model.color, 'A', model.motionTime);
        drawArtwork(model.labelBackContext, model.labelBackCanvas, model.track, model.color, 'B', model.motionTime);
        model.labelTexture.needsUpdate = true;
        model.labelBackTexture.needsUpdate = true;
      };
      image.onerror = () => {};
      image.src = artUrl;
    }

    extractDominantColorFromImage(artUrl).then(color => {
      if (disposed || model.artworkToken !== token || model.key !== key || !color) return;
      model.color = color.hex;
      model.shellMaterial.color.set(color.hex);
      model.tapeGlowMaterial.color.set(color.hex);
      model.highlight.color.set(color.hex);
      drawArtwork(model.labelContext, model.labelCanvas, model.track || track, color.hex, 'A', model.motionTime);
      drawArtwork(model.labelBackContext, model.labelBackCanvas, model.track || track, color.hex, 'B', model.motionTime);
      model.labelTexture.needsUpdate = true;
      model.labelBackTexture.needsUpdate = true;
    }).catch(() => {});
  };

  const refreshLabelMotion = model => {
    if (!model.track) return;
    drawArtwork(model.labelContext, model.labelCanvas, model.track, model.color, 'A', model.motionTime);
    model.labelTexture.needsUpdate = true;
  };

  const resize = () => {
    if (!renderer || !camera) return;
    const width = Math.max(1, mount.clientWidth);
    const height = Math.max(1, mount.clientHeight);
    renderer.setSize(width, height, false);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    camera.aspect = width / height;
    const narrowFrame = width / height;
    const baseDistance = width < 600 ? 18.5 : 22.5;
    camera.position.z = Math.max(baseDistance, 16.3 / Math.max(.42, narrowFrame));
    camera.fov = width < 600 ? 36 : 37;
    camera.updateProjectionMatrix();
  };

  const canRender = () => requestedVisible && inView && !document.hidden && !disposed && !!renderer;

  const tick = now => {
    if (!canRender()) {
      frame = 0;
      return;
    }
    const dt = Math.min(.05, (now - (lastFrame || now)) / 1000 || .016);
    lastFrame = now;
    const time = now / 1000;

    models.forEach(model => {
      if (!model.group.visible) return;
      const group = model.group;
      const rel = model.relative;
      const focus = rel === 0;
      const easing = 1 - Math.exp(-dt * 5.3);
      group.position.y += (model.targetY - group.position.y) * easing;
      group.position.z += (model.targetZ - group.position.z) * easing;
      const targetScale = model.targetScale;
      group.scale.setScalar(group.scale.x + (targetScale - group.scale.x) * easing);
      const baseX = -.12 + rel * .12 + Math.sin(time * .48 + rel) * (focus ? .012 : .018);
      const baseY = rel * -.075 + model.targetFlip + model.userRotationY;
      group.rotation.x += (baseX + model.userRotationX - group.rotation.x) * easing;
      group.rotation.y += (baseY - group.rotation.y) * easing;
      group.rotation.z += ((focus ? Math.sin(time * .62) * .012 : rel * .012) - group.rotation.z) * easing;

      const reelSpeed = state.playing && focus ? 2.3 : .12;
      model.reels[0].rotation.z += dt * reelSpeed;
      model.reels[1].rotation.z -= dt * reelSpeed * 1.08;
      model.tapeGlowMaterial.opacity = focus && state.playing ? .18 + .1 * (0.5 + .5 * Math.sin(time * 5.2)) : .1;
      model.highlight.intensity = focus ? .22 + (state.playing ? .22 * (0.5 + .5 * Math.sin(time * 3.8)) : 0) : .1;
      model.ribbonMaterial.color.set(model.color);
      if (focus && state.playing && now - lastTextureMotion > 90) {
        model.motionTime = time;
        refreshLabelMotion(model);
        lastTextureMotion = now;
      }
    });

    renderer.render(scene, camera);
    frame = requestAnimationFrame(tick);
  };

  const start = () => {
    if (!canRender() || frame) return;
    lastFrame = performance.now();
    frame = requestAnimationFrame(tick);
  };
  const stop = () => {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    lastFrame = 0;
  };

  const init = () => {
    if (renderer || disposed) return Promise.resolve();
    if (initialising) return initialising;
    initialising = ensureThree().then(engine => {
      if (disposed || renderer) return;
      THREE = engine;
      renderer = new THREE.WebGLRenderer({
        canvas, alpha: true, antialias: true, powerPreference: 'high-performance'
      });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
      renderer.outputEncoding = THREE.sRGBEncoding;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.08;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;

      scene = new THREE.Scene();
      scene.fog = new THREE.Fog(0x11131b, 20, 38);
      camera = new THREE.PerspectiveCamera(37, 1, .1, 80);
      camera.position.set(0, 0, 22.5);
      camera.lookAt(0, 0, 0);

      scene.add(new THREE.HemisphereLight(0xf5f7ff, 0x24202c, .9));
      const key = new THREE.DirectionalLight(0xfff1df, 1.55);
      key.position.set(-5.5, 8.5, 12);
      key.castShadow = true;
      key.shadow.mapSize.set(1024, 1024);
      key.shadow.camera.left = -10;
      key.shadow.camera.right = 10;
      key.shadow.camera.top = 10;
      key.shadow.camera.bottom = -10;
      key.shadow.bias = -.00045;
      scene.add(key);
      const rim = new THREE.DirectionalLight(0x9ec9ff, .82);
      rim.position.set(7.5, 4.2, -7.5);
      scene.add(rim);
      const warm = new THREE.DirectionalLight(0xffd7b0, .42);
      warm.position.set(4.5, -6, 7.5);
      scene.add(warm);
      const sheen = new THREE.PointLight(0xfff7ea, .5, 24, 1.6);
      sheen.position.set(0, 1.2, 5);
      scene.add(sheen);

      shared = makeSharedGeometry();
      models = [-2, -1, 0, 1, 2].map(() => {
        const model = createModel();
        scene.add(model.group);
        return model;
      });
      raycaster.current = new THREE.Raycaster();
      pointer.current = new THREE.Vector2();
      resize();
      applyQueue();
      if (typeof ResizeObserver !== 'undefined') {
        const observer = new ResizeObserver(resize);
        observer.observe(mount);
        mount.__rythmCassetteResizeObserver = observer;
      }
      start();
    }).catch(error => {
      mount.classList.add('cassette-stage-error');
      mount.dataset.error = error?.message || '3D cassette unavailable';
    }).finally(() => {
      initialising = null;
    });
    return initialising;
  };

  function applyQueue() {
    if (!models.length) return;
    const queue = Array.isArray(state.queue) ? state.queue : [];
    const index = clamp(Number(state.index) || 0, 0, Math.max(0, queue.length - 1));
    const used = new Set();
    for (let relative = -2; relative <= 2; relative++) {
      const queueIndex = index + relative;
      const track = queue[queueIndex];
      if (!track) continue;
      let model = models.find(item => !used.has(item) && item.key === trackKey(track));
      if (!model) model = models.find(item => !used.has(item));
      if (!model) continue;
      used.add(model);
      if (model.key !== trackKey(track)) setModelTrack(model, track);
      model.queueIndex = queueIndex;
      model.relative = relative;
      model.targetY = -relative * 4.65;
      model.targetZ = relative === 0 ? .15 : -Math.abs(relative) * .72;
      model.targetScale = relative === 0 ? 1 : (Math.abs(relative) === 1 ? .82 : .72);
      model.group.visible = true;
      model.group.userData.queueIndex = queueIndex;
      model.group.renderOrder = relative === 0 ? 10 : 5 - Math.abs(relative);
    }
    models.forEach(model => {
      if (used.has(model)) return;
      model.group.visible = false;
      model.queueIndex = -1;
      model.track = null;
    });
  }

  const setQueue = (queue, index, options = {}) => {
    state = {
      ...state,
      queue: Array.isArray(queue) ? queue : [],
      index: Number.isFinite(Number(index)) ? Number(index) : 0,
      playing: options.playing === true,
      position: Number(options.position) || 0,
      duration: Number(options.duration) || 0
    };
    applyQueue();
    if (requestedVisible) init().then(start);
  };

  const setVisible = visible => {
    requestedVisible = !!visible;
    if (!requestedVisible) {
      stop();
      return;
    }
    init().then(start);
  };

  const intersectedModel = event => {
    if (!renderer || !raycaster.current || !pointer.current) return null;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    pointer.current.set(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1
    );
    raycaster.current.setFromCamera(pointer.current, camera);
    const visibleGroups = models.filter(model => model.group.visible).map(model => model.group);
    const hits = raycaster.current.intersectObjects(visibleGroups, true);
    if (!hits.length) return null;
    let object = hits[0].object;
    while (object && !object.userData.cassetteModel) object = object.parent;
    return object?.userData?.cassetteModel || null;
  };

  const onPointerDown = event => {
    if (!requestedVisible || !renderer) return;
    const model = intersectedModel(event) || models.find(item => item.relative === 0);
    if (!model) return;
    drag = {
      x: event.clientX, y: event.clientY,
      baseX: model.userRotationX, baseY: model.userRotationY,
      model, moved: false, pointerId: event.pointerId
    };
    canvas.classList.add('is-dragging');
    try { canvas.setPointerCapture(event.pointerId); } catch (_) {}
  };
  const onPointerMove = event => {
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (Math.hypot(dx, dy) > 5) drag.moved = true;
    drag.model.userRotationY = clamp(drag.baseY + dx * .009, -1.05, 1.05);
    drag.model.userRotationX = clamp(drag.baseX + dy * .006, -.72, .72);
  };
  const onPointerUp = event => {
    if (!drag || drag.pointerId !== event.pointerId) return;
    const snapshot = drag;
    drag = null;
    canvas.classList.remove('is-dragging');
    if (snapshot.moved) return;
    const model = intersectedModel(event) || snapshot.model;
    if (model.queueIndex >= 0) onSelect(model.queueIndex);
  };
  const onDoubleClick = event => {
    const model = intersectedModel(event);
    if (!model || model.relative !== 0) return;
    model.targetFlip += Math.PI;
    if (model.targetFlip > Math.PI * 1.5) model.targetFlip = 0;
    playCassetteSound('flip');
  };
  const onWheel = event => {
    if (!requestedVisible || !state.queue.length) return;
    const delta = Math.abs(event.deltaY) > Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
    if (Math.abs(delta) < 12) return;
    const rect = mount.getBoundingClientRect();
    const x = event.clientX - rect.left;
    if (x < rect.width * .2 || x > rect.width * .8) return;
    const step = delta > 0 ? 1 : -1;
    const next = state.index + step;
    if (next < 0 || next >= state.queue.length) return;
    event.preventDefault();
    onSelect(next);
  };

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerUp);
  canvas.addEventListener('dblclick', onDoubleClick);
  mount.addEventListener('wheel', onWheel, { passive: false });

  const visibilityObserver = typeof IntersectionObserver !== 'undefined'
    ? new IntersectionObserver(entries => {
        inView = entries.some(entry => entry.isIntersecting);
        if (inView && requestedVisible) init().then(start);
        else stop();
      }, { threshold: .01, rootMargin: '100px 0px' })
    : null;
  if (visibilityObserver) visibilityObserver.observe(mount);
  else inView = true;

  const onVisibilityChange = () => document.hidden ? stop() : start();
  document.addEventListener('visibilitychange', onVisibilityChange);

  return {
    setQueue,
    setVisible,
    playSound: playCassetteSound,
    destroy() {
      disposed = true;
      stop();
      visibilityObserver?.disconnect();
      mount.__rythmCassetteResizeObserver?.disconnect();
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerUp);
      canvas.removeEventListener('dblclick', onDoubleClick);
      mount.removeEventListener('wheel', onWheel);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (renderer) renderer.dispose();
      if (cassetteAudioContext) cassetteAudioContext.close().catch(() => {});
      models.forEach(model => {
        model.labelTexture?.dispose();
        model.labelBackTexture?.dispose();
        model.group.traverse(object => {
          object.geometry?.dispose?.();
          if (Array.isArray(object.material)) object.material.forEach(material => material.dispose?.());
          else object.material?.dispose?.();
        });
      });
      renderer = null;
    }
  };
}
