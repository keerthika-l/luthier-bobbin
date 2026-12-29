(() => {
  // --- Tunable numbers ---
  const WIDTH = 960;
  const HEIGHT = 540;
  const MAX_DT = 0.05;
  const ENERGY = 100;
  const INK_SPEED = 220;
  const REVERSALS = 3;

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
    fps: 0,
    frameCount: 0,
    fpsTimer: 0,
    lastTimestamp: 0,
    rafId: null,
  };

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
    const cy = HEIGHT / 2;
    const t = G.ambientTime;

    ctx.save();
    ctx.translate(cx, cy);

    // Outer subtle ring
    ctx.strokeStyle =
      G.state === STATES.PLAYING
        ? "rgba(92, 214, 154, 0.25)"
        : "rgba(229, 184, 105, 0.16)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, 96, 0, Math.PI * 2);
    ctx.stroke();

    // Orbiting loop indicator so active vs paused loop is visually obvious
    const angle = t * 1.4;
    const orbX = Math.cos(angle) * 96;
    const orbY = Math.sin(angle) * 96;
    ctx.fillStyle = G.state === STATES.PLAYING ? "#5cd69a" : "#e5b869";
    ctx.beginPath();
    ctx.arc(orbX, orbY, 6, 0, Math.PI * 2);
    ctx.fill();

    // Rotating bobbin-like center mark
    ctx.rotate(t * 0.5);
    ctx.strokeStyle = "rgba(238, 241, 246, 0.35)";
    ctx.lineWidth = 2;
    ctx.strokeRect(-26, -26, 52, 52);

    ctx.fillStyle = "rgba(238, 241, 246, 0.12)";
    ctx.beginPath();
    ctx.arc(0, 0, 12, 0, Math.PI * 2);
    ctx.fill();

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
    drawHud();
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

  window.addEventListener("keydown", (event) => {
    const key = event.key.toLowerCase();

    if (key === "enter" || key === " ") {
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

  setState(STATES.MENU);
  G.rafId = window.requestAnimationFrame(loop);
})();
