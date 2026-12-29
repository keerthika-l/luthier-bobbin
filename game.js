(() => {
  const WIDTH = 960;
  const HEIGHT = 540;
  const MAX_DT = 0.05;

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

  const game = {
    state: STATES.MENU,
    elapsed: 0,
    ambientTime: 0,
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
      const isActive = pill.dataset.state === game.state;
      pill.setAttribute("aria-pressed", String(isActive));
    }
  }

  function renderOverlay() {
    overlayActions.innerHTML = "";
    overlayStats.hidden = true;

    if (game.state === STATES.PLAYING) {
      overlay.hidden = true;
      return;
    }

    overlay.hidden = false;

    if (game.state === STATES.MENU) {
      overlayEyebrow.textContent = "LUTHIER BOBBIN";
      overlayTitle.textContent = "Ready to Play";
      overlayDesc.textContent =
        "960 × 540 canvas loop ready. Start playing or switch status states below.";
      overlayActions.append(makeButton("Start Game", "btn-primary", startGame));
      return;
    }

    if (game.state === STATES.PAUSED) {
      overlayEyebrow.textContent = "PAUSED";
      overlayTitle.textContent = "Game Paused";
      overlayDesc.textContent = "The simulation clock is frozen until you resume.";
      overlayTime.textContent = formatTime(game.elapsed);
      overlayStats.hidden = false;
      overlayActions.append(
        makeButton("Resume", "btn-primary", () => setState(STATES.PLAYING)),
        makeButton("Restart", "btn-secondary", startGame),
        makeButton("Menu", "btn-secondary", () => setState(STATES.MENU))
      );
      return;
    }

    if (game.state === STATES.WIN) {
      overlayEyebrow.textContent = "WIN";
      overlayTitle.textContent = "You Win!";
      overlayDesc.textContent = "Completed the run. Ready for another round?";
      overlayTime.textContent = formatTime(game.elapsed);
      overlayStats.hidden = false;
      overlayActions.append(
        makeButton("Play Again", "btn-primary", startGame),
        makeButton("Menu", "btn-secondary", () => setState(STATES.MENU))
      );
      return;
    }

    if (game.state === STATES.LOST) {
      overlayEyebrow.textContent = "LOST";
      overlayTitle.textContent = "Game Over";
      overlayDesc.textContent = "Better luck next run. Try again whenever you are ready.";
      overlayTime.textContent = formatTime(game.elapsed);
      overlayStats.hidden = false;
      overlayActions.append(
        makeButton("Try Again", "btn-primary", startGame),
        makeButton("Menu", "btn-secondary", () => setState(STATES.MENU))
      );
    }
  }

  function setState(nextState) {
    if (!Object.values(STATES).includes(nextState)) return;
    game.state = nextState;
    updateStatusPills();
    renderOverlay();
  }

  function startGame() {
    game.elapsed = 0;
    setState(STATES.PLAYING);
  }

  function update(dt) {
    // Subtle background motion on menu; active gameplay timer only in PLAYING.
    if (game.state === STATES.MENU) {
      game.ambientTime += dt;
    } else if (game.state === STATES.PLAYING) {
      game.ambientTime += dt;
      game.elapsed += dt;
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
    const t = game.ambientTime;

    ctx.save();
    ctx.translate(cx, cy);

    // Outer subtle ring
    ctx.strokeStyle =
      game.state === STATES.PLAYING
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
    ctx.fillStyle = game.state === STATES.PLAYING ? "#5cd69a" : "#e5b869";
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
      game.state === STATES.PLAYING
        ? "#5cd69a"
        : game.state === STATES.PAUSED
          ? "#f2c96b"
          : game.state === STATES.WIN
            ? "#e5b869"
            : game.state === STATES.LOST
              ? "#f26d6d"
              : "#78aaff";

    ctx.fillStyle = dotColor;
    ctx.beginPath();
    ctx.arc(34, 33, 5, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#eef1f6";
    ctx.font = '600 12px system-ui, -apple-system, "Segoe UI", sans-serif';
    ctx.textBaseline = "middle";
    ctx.fillText(`STATUS: ${game.state.toUpperCase()}`, 48, 33.5);

    // Top-right metrics (time & FPS)
    ctx.fillStyle = "rgba(11, 13, 18, 0.72)";
    ctx.beginPath();
    ctx.roundRect(WIDTH - 196, 16, 178, 34, 8);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = "#cdd5e1";
    ctx.font = '600 12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.textAlign = "right";
    ctx.fillText(
      `${formatTime(game.elapsed)}  |  ${String(game.fps).padStart(2, " ")} FPS`,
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
    if (!game.lastTimestamp) {
      game.lastTimestamp = timestamp;
    }

    const dt = Math.min((timestamp - game.lastTimestamp) / 1000, MAX_DT);
    game.lastTimestamp = timestamp;

    game.frameCount += 1;
    game.fpsTimer += dt;
    if (game.fpsTimer >= 0.5) {
      game.fps = Math.round(game.frameCount / game.fpsTimer);
      game.frameCount = 0;
      game.fpsTimer = 0;
    }

    update(dt);
    render();

    game.rafId = window.requestAnimationFrame(loop);
  }

  for (const pill of statusPills) {
    pill.addEventListener("click", () => {
      const targetState = pill.dataset.state;
      if (targetState === STATES.PLAYING && game.state !== STATES.PAUSED) {
        startGame();
      } else {
        setState(targetState);
      }
    });
  }

  window.addEventListener("keydown", (event) => {
    const key = event.key.toLowerCase();

    if (key === "enter" || key === " ") {
      if (game.state === STATES.MENU || game.state === STATES.WIN || game.state === STATES.LOST) {
        event.preventDefault();
        startGame();
      }
      return;
    }

    if (key === "p" || key === "escape") {
      if (game.state === STATES.PLAYING) {
        setState(STATES.PAUSED);
      } else if (game.state === STATES.PAUSED) {
        setState(STATES.PLAYING);
      }
      return;
    }

    if (key === "w" && game.state === STATES.PLAYING) {
      setState(STATES.WIN);
      return;
    }

    if (key === "l" && game.state === STATES.PLAYING) {
      setState(STATES.LOST);
      return;
    }

    if (key === "r" && game.state !== STATES.MENU) {
      startGame();
    }
  });

  setState(STATES.MENU);
  game.rafId = window.requestAnimationFrame(loop);
})();
