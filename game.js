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
    y: HEIGHT - 62,
  });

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

  function drawCenterVisual() {
    const cx = WIDTH / 2;
    const cy = HEIGHT / 2 - 18;
    const t = G.ambientTime;
    const radius = 38 + (G.aperture / NARROW_MAX) * 70;
    const pulse = G.activePulse;

    ctx.save();
    ctx.translate(cx, cy);

    // Activation pulse wave
    if (pulse > 0) {
      ctx.strokeStyle = `rgba(229, 184, 105, ${pulse * 0.7})`;
      ctx.lineWidth = 4 * pulse;
      ctx.beginPath();
      ctx.arc(0, 0, radius + (1 - pulse) * 58, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Outer ring reflects Q/E narrow aperture
    ctx.strokeStyle =
      G.state === STATES.PLAYING
        ? "rgba(92, 214, 154, 0.35)"
        : "rgba(229, 184, 105, 0.16)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.stroke();

    // Orbiting loop indicator so active vs paused loop is visually obvious
    const angle = t * 1.4;
    const orbX = Math.cos(angle) * radius;
    const orbY = Math.sin(angle) * radius;
    ctx.fillStyle = G.state === STATES.PLAYING ? "#5cd69a" : "#e5b869";
    ctx.beginPath();
    ctx.arc(orbX, orbY, 6, 0, Math.PI * 2);
    ctx.fill();

    // Rotating bobbin-like center mark
    ctx.rotate(t * 0.5);
    ctx.strokeStyle =
      pulse > 0 ? "#e5b869" : "rgba(238, 241, 246, 0.38)";
    ctx.lineWidth = 2;
    ctx.strokeRect(-24, -24, 48, 48);

    ctx.fillStyle =
      pulse > 0 ? "rgba(229, 184, 105, 0.35)" : "rgba(238, 241, 246, 0.12)";
    ctx.beginPath();
    ctx.arc(0, 0, 12, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();

    // Selected seal label centered under the ring
    ctx.save();
    ctx.fillStyle = "rgba(205, 213, 225, 0.85)";
    ctx.font = '600 12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.textAlign = "center";
    ctx.fillText(
      `SEAL ${G.selectedSeal}  ·  GAP ${G.aperture}  ·  ${G.lastAction.toUpperCase()}`,
      cx,
      cy + radius + 28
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
        ? "rgba(229, 184, 105, 0.22)"
        : hovered
          ? "rgba(255, 255, 255, 0.08)"
          : "rgba(11, 13, 18, 0.72)";
      ctx.strokeStyle = selected
        ? "#e5b869"
        : hovered
          ? "rgba(255, 255, 255, 0.28)"
          : "rgba(255, 255, 255, 0.1)";
      ctx.lineWidth = selected ? 2 : 1;

      ctx.beginPath();
      ctx.roundRect(r.x, r.y, r.w, r.h, 8);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = selected ? "#f5d79b" : "#cbd5e1";
      ctx.font = '700 13px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(`[${sealNumber}]`, r.x + r.w / 2, r.y + 15);

      ctx.fillStyle = selected ? "#eef1f6" : "#8892a4";
      ctx.font = '500 10px system-ui, -apple-system, "Segoe UI", sans-serif';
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
      ? "rgba(229, 184, 105, 0.9)"
      : "rgba(238, 241, 246, 0.35)";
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
    ctx.fillStyle = "rgba(11, 13, 18, 0.72)";
    ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
    ctx.lineWidth = 1;

    // Top-left status badge
    ctx.beginPath();
    ctx.roundRect(18, 16, 178, 34, 8);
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
    ctx.arc(34, 33, 5, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#eef1f6";
    ctx.font = '600 12px system-ui, -apple-system, "Segoe UI", sans-serif';
    ctx.textBaseline = "middle";
    ctx.fillText(`STATUS: ${G.state.toUpperCase()}`, 48, 33.5);

    // Top-center tuning stats from G
    ctx.fillStyle = "rgba(11, 13, 18, 0.72)";
    ctx.beginPath();
    ctx.roundRect(WIDTH / 2 - 170, 16, 340, 34, 8);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = "#cdd5e1";
    ctx.font = '600 12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.textAlign = "center";
    ctx.fillText(
      `ENERGY ${Math.round(G.energy)}  |  INK ${G.inkSpeed}  |  REV ${G.reversals}`,
      WIDTH / 2,
      33.5
    );

    // Top-right metrics (time & FPS)
    ctx.fillStyle = "rgba(11, 13, 18, 0.72)";
    ctx.beginPath();
    ctx.roundRect(WIDTH - 196, 16, 178, 34, 8);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = "#cdd5e1";
    ctx.textAlign = "right";
    ctx.fillText(
      `${formatTime(G.elapsed)}  |  ${String(G.fps).padStart(2, " ")} FPS`,
      WIDTH - 32,
      33.5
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
