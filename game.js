(() => {
  // --- Tunable numbers ---
  const WIDTH = 960;
  const HEIGHT = 540;
  const MAX_DT = 0.05;
  const ENERGY = 100;
  const INK_SPEED = 220;
  const REVERSALS = 3;
  const SEAL_COUNT = 6;
  const NARROW_STEP = 12;
  const NARROW_MIN = 28;
  const NARROW_MAX = 100;
  const MAX_UNDO = 32;

  const SEAL_SLOT = Object.freeze({
    width: 68,
    height: 44,
    gap: 10,
    y: HEIGHT - 84,
  });

  const PAGE = Object.freeze({
    x: 42,
    y: 26,
    w: WIDTH - 84,
    h: HEIGHT - 52,
    radius: 6,
  });

  // Deterministic paper fiber specks so texture never flickers between frames
  const PAPER_SPECKS = (() => {
    const specks = [];
    let seed = 1337;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    for (let i = 0; i < 240; i += 1) {
      specks.push({
        x: PAGE.x + rand() * PAGE.w,
        y: PAGE.y + rand() * PAGE.h,
        r: 0.6 + rand() * 1.4,
        alpha: 0.03 + rand() * 0.06,
        warm: rand() > 0.45,
      });
    }
    return specks;
  })();

  const STATES = Object.freeze({
    MENU: "menu",
    PLAYING: "playing",
    PAUSED: "paused",
    WIN: "win",
    LOST: "lost",
  });

  const canvas = document.getElementById("game-canvas");
  const ctx = canvas.getContext("2d");

  const overlay = document.getElementById("overlay");
  const overlayEyebrow = document.getElementById("overlay-eyebrow");
  const overlayTitle = document.getElementById("overlay-title");
  const overlayDesc = document.getElementById("overlay-desc");
  const overlayStats = document.getElementById("overlay-stats");
  const overlayTime = document.getElementById("overlay-time");
  const overlayActions = document.getElementById("overlay-actions");
  const statusPills = Array.from(document.querySelectorAll(".status-pill"));

  // --- Single game data object ---
  const G = {
    state: STATES.MENU,
    elapsed: 0,
    ambientTime: 0,
    energy: ENERGY,
    inkSpeed: INK_SPEED,
    reversals: REVERSALS,
    selectedSeal: 1,
    aperture: NARROW_MAX,
    activePulse: 0,
    activations: 0,
    lastAction: "Ready",
    history: [],
    mouse: {
      x: WIDTH / 2,
      y: HEIGHT / 2,
      down: false,
      inside: false,
    },
    keys: {},
    fps: 0,
    frameCount: 0,
    fpsTimer: 0,
    lastTimestamp: 0,
    rafId: null,
  };

  function getSealRect(index) {
    const totalW = SEAL_COUNT * SEAL_SLOT.width + (SEAL_COUNT - 1) * SEAL_SLOT.gap;
    const startX = (WIDTH - totalW) / 2;
    return {
      x: startX + index * (SEAL_SLOT.width + SEAL_SLOT.gap),
      y: SEAL_SLOT.y,
      w: SEAL_SLOT.width,
      h: SEAL_SLOT.height,
    };
  }

  function pushUndo() {
    G.history.push({
      selectedSeal: G.selectedSeal,
      aperture: G.aperture,
      energy: G.energy,
      reversals: G.reversals,
      activations: G.activations,
    });
    if (G.history.length > MAX_UNDO) {
      G.history.shift();
    }
  }

  function selectSeal(sealNumber) {
    if (sealNumber < 1 || sealNumber > SEAL_COUNT) return;
    if (G.selectedSeal === sealNumber) {
      G.lastAction = `Seal ${sealNumber} selected`;
      return;
    }
    pushUndo();
    G.selectedSeal = sealNumber;
    G.lastAction = `Seal ${sealNumber} selected`;
  }

  function adjustNarrow(delta) {
    const next = Math.max(NARROW_MIN, Math.min(NARROW_MAX, G.aperture + delta));
    if (next === G.aperture) return;
    pushUndo();
    G.aperture = next;
    G.lastAction = `${delta < 0 ? "Narrowed" : "Widened"} (${G.aperture})`;
  }

  function activate() {
    pushUndo();
    G.activePulse = 1;
    G.activations += 1;
    G.lastAction = `Activated Seal ${G.selectedSeal}`;
  }

  function undo() {
    if (G.history.length === 0) {
      G.lastAction = "Nothing to undo";
      return;
    }
    const prev = G.history.pop();
    G.selectedSeal = prev.selectedSeal;
    G.aperture = prev.aperture;
    G.energy = prev.energy;
    G.reversals = prev.reversals;
    G.activations = prev.activations;
    G.lastAction = `Undid (${G.history.length} left)`;
  }

  function getCanvasCoords(event) {
    const rect = canvas.getBoundingClientRect();
    const scaleX = WIDTH / rect.width;
    const scaleY = HEIGHT / rect.height;
    return {
      x: (event.clientX - rect.left) * scaleX,
      y: (event.clientY - rect.top) * scaleY,
    };
  }

  function hitTestSeal(x, y) {
    for (let i = 0; i < SEAL_COUNT; i += 1) {
      const r = getSealRect(i);
      if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) {
        return i + 1;
      }
    }
    return 0;
  }

  function formatTime(seconds) {
    const total = Math.max(0, Math.floor(seconds));
    const mins = String(Math.floor(total / 60)).padStart(2, "0");
    const secs = String(total % 60).padStart(2, "0");
    return `${mins}:${secs}`;
  }

  function makeButton(label, variant, onClick) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `btn ${variant}`;
    button.textContent = label;
    button.addEventListener("click", onClick);
    return button;
  }

  function updateStatusPills() {
    for (const pill of statusPills) {
      const isActive = pill.dataset.state === G.state;
      pill.setAttribute("aria-pressed", String(isActive));
    }
  }

  function renderOverlay() {
    overlayActions.innerHTML = "";
    overlayStats.hidden = true;

    if (G.state === STATES.PLAYING) {
      overlay.hidden = true;
      return;
    }

    overlay.hidden = false;

    if (G.state === STATES.MENU) {
      overlayEyebrow.textContent = "LUTHIER BOBBIN";
      overlayTitle.textContent = "Ready to Play";
      overlayDesc.textContent =
        "960 × 540 canvas loop ready. Start playing or switch status states below.";
      overlayActions.append(makeButton("Start Game", "btn-primary", startGame));
      return;
    }

    if (G.state === STATES.PAUSED) {
      overlayEyebrow.textContent = "PAUSED";
      overlayTitle.textContent = "Game Paused";
      overlayDesc.textContent = "The simulation clock is frozen until you resume.";
      overlayTime.textContent = formatTime(G.elapsed);
      overlayStats.hidden = false;
      overlayActions.append(
        makeButton("Resume", "btn-primary", () => setState(STATES.PLAYING)),
        makeButton("Restart", "btn-secondary", startGame),
        makeButton("Menu", "btn-secondary", () => setState(STATES.MENU))
      );
      return;
    }

    if (G.state === STATES.WIN) {
      overlayEyebrow.textContent = "WIN";
      overlayTitle.textContent = "You Win!";
      overlayDesc.textContent = "Completed the run. Ready for another round?";
      overlayTime.textContent = formatTime(G.elapsed);
      overlayStats.hidden = false;
      overlayActions.append(
        makeButton("Play Again", "btn-primary", startGame),
        makeButton("Menu", "btn-secondary", () => setState(STATES.MENU))
      );
      return;
    }

    if (G.state === STATES.LOST) {
      overlayEyebrow.textContent = "LOST";
      overlayTitle.textContent = "Game Over";
      overlayDesc.textContent = "Better luck next run. Try again whenever you are ready.";
      overlayTime.textContent = formatTime(G.elapsed);
      overlayStats.hidden = false;
      overlayActions.append(
        makeButton("Try Again", "btn-primary", startGame),
        makeButton("Menu", "btn-secondary", () => setState(STATES.MENU))
      );
    }
  }

  function setState(nextState) {
    if (!Object.values(STATES).includes(nextState)) return;
    G.state = nextState;
    updateStatusPills();
    renderOverlay();
  }

  function resetRun() {
    G.elapsed = 0;
    G.energy = ENERGY;
    G.inkSpeed = INK_SPEED;
    G.reversals = REVERSALS;
    G.selectedSeal = 1;
    G.aperture = NARROW_MAX;
    G.activePulse = 0;
    G.activations = 0;
    G.lastAction = "Ready";
    G.history = [];
  }

  function startGame() {
    resetRun();
    setState(STATES.PLAYING);
  }

  function update(dt) {
    // Subtle background motion on menu; active gameplay timer only in PLAYING.
    if (G.state === STATES.MENU) {
      G.ambientTime += dt;
    } else if (G.state === STATES.PLAYING) {
      G.ambientTime += dt;
      G.elapsed += dt;
      if (G.activePulse > 0) {
        G.activePulse = Math.max(0, G.activePulse - dt * 3.2);
      }
    }
  }

  function drawGrid() {
    const step = 48;
    ctx.strokeStyle = "rgba(255, 255, 255, 0.035)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = step; x < WIDTH; x += step) {
      ctx.moveTo(x + 0.5, 0);
      ctx.lineTo(x + 0.5, HEIGHT);
    }
    for (let y = step; y < HEIGHT; y += step) {
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(WIDTH, y + 0.5);
    }
    ctx.stroke();
  }

  function makeGoldGradient(x0, y0, x1, y1) {
    const g = ctx.createLinearGradient(x0, y0, x1, y1);
    g.addColorStop(0, "#a87922");
    g.addColorStop(0.28, "#f0d37e");
    g.addColorStop(0.5, "#c89532");
    g.addColorStop(0.75, "#f7e3a3");
    g.addColorStop(1, "#9a6c1d");
    return g;
  }

  function drawParchmentPage() {
    const { x, y, w, h, radius } = PAGE;

    ctx.save();

    // Soft outer shadow separating the page from the dark backdrop
    ctx.shadowColor = "rgba(0, 0, 0, 0.55)";
    ctx.shadowBlur = 24;
    ctx.shadowOffsetY = 8;

    const vellum = ctx.createRadialGradient(
      WIDTH / 2,
      HEIGHT / 2 - 20,
      80,
      WIDTH / 2,
      HEIGHT / 2,
      w * 0.62
    );
    vellum.addColorStop(0, "#fbf3e0");
    vellum.addColorStop(0.62, "#f0e1be");
    vellum.addColorStop(1, "#dcc391");

    ctx.fillStyle = vellum;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    ctx.fill();

    // Reset shadow for inner details
    ctx.shadowColor = "transparent";
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;

    // Subtle aged edge vignette clipped to the page
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    ctx.clip();

    const edge = ctx.createRadialGradient(
      WIDTH / 2,
      HEIGHT / 2,
      w * 0.25,
      WIDTH / 2,
      HEIGHT / 2,
      w * 0.65
    );
    edge.addColorStop(0, "rgba(130, 88, 36, 0)");
    edge.addColorStop(1, "rgba(120, 78, 28, 0.22)");
    ctx.fillStyle = edge;
    ctx.fillRect(x, y, w, h);

    // Light deterministic paper grain
    for (const s of PAPER_SPECKS) {
      ctx.fillStyle = s.warm
        ? `rgba(135, 92, 42, ${s.alpha})`
        : `rgba(255, 250, 236, ${s.alpha + 0.03})`;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Very faint manuscript ruling lines
    ctx.strokeStyle = "rgba(148, 108, 56, 0.12)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let ly = y + 92; ly < y + h - 98; ly += 28) {
      ctx.moveTo(x + 42, ly + 0.5);
      ctx.lineTo(x + w - 42, ly + 0.5);
    }
    ctx.stroke();

    ctx.restore();

    // Ornate double gold border
    const gold = makeGoldGradient(x, y, x + w, y + h);
    ctx.strokeStyle = gold;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.roundRect(x + 6, y + 6, w - 12, h - 12, 4);
    ctx.stroke();

    ctx.strokeStyle = "rgba(138, 97, 28, 0.55)";
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.roundRect(x + 15, y + 15, w - 30, h - 30, 3);
    ctx.stroke();

    ctx.strokeStyle = gold;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(x + 20, y + 20, w - 40, h - 40, 2);
    ctx.stroke();

    // Corner diamond rosettes
    const corners = [
      [x + 13, y + 13],
      [x + w - 13, y + 13],
      [x + 13, y + h - 13],
      [x + w - 13, y + h - 13],
    ];
    for (const [cx, cy] of corners) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = "#f4dc91";
      ctx.strokeStyle = "#8f651d";
      ctx.lineWidth = 1.5;
      ctx.fillRect(-6, -6, 12, 12);
      ctx.strokeRect(-6, -6, 12, 12);
      ctx.restore();
    }

    ctx.restore();
  }

  function drawVineLeaf(x, y, angle, size) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(size * 0.55, -size * 0.45, size, 0);
    ctx.quadraticCurveTo(size * 0.55, size * 0.45, 0, 0);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  function drawCornerVine(originX, originY, flipX, flipY) {
    ctx.save();
    ctx.translate(originX, originY);
    ctx.scale(flipX, flipY);

    ctx.strokeStyle = "rgba(118, 96, 52, 0.34)";
    ctx.fillStyle = "rgba(138, 122, 68, 0.16)";
    ctx.lineWidth = 1.4;
    ctx.lineCap = "round";

    // Horizontal trailing stem
    ctx.beginPath();
    ctx.moveTo(0, 6);
    ctx.bezierCurveTo(42, 2, 74, 24, 128, 12);
    ctx.bezierCurveTo(164, 4, 192, 18, 224, 10);
    ctx.stroke();

    // Vertical trailing stem
    ctx.beginPath();
    ctx.moveTo(6, 0);
    ctx.bezierCurveTo(2, 38, 22, 68, 11, 116);
    ctx.bezierCurveTo(4, 146, 18, 168, 12, 196);
    ctx.stroke();

    // Small curl tendrils
    ctx.beginPath();
    ctx.arc(128, 12, 7, Math.PI * 0.9, Math.PI * 2.55);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(11, 116, 6.5, -Math.PI * 0.1, Math.PI * 1.55);
    ctx.stroke();

    // Delicate leaves along both stems
    drawVineLeaf(38, 7, -0.45, 11);
    drawVineLeaf(68, 14, 0.65, 12);
    drawVineLeaf(102, 16, -0.5, 10);
    drawVineLeaf(158, 9, 0.4, 11);
    drawVineLeaf(194, 13, -0.35, 9);

    drawVineLeaf(9, 34, 1.1, 11);
    drawVineLeaf(15, 66, 0.15, 12);
    drawVineLeaf(14, 96, 1.35, 10);
    drawVineLeaf(10, 148, 0.35, 10);
    drawVineLeaf(15, 174, 1.2, 8.5);

    // Subtle blossom dots
    ctx.fillStyle = "rgba(186, 138, 46, 0.36)";
    for (const [bx, by] of [
      [14, 14],
      [88, 19],
      [212, 12],
      [18, 84],
      [13, 186],
    ]) {
      ctx.beginPath();
      ctx.arc(bx, by, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  function drawVineDrawings() {
    const pad = 28;
    drawCornerVine(PAGE.x + pad, PAGE.y + pad, 1, 1);
    drawCornerVine(PAGE.x + PAGE.w - pad, PAGE.y + pad, -1, 1);
    drawCornerVine(PAGE.x + pad, PAGE.y + PAGE.h - pad, 1, -1);
    drawCornerVine(PAGE.x + PAGE.w - pad, PAGE.y + PAGE.h - pad, -1, -1);
  }

  function drawFancyInitial() {
    const bx = PAGE.x + 56;
    const by = PAGE.y + 84;
    const size = 96;

    ctx.save();

    // Illuminated box backing
    const boxGrad = ctx.createLinearGradient(bx, by, bx + size, by + size);
    boxGrad.addColorStop(0, "rgba(196, 148, 52, 0.22)");
    boxGrad.addColorStop(1, "rgba(130, 88, 32, 0.14)");
    ctx.fillStyle = boxGrad;
    ctx.beginPath();
    ctx.roundRect(bx, by, size, size, 6);
    ctx.fill();

    // Box gold double border
    ctx.strokeStyle = makeGoldGradient(bx, by, bx + size, by + size);
    ctx.lineWidth = 2.5;
    ctx.stroke();

    ctx.strokeStyle = "rgba(122, 82, 24, 0.45)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(bx + 6, by + 6, size - 12, size - 12, 3);
    ctx.stroke();

    // Subtle filigree cross-flourish inside the box
    ctx.strokeStyle = "rgba(148, 106, 40, 0.22)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(bx + size / 2, by + size / 2, 31, 0, Math.PI * 2);
    ctx.stroke();

    // Big fancy illuminated serif "L"
    ctx.font = '700 72px Georgia, "Times New Roman", serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    // Drop shadow
    ctx.fillStyle = "rgba(74, 48, 18, 0.28)";
    ctx.fillText("L", bx + size / 2 + 2.5, by + size / 2 + 5.5);

    // Rich gold-leaf fill with dark sepia outline
    ctx.fillStyle = makeGoldGradient(bx + 18, by + 12, bx + size - 18, by + size - 12);
    ctx.fillText("L", bx + size / 2, by + size / 2 + 3);
    ctx.strokeStyle = "#6e4b16";
    ctx.lineWidth = 1.6;
    ctx.strokeText("L", bx + size / 2, by + size / 2 + 3);

    // Small decorative flourish under the initial
    ctx.strokeStyle = "rgba(122, 82, 24, 0.48)";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(bx + 14, by + size - 12);
    ctx.quadraticCurveTo(bx + size / 2, by + size - 4, bx + size - 14, by + size - 12);
    ctx.stroke();

    // Quiet illuminated folio caption next to the drop cap
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillStyle = "rgba(88, 60, 28, 0.72)";
    ctx.font = 'italic 600 18px Georgia, "Times New Roman", serif';
    ctx.fillText("uthier", bx + size + 12, by + 12);
    ctx.fillStyle = "rgba(104, 72, 34, 0.55)";
    ctx.font = 'italic 13px Georgia, "Times New Roman", serif';
    ctx.fillText("bobbin folio", bx + size + 14, by + 37);

    ctx.restore();
  }

  function drawCenterVisual() {
    const cx = WIDTH / 2 + 12;
    const cy = HEIGHT / 2 - 4;
    const t = G.ambientTime;
    const radius = 34 + (G.aperture / NARROW_MAX) * 62;
    const pulse = G.activePulse;

    ctx.save();
    ctx.translate(cx, cy);

    // Activation pulse wave
    if (pulse > 0) {
      ctx.strokeStyle = `rgba(182, 128, 30, ${pulse * 0.75})`;
      ctx.lineWidth = 4 * pulse;
      ctx.beginPath();
      ctx.arc(0, 0, radius + (1 - pulse) * 52, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Outer ring reflects Q/E narrow aperture
    ctx.strokeStyle =
      G.state === STATES.PLAYING
        ? "rgba(44, 114, 74, 0.5)"
        : "rgba(138, 96, 30, 0.35)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.stroke();

    // Orbiting loop indicator so active vs paused loop is visually obvious
    const angle = t * 1.4;
    const orbX = Math.cos(angle) * radius;
    const orbY = Math.sin(angle) * radius;
    ctx.fillStyle = G.state === STATES.PLAYING ? "#2c7a4d" : "#b88424";
    ctx.beginPath();
    ctx.arc(orbX, orbY, 6, 0, Math.PI * 2);
    ctx.fill();

    // Rotating bobbin-like center mark
    ctx.rotate(t * 0.5);
    ctx.strokeStyle =
      pulse > 0 ? "#b88424" : "rgba(82, 56, 26, 0.45)";
    ctx.lineWidth = 2;
    ctx.strokeRect(-22, -22, 44, 44);

    ctx.fillStyle =
      pulse > 0 ? "rgba(218, 170, 68, 0.35)" : "rgba(120, 84, 34, 0.14)";
    ctx.beginPath();
    ctx.arc(0, 0, 11, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();

    // Selected seal label centered under the ring
    ctx.save();
    ctx.fillStyle = "rgba(68, 46, 22, 0.85)";
    ctx.font = '600 12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.textAlign = "center";
    ctx.fillText(
      `SEAL ${G.selectedSeal}  ·  GAP ${G.aperture}  ·  ${G.lastAction.toUpperCase()}`,
      cx,
      cy + radius + 24
    );
    ctx.restore();
  }

  function drawSealDock() {
    ctx.save();
    for (let i = 0; i < SEAL_COUNT; i += 1) {
      const sealNumber = i + 1;
      const r = getSealRect(i);
      const selected = G.selectedSeal === sealNumber;
      const hovered =
        G.mouse.inside &&
        G.mouse.x >= r.x &&
        G.mouse.x <= r.x + r.w &&
        G.mouse.y >= r.y &&
        G.mouse.y <= r.y + r.h;

      ctx.fillStyle = selected
        ? "rgba(202, 148, 42, 0.28)"
        : hovered
          ? "rgba(130, 88, 32, 0.16)"
          : "rgba(92, 64, 28, 0.1)";
      ctx.strokeStyle = selected
        ? "#9c6d1b"
        : hovered
          ? "rgba(110, 74, 26, 0.58)"
          : "rgba(120, 84, 34, 0.32)";
      ctx.lineWidth = selected ? 2.2 : 1;

      ctx.beginPath();
      ctx.roundRect(r.x, r.y, r.w, r.h, 8);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = selected ? "#4a300b" : "#5e411d";
      ctx.font = '700 13px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(`[${sealNumber}]`, r.x + r.w / 2, r.y + 15);

      ctx.fillStyle = selected ? "#5b3b0f" : "#7c5a2c";
      ctx.font = '600 10px system-ui, -apple-system, "Segoe UI", sans-serif';
      ctx.fillText(`SEAL ${sealNumber}`, r.x + r.w / 2, r.y + 31);
    }
    ctx.restore();
  }

  function drawMouseReticle() {
    if (!G.mouse.inside || G.state !== STATES.PLAYING) return;
    if (hitTestSeal(G.mouse.x, G.mouse.y) > 0) return;

    ctx.save();
    ctx.translate(G.mouse.x, G.mouse.y);
    ctx.strokeStyle = G.mouse.down
      ? "rgba(156, 109, 27, 0.95)"
      : "rgba(74, 48, 22, 0.5)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(0, 0, G.mouse.down ? 8 : 11, 0, Math.PI * 2);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(-4, 0);
    ctx.lineTo(4, 0);
    ctx.moveTo(0, -4);
    ctx.lineTo(0, 4);
    ctx.stroke();
    ctx.restore();
  }

  function drawHud() {
    ctx.save();
    ctx.fillStyle = "rgba(38, 28, 16, 0.84)";
    ctx.strokeStyle = "rgba(218, 174, 78, 0.48)";
    ctx.lineWidth = 1;

    // Top-left status badge
    ctx.beginPath();
    ctx.roundRect(76, 56, 178, 32, 7);
    ctx.fill();
    ctx.stroke();

    const dotColor =
      G.state === STATES.PLAYING
        ? "#5cd69a"
        : G.state === STATES.PAUSED
          ? "#f2c96b"
          : G.state === STATES.WIN
            ? "#e5b869"
            : G.state === STATES.LOST
              ? "#f26d6d"
              : "#78aaff";

    ctx.fillStyle = dotColor;
    ctx.beginPath();
    ctx.arc(92, 72, 5, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#f7eedb";
    ctx.font = '600 11px system-ui, -apple-system, "Segoe UI", sans-serif';
    ctx.textBaseline = "middle";
    ctx.fillText(`STATUS: ${G.state.toUpperCase()}`, 106, 72.5);

    // Top-center tuning stats from G
    ctx.fillStyle = "rgba(38, 28, 16, 0.84)";
    ctx.beginPath();
    ctx.roundRect(WIDTH / 2 - 166, 56, 332, 32, 7);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = "#f3e3bd";
    ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.textAlign = "center";
    ctx.fillText(
      `ENERGY ${Math.round(G.energy)}  |  INK ${G.inkSpeed}  |  REV ${G.reversals}`,
      WIDTH / 2,
      72.5
    );

    // Top-right metrics (time & FPS)
    ctx.fillStyle = "rgba(38, 28, 16, 0.84)";
    ctx.beginPath();
    ctx.roundRect(WIDTH - 254, 56, 178, 32, 7);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = "#f3e3bd";
    ctx.textAlign = "right";
    ctx.fillText(
      `${formatTime(G.elapsed)}  |  ${String(G.fps).padStart(2, " ")} FPS`,
      WIDTH - 90,
      72.5
    );

    ctx.restore();
  }

  function render() {
    const bg = ctx.createRadialGradient(
      WIDTH / 2,
      HEIGHT / 2,
      40,
      WIDTH / 2,
      HEIGHT / 2,
      WIDTH * 0.65
    );
    bg.addColorStop(0, "#171c28");
    bg.addColorStop(1, "#0d1017");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    drawGrid();
    drawParchmentPage();
    drawVineDrawings();
    drawFancyInitial();
    drawCenterVisual();
    drawSealDock();
    drawHud();
    drawMouseReticle();
  }

  function loop(timestamp) {
    if (!G.lastTimestamp) {
      G.lastTimestamp = timestamp;
    }

    const dt = Math.min((timestamp - G.lastTimestamp) / 1000, MAX_DT);
    G.lastTimestamp = timestamp;

    G.frameCount += 1;
    G.fpsTimer += dt;
    if (G.fpsTimer >= 0.5) {
      G.fps = Math.round(G.frameCount / G.fpsTimer);
      G.frameCount = 0;
      G.fpsTimer = 0;
    }

    update(dt);
    render();

    G.rafId = window.requestAnimationFrame(loop);
  }

  for (const pill of statusPills) {
    pill.addEventListener("click", () => {
      const targetState = pill.dataset.state;
      if (targetState === STATES.PLAYING && G.state !== STATES.PAUSED) {
        startGame();
      } else {
        setState(targetState);
      }
    });
  }

  canvas.addEventListener("mousemove", (event) => {
    const pos = getCanvasCoords(event);
    G.mouse.x = pos.x;
    G.mouse.y = pos.y;
    G.mouse.inside = true;
  });

  canvas.addEventListener("mousedown", (event) => {
    if (event.button !== 0) return;
    const pos = getCanvasCoords(event);
    G.mouse.x = pos.x;
    G.mouse.y = pos.y;
    G.mouse.down = true;

    if (G.state !== STATES.PLAYING) return;

    const clickedSeal = hitTestSeal(pos.x, pos.y);
    if (clickedSeal > 0) {
      selectSeal(clickedSeal);
    } else {
      activate();
    }
  });

  window.addEventListener("mouseup", () => {
    G.mouse.down = false;
  });

  canvas.addEventListener("mouseleave", () => {
    G.mouse.inside = false;
  });

  window.addEventListener("keydown", (event) => {
    const key = event.key.toLowerCase();
    G.keys[key] = true;

    if (event.repeat && (key === " " || key === "p" || key === "r" || key === "z")) {
      return;
    }

    // Number keys 1-6 select seals
    if (key >= "1" && key <= String(SEAL_COUNT)) {
      if (G.state === STATES.PLAYING) {
        selectSeal(Number(key));
      }
      return;
    }

    // Q / E narrow and widen
    if (key === "q" && G.state === STATES.PLAYING) {
      adjustNarrow(-NARROW_STEP);
      return;
    }

    if (key === "e" && G.state === STATES.PLAYING) {
      adjustNarrow(NARROW_STEP);
      return;
    }

    // Space activates (or starts from menu/end screens)
    if (key === " ") {
      event.preventDefault();
      if (G.state === STATES.PLAYING) {
        activate();
      } else if (G.state === STATES.MENU || G.state === STATES.WIN || G.state === STATES.LOST) {
        startGame();
      }
      return;
    }

    if (key === "enter") {
      if (G.state === STATES.MENU || G.state === STATES.WIN || G.state === STATES.LOST) {
        event.preventDefault();
        startGame();
      }
      return;
    }

    if (key === "p" || key === "escape") {
      if (G.state === STATES.PLAYING) {
        setState(STATES.PAUSED);
      } else if (G.state === STATES.PAUSED) {
        setState(STATES.PLAYING);
      }
      return;
    }

    if (key === "z" && G.state === STATES.PLAYING) {
      undo();
      return;
    }

    if (key === "w" && G.state === STATES.PLAYING) {
      setState(STATES.WIN);
      return;
    }

    if (key === "l" && G.state === STATES.PLAYING) {
      setState(STATES.LOST);
      return;
    }

    if (key === "r" && G.state !== STATES.MENU) {
      startGame();
    }
  });

  window.addEventListener("keyup", (event) => {
    G.keys[event.key.toLowerCase()] = false;
  });

  setState(STATES.MENU);
  G.rafId = window.requestAnimationFrame(loop);
})();
