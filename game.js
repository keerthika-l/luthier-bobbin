(() => {
  // --- Tunable numbers (HARD difficulty) ---
  const WIDTH = 960;
  const HEIGHT = 540;
  const MAX_DT = 0.05;
  const ENERGY = 65;
  const SEAL_ENERGY_COST = 18;
  const ENERGY_REFILL_PER_SEC = 4;
  const INK_SPEED = 360;
  const INK_SPAWN_INTERVAL = 2.6;
  const INK_MAX_BOLTS = 6;
  const INK_LIFE_SECONDS = 9;
  const BOLT_CLEAR_RATE = 1.4;
  const CORRUPTION_MAX = 100;
  const CORRUPTION_PER_BOLT_SEC = 4.5;
  const CORRUPTION_CLEAR_BONUS = 6;
  const BEST_TIMES_KEY = "luthier_bobbin_best_times_v1";
  const REVERSALS = 3;
  const SEAL_COUNT = 6;
  const NARROW_STEP = 12;
  const NARROW_MIN = 28;
  const NARROW_MAX = 100;
  const MAX_UNDO = 32;
  const APERTURE_FILL_SECONDS = 2.5;
  const NARROW_BEAM_THRESHOLD = 0.6;

  const SEAL_SLOT = Object.freeze({
    width: 68,
    height: 40,
    gap: 10,
    y: HEIGHT - 70,
  });

  const GRID_COLS = 24;
  const GRID_ROWS = 13;
  const TILE = 28;
  const GRID = Object.freeze({
    cols: GRID_COLS,
    rows: GRID_ROWS,
    tile: TILE,
    w: GRID_COLS * TILE,
    h: GRID_ROWS * TILE,
    x: Math.round((WIDTH - GRID_COLS * TILE) / 2),
    y: 96,
  });

  // 24 x 13 text maps:
  // '.' empty | '#' blocker | 'E' emitter | 'S' seal | 'A' aperture | '>','<','^','v' conveyor
  const LEVELS = [
    {
      name: "Tutorial",
      noInk: true,
      maxEnergy: ENERGY,
      inkSpeed: INK_SPEED,
      narrowThreshold: NARROW_BEAM_THRESHOLD,
      crossLaneFlip: false,
      simultaneousWin: false,
      tip: "Click a wax seal (or press Space) to narrow the beam — fill the aperture for 2s to win!",
      rows: [
        "########################",
        "#......................#",
        "#......................#",
        "#......................#",
        "#......................#",
        "#......................#",
        "#..E>>>S>>>>S>>>A>>#...#",
        "#......................#",
        "#......................#",
        "#......................#",
        "#......................#",
        "#......................#",
        "########################",
      ],
    },
    {
      name: "Twin Lanes",
      noInk: false,
      maxEnergy: 55,
      inkSpeed: 440,
      narrowThreshold: 0.8,
      crossLaneFlip: true,
      simultaneousWin: true,
      tip: "HARD: Flipping a lane flips both! Low energy, fast ink, L4+ aim — fill BOTH apertures together!",
      rows: [
        "########################",
        "#......................#",
        "#......................#",
        "#..E>>>S>>>>S>>>A>>#...#",
        "#......................#",
        "#......................#",
        "###..####..####..####..#",
        "#......................#",
        "#......................#",
        "#..E>>>S>>>>S>>>A>>#...#",
        "#......................#",
        "#......................#",
        "########################",
      ],
    },
  ];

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
  const undoBtn = document.getElementById("undo-btn");
  const muteBtn = document.getElementById("mute-btn");

  function getCurrentLevel() {
    return LEVELS[G.mapIndex] || LEVELS[0];
  }

  function getLevelMaxEnergy() {
    return getCurrentLevel().maxEnergy || ENERGY;
  }

  function getLevelNarrowThreshold() {
    return getCurrentLevel().narrowThreshold || NARROW_BEAM_THRESHOLD;
  }

  function loadBestTimes() {
    try {
      const raw = window.localStorage.getItem(BEST_TIMES_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }

  function saveBestTime(levelIndex, seconds) {
    const key = String(levelIndex);
    const prev = G.bestTimes[key];
    if (typeof prev !== "number" || seconds < prev) {
      G.bestTimes[key] = seconds;
      try {
        window.localStorage.setItem(BEST_TIMES_KEY, JSON.stringify(G.bestTimes));
      } catch {
        // Ignore storage quota/privacy errors
      }
      return true;
    }
    return false;
  }

  function getBestTimeLabel(levelIndex) {
    const val = G.bestTimes[String(levelIndex)];
    return typeof val === "number" ? formatTime(val) : "--:--";
  }

  function parseTextMap(rows) {
    const grid = [];
    let sealIdx = 0;
    for (let r = 0; r < GRID_ROWS; r += 1) {
      const line = rows[r] || "";
      const row = [];
      for (let c = 0; c < GRID_COLS; c += 1) {
        const ch = line[c] || ".";
        if (ch === "#") {
          row.push({ type: "blocker", dir: null, row: r, col: c, lit: false, level: 0 });
        } else if (ch === "E") {
          row.push({ type: "emitter", dir: null, row: r, col: c, lit: false, level: 0 });
        } else if (ch === "S") {
          const level = (sealIdx % 5) + 1; // narrowing level 1..5
          sealIdx += 1;
          row.push({ type: "seal", dir: null, row: r, col: c, lit: false, level });
        } else if (ch === "A") {
          row.push({ type: "aperture", dir: null, row: r, col: c, lit: false, level: 0, fill: 0, filled: false, narrowHit: false });
        } else if (ch === ">" || ch === "<" || ch === "^" || ch === "v") {
          row.push({ type: "conveyor", dir: ch, row: r, col: c, lit: false, level: 0 });
        } else {
          row.push({ type: "empty", dir: null, row: r, col: c, lit: false, level: 0 });
        }
      }
      grid.push(row);
    }
    return grid;
  }

  function dirToVector(dir) {
    if (dir === "<") return { dx: -1, dy: 0 };
    if (dir === "^") return { dx: 0, dy: -1 };
    if (dir === "v") return { dx: 0, dy: 1 };
    return { dx: 1, dy: 0 };
  }

  function getEmitterVector(row, col) {
    const candidates = [
      { dx: 1, dy: 0, match: ">" },
      { dx: -1, dy: 0, match: "<" },
      { dx: 0, dy: 1, match: "v" },
      { dx: 0, dy: -1, match: "^" },
    ];
    for (const cand of candidates) {
      const nr = row + cand.dy;
      const nc = col + cand.dx;
      if (nr >= 0 && nr < GRID_ROWS && nc >= 0 && nc < GRID_COLS) {
        const neighbor = G.grid[nr][nc];
        if (neighbor.type === "conveyor" && neighbor.dir === cand.match) {
          return { dx: cand.dx, dy: cand.dy };
        }
      }
    }
    return { dx: 1, dy: 0 };
  }

  function spawnInkBolt() {
    const edge = Math.floor(Math.random() * 4);
    const speed = Math.max(14, G.inkSpeed * 0.14); // ~31 px/s at INK_SPEED = 220
    let x = 0;
    let y = 0;
    let targetX = GRID.x + (0.15 + Math.random() * 0.7) * GRID.w;
    let targetY = GRID.y + (0.15 + Math.random() * 0.7) * GRID.h;

    if (edge === 0) {
      x = GRID.x + Math.random() * GRID.w;
      y = PAGE.y + 18;
    } else if (edge === 1) {
      x = GRID.x + Math.random() * GRID.w;
      y = PAGE.y + PAGE.h - 18;
    } else if (edge === 2) {
      x = PAGE.x + 18;
      y = GRID.y + Math.random() * GRID.h;
    } else {
      x = PAGE.x + PAGE.w - 18;
      y = GRID.y + Math.random() * GRID.h;
    }

    const dx = targetX - x;
    const dy = targetY - y;
    const len = Math.max(1, Math.hypot(dx, dy));

    const bolt = {
      id: G.nextBoltId,
      x,
      y,
      vx: (dx / len) * speed,
      vy: (dy / len) * speed,
      r: 36 + Math.random() * 20,
      age: 0,
      life: INK_LIFE_SECONDS + (Math.random() * 2 - 1),
      alpha: 0,
      beingCleared: false,
      clearProgress: 0,
      seed: G.nextBoltId * 37.3,
    };
    G.nextBoltId += 1;
    G.inkBolts.push(bolt);
  }

  function updateInkBolts(dt) {
    const level = LEVELS[G.mapIndex];
    if (level && level.noInk) return;

    G.inkSpawnTimer -= dt;
    if (G.inkSpawnTimer <= 0 && G.inkBolts.length < INK_MAX_BOLTS) {
      spawnInkBolt();
      G.inkSpawnTimer = INK_SPAWN_INTERVAL;
    }

    const alive = [];
    let activeBolts = 0;
    for (const b of G.inkBolts) {
      b.age += dt;
      if (b.age >= b.life) continue;

      if (b.beingCleared) {
        b.clearProgress += dt * BOLT_CLEAR_RATE;
        if (b.clearProgress >= 1) {
          G.boltsCleared += 1;
          G.corruption = Math.max(0, G.corruption - CORRUPTION_CLEAR_BONUS);
          G.lastAction = `Ink cleared (-${CORRUPTION_CLEAR_BONUS}% corr.)`;
          continue;
        }
      } else {
        b.clearProgress = Math.max(0, b.clearProgress - dt * 0.6);
      }

      b.x += b.vx * dt;
      b.y += b.vy * dt;

      // Smooth fade in (0 -> 1.8s), hold, fade out (last 2.2s)
      const fadeIn = Math.min(1, b.age / 1.8);
      const fadeOut = Math.min(1, (b.life - b.age) / 2.2);
      const clearFade = 1 - b.clearProgress;
      b.alpha = Math.min(fadeIn, fadeOut) * clearFade;

      if (b.alpha >= 0.35 && !b.beingCleared) {
        activeBolts += 1;
      }
      alive.push(b);
    }
    G.inkBolts = alive;

    // Corruption rises while active ink bolts sit on the page
    if (activeBolts > 0) {
      G.corruption = Math.min(
        CORRUPTION_MAX,
        G.corruption + activeBolts * CORRUPTION_PER_BOLT_SEC * dt
      );
    }
  }

  function isCellInked(row, col) {
    const cx = GRID.x + col * TILE + TILE / 2;
    const cy = GRID.y + row * TILE + TILE / 2;
    for (const b of G.inkBolts) {
      if (b.alpha < 0.35) continue;
      if (Math.hypot(cx - b.x, cy - b.y) <= b.r) {
        return true;
      }
    }
    return false;
  }

  function updateBeams() {
    let totalSeals = 0;
    let litSeals = 0;
    const beams = [];

    // Clear previous frame's lit/narrowHit/inked flags
    for (const b of G.inkBolts) {
      b.beingCleared = false;
    }
    for (let r = 0; r < GRID_ROWS; r += 1) {
      for (let c = 0; c < GRID_COLS; c += 1) {
        const cell = G.grid[r][c];
        cell.lit = false;
        cell.narrowHit = false;
        cell.inked = isCellInked(r, c);
        if (cell.type === "seal") {
          totalSeals += 1;
        }
      }
    }

    const apertureRatio = G.aperture / NARROW_MAX;
    const baseSpreadSlope = 0.085 + apertureRatio * 0.1;

    // Emit a wide glowing cone from each emitter; seals squeeze it toward straight parallel rays
    for (let r = 0; r < GRID_ROWS; r += 1) {
      for (let c = 0; c < GRID_COLS; c += 1) {
        const cell = G.grid[r][c];
        if (cell.type !== "emitter") continue;

        const startDir = getEmitterVector(r, c);
        let dx = startDir.dx;
        let dy = startDir.dy;
        const startX = GRID.x + c * TILE + TILE / 2;
        const startY = GRID.y + r * TILE + TILE / 2;

        const segments = [];
        const visited = new Set();
        let impact = null;
        let curCol = c;
        let curRow = r;
        let segStartX = startX;
        let segStartY = startY;
        let curHalf = TILE * 0.22;
        let spreadSlope = baseSpreadSlope;
        let collimated = 0; // 0 = wide cone, 1 = straight parallel rays
        let steps = 0;

        while (steps < GRID_COLS * GRID_ROWS) {
          const nc = curCol + dx;
          const nr = curRow + dy;
          if (nc < 0 || nc >= GRID_COLS || nr < 0 || nr >= GRID_ROWS) break;

          const target = G.grid[nr][nc];
          if (target.type === "blocker") {
            // Stop cleanly at the blocker face and record impact point
            const faceX = GRID.x + curCol * TILE + TILE / 2 + dx * (TILE * 0.48);
            const faceY = GRID.y + curRow * TILE + TILE / 2 + dy * (TILE * 0.48);
            const faceHalf = Math.min(TILE * 1.45, curHalf + TILE * 0.48 * spreadSlope);
            segments.push({
              startX: segStartX,
              startY: segStartY,
              endX: faceX,
              endY: faceY,
              dx,
              dy,
              startHalf: curHalf,
              endHalf: faceHalf,
              collimated,
              bent: false,
            });
            impact = { x: faceX, y: faceY };
            break;
          }

          const visitKey = `${nr},${nc},${dx},${dy}`;
          if (visited.has(visitKey)) break;
          visited.add(visitKey);

          // Inked apertures are blocked and stop the beam; inked seals are disabled
          if (target.type === "aperture" && target.inked) {
            const faceX = GRID.x + curCol * TILE + TILE / 2 + dx * (TILE * 0.45);
            const faceY = GRID.y + curRow * TILE + TILE / 2 + dy * (TILE * 0.45);
            segments.push({
              startX: segStartX,
              startY: segStartY,
              endX: faceX,
              endY: faceY,
              dx,
              dy,
              startHalf: curHalf,
              endHalf: curHalf,
              collimated,
              bent: false,
            });
            impact = { x: faceX, y: faceY };
            break;
          }

          curCol = nc;
          curRow = nr;
          steps += 1;
          if (!(target.type === "seal" && target.inked)) {
            target.lit = true;
          }

          const cellX = GRID.x + curCol * TILE + TILE / 2;
          const cellY = GRID.y + curRow * TILE + TILE / 2;
          const nextHalf = Math.min(TILE * 1.45, curHalf + TILE * spreadSlope);

          const prevDx = dx;
          const prevDy = dy;
          let bent = false;
          if (target.type === "conveyor" && target.dir) {
            const nextVec = dirToVector(target.dir);
            if (nextVec.dx !== dx || nextVec.dy !== dy) {
              bent = true;
            }
            dx = nextVec.dx;
            dy = nextVec.dy;
          }

          segments.push({
            startX: segStartX,
            startY: segStartY,
            endX: cellX,
            endY: cellY,
            dx: prevDx,
            dy: prevDy,
            startHalf: curHalf,
            endHalf: nextHalf,
            collimated,
            bent,
          });

          segStartX = cellX;
          segStartY = cellY;
          curHalf = nextHalf;

          // Seal narrows the beam toward straight, parallel rays (disabled when inked)
          if (target.type === "seal" && !target.inked) {
            const lv = Math.max(1, Math.min(5, target.level || 1));
            const squeeze = lv / 5; // 0.2 .. 1.0
            const targetParallelHalf = TILE * (0.28 - squeeze * 0.14);
            curHalf = curHalf * (1 - squeeze * 0.72) + targetParallelHalf * (squeeze * 0.72);
            spreadSlope *= Math.max(0, 1 - squeeze * 0.96);
            collimated = Math.max(collimated, squeeze);
          } else if (target.type === "aperture") {
            // Check whether the incoming beam is narrow enough to fill this aperture
            const narrowReq = getLevelNarrowThreshold();
            if (collimated >= narrowReq || (narrowReq <= 0.45 && curHalf <= TILE * 0.36)) {
              target.narrowHit = true;
            }
            const apSqueeze = 1 - apertureRatio * 0.65;
            spreadSlope *= Math.max(0.08, 1 - apSqueeze * 0.7);
            curHalf = Math.max(TILE * 0.18, curHalf * (0.65 + apertureRatio * 0.35));
            collimated = Math.max(collimated, apSqueeze * 0.6);
          }
        }

        // Extend final segment slightly if it did not terminate on a blocker
        if (steps > 0 && !impact) {
          const capX = segStartX + dx * (TILE * 0.45);
          const capY = segStartY + dy * (TILE * 0.45);
          const capHalf = Math.min(TILE * 1.45, curHalf + TILE * 0.45 * spreadSlope);
          segments.push({
            startX: segStartX,
            startY: segStartY,
            endX: capX,
            endY: capY,
            dx,
            dy,
            startHalf: curHalf,
            endHalf: capHalf,
            collimated,
            bent: false,
          });
        }

        // Narrow beam segments burn away / clear ink bolts they touch
        const narrowReq = getLevelNarrowThreshold();
        for (const seg of segments) {
          const isNarrow =
            seg.collimated >= narrowReq ||
            (narrowReq <= 0.45 && seg.endHalf <= TILE * 0.36);
          if (!isNarrow) continue;
          const sdx = seg.endX - seg.startX;
          const sdy = seg.endY - seg.startY;
          const segLenSq = Math.max(1, sdx * sdx + sdy * sdy);
          for (const bolt of G.inkBolts) {
            if (bolt.alpha < 0.15) continue;
            const t = Math.max(
              0,
              Math.min(1, ((bolt.x - seg.startX) * sdx + (bolt.y - seg.startY) * sdy) / segLenSq)
            );
            const cx = seg.startX + sdx * t;
            const cy = seg.startY + sdy * t;
            const dist = Math.hypot(bolt.x - cx, bolt.y - cy);
            if (dist <= bolt.r + seg.endHalf * 0.75) {
              bolt.beingCleared = true;
            }
          }
        }

        // Light any seals touched by the wide cone envelope
        for (const seg of segments) {
          const segDist = Math.hypot(seg.endX - seg.startX, seg.endY - seg.startY);
          if (segDist < 1) continue;
          for (let sr = 0; sr < GRID_ROWS; sr += 1) {
            for (let sc = 0; sc < GRID_COLS; sc += 1) {
              const scell = G.grid[sr][sc];
              if (scell.type !== "seal" || scell.lit || scell.inked) continue;
              const sx = GRID.x + sc * TILE + TILE / 2;
              const sy = GRID.y + sr * TILE + TILE / 2;
              const vx = sx - seg.startX;
              const vy = sy - seg.startY;
              const proj = vx * seg.dx + vy * seg.dy;
              if (proj >= 0 && proj <= segDist) {
                const perp = Math.abs(vx * -seg.dy + vy * seg.dx);
                const t = proj / segDist;
                const halfAtT = seg.startHalf + (seg.endHalf - seg.startHalf) * t;
                if (perp <= halfAtT + TILE * 0.22) {
                  scell.lit = true;
                }
              }
            }
          }
        }

        beams.push({ startX, startY, dx, dy, segments, impact });
      }
    }

    for (let r = 0; r < GRID_ROWS; r += 1) {
      for (let c = 0; c < GRID_COLS; c += 1) {
        if (G.grid[r][c].type === "seal" && G.grid[r][c].lit) {
          litSeals += 1;
        }
      }
    }

    G.beams = beams;
    G.litSeals = litSeals;
    G.totalSeals = totalSeals;
  }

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
    energyWarn: 0,
    activations: 0,
    mapIndex: 0,
    grid: parseTextMap(LEVELS[0].rows),
    beams: [],
    litSeals: 0,
    totalSeals: 0,
    filledApertures: 0,
    totalApertures: 0,
    inkBolts: [],
    inkSpawnTimer: 1.5,
    nextBoltId: 1,
    corruption: 0,
    boltsCleared: 0,
    shakeTime: 0,
    shakeDuration: 0.32,
    shakeIntensity: 0,
    splashes: [],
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
    muted: false,
    audioCtx: null,
    bestTimes: loadBestTimes(),
    isNewBest: false,
  };

  // --- Simple Web Audio synthesizer ---
  function getAudioCtx() {
    if (G.muted) return null;
    if (!G.audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      G.audioCtx = new AC();
    }
    if (G.audioCtx.state === "suspended") {
      G.audioCtx.resume().catch(() => {});
    }
    return G.audioCtx;
  }

  function playStampThud() {
    const ac = getAudioCtx();
    if (!ac) return;
    const now = ac.currentTime;

    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(145, now);
    osc.frequency.exponentialRampToValueAtTime(46, now + 0.12);
    gain.gain.setValueAtTime(0.28, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    osc.connect(gain);
    gain.connect(ac.destination);
    osc.start(now);
    osc.stop(now + 0.15);
  }

  function playChime() {
    const ac = getAudioCtx();
    if (!ac) return;
    const now = ac.currentTime;
    const freqs = [660, 990, 1320];
    freqs.forEach((f, idx) => {
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = "sine";
      const t = now + idx * 0.045;
      osc.frequency.setValueAtTime(f, t);
      gain.gain.setValueAtTime(0.14, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.42);
      osc.connect(gain);
      gain.connect(ac.destination);
      osc.start(t);
      osc.stop(t + 0.44);
    });
  }

  function playTune(notes, step, dur, type) {
    const ac = getAudioCtx();
    if (!ac) return;
    const now = ac.currentTime;
    notes.forEach((freq, i) => {
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = type;
      const t = now + i * step;
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.14, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
      osc.connect(gain);
      gain.connect(ac.destination);
      osc.start(t);
      osc.stop(t + dur + 0.02);
    });
  }

  function playWinTune() {
    playTune([523.25, 659.25, 783.99, 1046.5], 0.095, 0.36, "triangle");
  }

  function playLoseTune() {
    playTune([329.63, 293.66, 261.63, 220.0], 0.12, 0.38, "sawtooth");
  }

  function updateMuteButton() {
    if (!muteBtn) return;
    muteBtn.setAttribute("aria-pressed", String(G.muted));
    muteBtn.textContent = G.muted ? "Muted" : "Sound: On";
  }

  function toggleMute() {
    G.muted = !G.muted;
    updateMuteButton();
  }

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

  function updateUndoButton() {
    if (!undoBtn) return;
    const count = G.history.length;
    undoBtn.disabled = count === 0 || G.state !== STATES.PLAYING;
    undoBtn.textContent = count > 0 ? `Undo (${count})` : "Undo";
  }

  function pushUndo() {
    const sealLevels = [];
    const conveyors = [];
    for (let r = 0; r < GRID_ROWS; r += 1) {
      for (let c = 0; c < GRID_COLS; c += 1) {
        const cell = G.grid[r][c];
        if (cell.type === "seal") {
          sealLevels.push({ r, c, level: cell.level });
        } else if (cell.type === "conveyor") {
          conveyors.push({ r, c, dir: cell.dir });
        }
      }
    }
    G.history.push({
      selectedSeal: G.selectedSeal,
      aperture: G.aperture,
      energy: G.energy,
      reversals: G.reversals,
      activations: G.activations,
      sealLevels,
      conveyors,
    });
    if (G.history.length > MAX_UNDO) {
      G.history.shift();
    }
    updateUndoButton();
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

  function spendEnergy(cost) {
    if (G.energy < cost) {
      G.energyWarn = 1;
      G.lastAction = "Low energy";
      return false;
    }
    G.energy = Math.max(0, G.energy - cost);
    return true;
  }

  function flipConveyorDir(dir) {
    if (dir === ">") return "<";
    if (dir === "<") return ">";
    if (dir === "^") return "v";
    if (dir === "v") return "^";
    return dir;
  }

  function flipAdjacentConveyors(row, col) {
    let flipped = 0;
    const dirs = [
      [0, -1],
      [0, 1],
      [-1, 0],
      [1, 0],
    ];
    const targetRows = [row];
    if (getCurrentLevel().crossLaneFlip) {
      // Mirror lane flip between upper lane (row 3) and lower lane (row 9)
      if (row === 3) targetRows.push(9);
      else if (row === 9) targetRows.push(3);
    }

    const seen = new Set();
    for (const tr of targetRows) {
      for (const [dr, dc] of dirs) {
        const nr = tr + dr;
        const nc = col + dc;
        if (nr < 0 || nr >= GRID_ROWS || nc < 0 || nc >= GRID_COLS) continue;
        const key = `${nr},${nc}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const neighbor = G.grid[nr][nc];
        if (neighbor.type === "conveyor" && neighbor.dir) {
          neighbor.dir = flipConveyorDir(neighbor.dir);
          flipped += 1;
        }
      }
    }
    return flipped;
  }

  function findSealCellByIndex(sealNumber) {
    let count = 0;
    let firstSeal = null;
    for (let r = 0; r < GRID_ROWS; r += 1) {
      for (let c = 0; c < GRID_COLS; c += 1) {
        const cell = G.grid[r][c];
        if (cell.type !== "seal") continue;
        count += 1;
        if (!firstSeal) firstSeal = cell;
        if (count === sealNumber) return cell;
      }
    }
    return firstSeal;
  }

  function triggerShake(duration, intensity) {
    G.shakeDuration = Math.max(0.05, duration);
    G.shakeTime = G.shakeDuration;
    G.shakeIntensity = intensity;
  }

  function spawnInkSplash(row, col) {
    const cx = GRID.x + col * TILE + TILE / 2;
    const cy = GRID.y + row * TILE + TILE / 2;
    const count = 18;
    for (let i = 0; i < count; i += 1) {
      const angle = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.35;
      const speed = 55 + Math.random() * 115;
      G.splashes.push({
        x: cx,
        y: cy,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        r: 2.5 + Math.random() * 4.5,
        age: 0,
        life: 0.55 + Math.random() * 0.4,
        gold: i % 3 === 0,
      });
    }
  }

  function updateSplashes(dt) {
    if (!G.splashes.length) return;
    const alive = [];
    for (const p of G.splashes) {
      p.age += dt;
      if (p.age >= p.life) continue;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      // Light drag so ink splatters quickly and settles
      const drag = Math.pow(0.18, dt);
      p.vx *= drag;
      p.vy *= drag;
      alive.push(p);
    }
    G.splashes = alive;
  }

  function recordSealActivation(sealCell, label) {
    G.activePulse = 1;
    G.activations += 1;
    playStampThud();
    if (G.activations % REVERSALS === 0 && sealCell) {
      const flipped = flipAdjacentConveyors(sealCell.row, sealCell.col);
      G.reversals = REVERSALS;
      playChime();
      if (flipped > 0) {
        triggerShake(0.32, 8);
      }
      G.lastAction =
        flipped > 0
          ? `${label} · #${G.activations} flipped ${flipped} conveyor${flipped > 1 ? "s" : ""}`
          : `${label} · #${G.activations} (no adjacent conveyor)`;
    } else {
      G.reversals = REVERSALS - (G.activations % REVERSALS);
      G.lastAction = `${label} · #${G.activations}`;
    }
  }

  function activate() {
    if (!spendEnergy(SEAL_ENERGY_COST)) return;
    pushUndo();
    const sealCell = findSealCellByIndex(G.selectedSeal);
    recordSealActivation(sealCell, `Activated Seal ${G.selectedSeal}`);
    updateBeams();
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
    if (prev.sealLevels) {
      for (const s of prev.sealLevels) {
        if (G.grid[s.r] && G.grid[s.r][s.c] && G.grid[s.r][s.c].type === "seal") {
          G.grid[s.r][s.c].level = s.level;
        }
      }
    }
    if (prev.conveyors) {
      for (const cv of prev.conveyors) {
        if (G.grid[cv.r] && G.grid[cv.r][cv.c] && G.grid[cv.r][cv.c].type === "conveyor") {
          G.grid[cv.r][cv.c].dir = cv.dir;
        }
      }
    }
    updateBeams();
    updateUndoButton();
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
    if (undoBtn) {
    undoBtn.addEventListener("click", () => {
      if (G.state === STATES.PLAYING) {
        undo();
      }
    });
  }

  if (muteBtn) {
    muteBtn.addEventListener("click", () => {
      toggleMute();
    });
  }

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
      overlayTitle.textContent = "Choose a Folio";
      overlayDesc.textContent =
        "Narrow the glowing beam with wax seals, bend it along conveyors, and fill every aperture.";
      overlayTime.textContent = `L1 ${getBestTimeLabel(0)}  ·  L2 ${getBestTimeLabel(1)}`;
      overlayStats.hidden = false;
      overlayActions.append(
        makeButton("Level 1: Tutorial", "btn-primary", () => {
          G.mapIndex = 0;
          startGame();
        }),
        makeButton("Level 2: Twin Lanes", "btn-secondary", () => {
          G.mapIndex = 1;
          startGame();
        })
      );
      return;
    }

    if (G.state === STATES.PAUSED) {
      const level = getCurrentLevel();
      overlayEyebrow.textContent = `PAUSED · LEVEL ${G.mapIndex + 1}`;
      overlayTitle.textContent = level.name;
      overlayDesc.textContent = "Game paused. Timer, ink, and beam charging are frozen.";
      overlayTime.textContent = `${formatTime(G.elapsed)}  ·  Best ${getBestTimeLabel(G.mapIndex)}`;
      overlayStats.hidden = false;
      overlayActions.append(
        makeButton("Resume", "btn-primary", () => setState(STATES.PLAYING)),
        makeButton("Restart", "btn-secondary", startGame),
        makeButton(G.muted ? "Unmute" : "Mute", "btn-secondary", () => {
          toggleMute();
          renderOverlay();
        }),
        makeButton("Menu", "btn-secondary", () => setState(STATES.MENU))
      );
      return;
    }

    if (G.state === STATES.WIN) {
      const hasNext = G.mapIndex < LEVELS.length - 1;
      overlayEyebrow.textContent = G.isNewBest
        ? `NEW BEST · LEVEL ${G.mapIndex + 1}`
        : `WIN · LEVEL ${G.mapIndex + 1}`;
      overlayTitle.textContent = hasNext ? "Tutorial Clear!" : "You Win!";
      overlayDesc.textContent = hasNext
        ? "You narrowed the beam and filled the aperture. Ready for Twin Lanes?"
        : "Both apertures filled simultaneously. Nicely done!";
      overlayTime.textContent = `${formatTime(G.elapsed)}  ·  Best ${getBestTimeLabel(G.mapIndex)}`;
      overlayStats.hidden = false;
      overlayActions.append(
        makeButton("Restart", "btn-secondary", startGame),
        makeButton(
          hasNext ? "Next Level" : "Level 1",
          "btn-primary",
          () => {
            G.mapIndex = hasNext ? G.mapIndex + 1 : 0;
            startGame();
          }
        ),
        makeButton("Menu", "btn-secondary", () => setState(STATES.MENU))
      );
      return;
    }

    if (G.state === STATES.LOST) {
      const hasNext = G.mapIndex < LEVELS.length - 1;
      overlayEyebrow.textContent = `LOST · LEVEL ${G.mapIndex + 1}`;
      overlayTitle.textContent = "Game Over";
      overlayDesc.textContent = "Corruption reached 100%. Restart or try the next level.";
      overlayTime.textContent = `${formatTime(G.elapsed)}  ·  Best ${getBestTimeLabel(G.mapIndex)}`;
      overlayStats.hidden = false;
      overlayActions.append(
        makeButton("Restart", "btn-primary", startGame),
        makeButton(
          hasNext ? "Next Level" : "Level 1",
          "btn-secondary",
          () => {
            G.mapIndex = hasNext ? G.mapIndex + 1 : 0;
            startGame();
          }
        ),
        makeButton("Menu", "btn-secondary", () => setState(STATES.MENU))
      );
    }
  }

  function setState(nextState) {
    if (!Object.values(STATES).includes(nextState)) return;
    const prevState = G.state;
    G.state = nextState;
    if (nextState === STATES.WIN && prevState !== STATES.WIN) {
      G.isNewBest = saveBestTime(G.mapIndex, G.elapsed);
      playWinTune();
    } else if (nextState === STATES.LOST && prevState !== STATES.LOST) {
      playLoseTune();
    }
    updateStatusPills();
    updateUndoButton();
    renderOverlay();
  }

  function resetRun() {
    const level = getCurrentLevel();
    G.elapsed = 0;
    G.ambientTime = 0;
    G.energy = level.maxEnergy || ENERGY;
    G.inkSpeed = level.inkSpeed || INK_SPEED;
    G.reversals = REVERSALS;
    G.selectedSeal = 1;
    G.aperture = NARROW_MAX;
    G.activePulse = 0;
    G.energyWarn = 0;
    G.activations = 0;
    G.grid = parseTextMap(level.rows);
    G.beams = [];
    G.litSeals = 0;
    G.totalSeals = 0;
    G.inkBolts = [];
    G.inkSpawnTimer = 1.0;
    G.nextBoltId = 1;
    G.corruption = 0;
    G.boltsCleared = 0;
    G.shakeTime = 0;
    G.shakeDuration = 0.32;
    G.shakeIntensity = 0;
    G.splashes = [];
    G.filledApertures = 0;
    G.totalApertures = 0;
    G.isNewBest = false;
    G.lastAction = "Ready";
    G.history = [];
    G.keys = {};
    G.mouse.down = false;
    G.lastTimestamp = 0;
    updateBeams();
    updateUndoButton();
  }

  function startGame() {
    resetRun();
    setState(STATES.PLAYING);
  }

  function update(dt) {
    // Subtle background motion on menu; active gameplay timer only in PLAYING.
    if (G.shakeTime > 0) {
      G.shakeTime = Math.max(0, G.shakeTime - dt);
    }
    updateSplashes(dt);

    if (G.state === STATES.MENU) {
      G.ambientTime += dt;
      updateBeams();
    } else if (G.state === STATES.PLAYING) {
      G.ambientTime += dt;
      G.elapsed += dt;
      if (G.activePulse > 0) {
        G.activePulse = Math.max(0, G.activePulse - dt * 3.2);
      }
      if (G.energyWarn > 0) {
        G.energyWarn = Math.max(0, G.energyWarn - dt * 2.5);
      }
      const maxEnergy = getLevelMaxEnergy();
      if (G.energy < maxEnergy) {
        G.energy = Math.min(maxEnergy, G.energy + ENERGY_REFILL_PER_SEC * dt);
      }
      updateInkBolts(dt);
      updateBeams();
      if (G.corruption >= CORRUPTION_MAX) {
        G.lastAction = "Corrupted!";
        setState(STATES.LOST);
        return;
      }
      const simultaneous = Boolean(getCurrentLevel().simultaneousWin);
      let filledCount = 0;
      let totalAp = 0;
      for (let r = 0; r < GRID_ROWS; r += 1) {
        for (let c = 0; c < GRID_COLS; c += 1) {
          const cell = G.grid[r][c];
          if (cell.type !== "aperture") continue;
          totalAp += 1;
          if (!simultaneous && cell.filled) {
            filledCount += 1;
            continue;
          }
          if (cell.narrowHit) {
            const wasFilled = cell.filled;
            cell.fill = Math.min(1, (cell.fill || 0) + dt / APERTURE_FILL_SECONDS);
            if (cell.fill >= 1) {
              cell.filled = true;
              if (!wasFilled) {
                spawnInkSplash(cell.row, cell.col);
              }
              filledCount += 1;
              if (!simultaneous) {
                G.lastAction = `Aperture filled (${filledCount}/${totalAp})`;
              }
            }
          } else if (cell.fill > 0) {
            cell.fill = Math.max(0, cell.fill - dt * 0.35);
            if (simultaneous && cell.fill < 1) {
              cell.filled = false;
            }
          }
        }
      }
      G.filledApertures = filledCount;
      G.totalApertures = totalAp;
      if (totalAp > 0 && filledCount === totalAp) {
        G.lastAction = simultaneous
          ? "Both apertures filled — Victory!"
          : "Aperture filled — Victory!";
        setState(STATES.WIN);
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
    const bx = PAGE.x + 28;
    const by = GRID.y + 4;
    const size = 64;

    ctx.save();

    // Illuminated box backing
    const boxGrad = ctx.createLinearGradient(bx, by, bx + size, by + size);
    boxGrad.addColorStop(0, "rgba(196, 148, 52, 0.24)");
    boxGrad.addColorStop(1, "rgba(130, 88, 32, 0.14)");
    ctx.fillStyle = boxGrad;
    ctx.beginPath();
    ctx.roundRect(bx, by, size, size, 6);
    ctx.fill();

    // Box gold double border
    ctx.strokeStyle = makeGoldGradient(bx, by, bx + size, by + size);
    ctx.lineWidth = 2.2;
    ctx.stroke();

    ctx.strokeStyle = "rgba(122, 82, 24, 0.45)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(bx + 5, by + 5, size - 10, size - 10, 3);
    ctx.stroke();

    // Subtle filigree ring inside the box
    ctx.strokeStyle = "rgba(148, 106, 40, 0.22)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(bx + size / 2, by + size / 2, 21, 0, Math.PI * 2);
    ctx.stroke();

    // Big fancy illuminated serif "L"
    ctx.font = '700 48px Georgia, "Times New Roman", serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    // Drop shadow
    ctx.fillStyle = "rgba(74, 48, 18, 0.28)";
    ctx.fillText("L", bx + size / 2 + 2, by + size / 2 + 4);

    // Rich gold-leaf fill with dark sepia outline
    ctx.fillStyle = makeGoldGradient(bx + 12, by + 8, bx + size - 12, by + size - 8);
    ctx.fillText("L", bx + size / 2, by + size / 2 + 2);
    ctx.strokeStyle = "#6e4b16";
    ctx.lineWidth = 1.4;
    ctx.strokeText("L", bx + size / 2, by + size / 2 + 2);

    ctx.restore();
  }

  function drawBlocker(x, y, s) {
    ctx.fillStyle = "#56432e";
    ctx.fillRect(x + 1, y + 1, s - 2, s - 2);
    ctx.strokeStyle = "#362719";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x + 1.5, y + 1.5, s - 3, s - 3);
    // Subtle top bevel highlight
    ctx.fillStyle = "rgba(246, 224, 178, 0.14)";
    ctx.fillRect(x + 3, y + 3, s - 6, 4);
  }

  function drawConveyor(x, y, s, dir, slowed) {
    const cx = x + s / 2;
    const cy = y + s / 2;
    const speedMult = slowed ? 0.28 : 1;
    const shift = ((G.ambientTime * 22 * speedMult) % 10) - 5;

    ctx.save();
    ctx.fillStyle = slowed ? "rgba(28, 22, 18, 0.32)" : "rgba(92, 68, 42, 0.16)";
    ctx.fillRect(x + 1, y + 1, s - 2, s - 2);

    ctx.translate(cx, cy);
    if (dir === "<") ctx.rotate(Math.PI);
    else if (dir === "v") ctx.rotate(Math.PI / 2);
    else if (dir === "^") ctx.rotate(-Math.PI / 2);

    ctx.strokeStyle = slowed ? "rgba(42, 34, 28, 0.52)" : "rgba(84, 58, 28, 0.65)";
    ctx.lineWidth = 2;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    // Two scrolling chevron arrows
    for (const offset of [-6, 4]) {
      const ax = offset + shift * 0.45;
      ctx.beginPath();
      ctx.moveTo(ax - 3.5, -5);
      ctx.lineTo(ax + 2.5, 0);
      ctx.lineTo(ax - 3.5, 5);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawEmitter(x, y, s) {
    const cx = x + s / 2;
    const cy = y + s / 2;
    const pulse = 1 + Math.sin(G.ambientTime * 4) * 0.08;

    ctx.save();
    ctx.translate(cx, cy);

    // Outer brass diamond
    ctx.rotate(Math.PI / 4);
    ctx.fillStyle = "#b98524";
    ctx.strokeStyle = "#5c3d0e";
    ctx.lineWidth = 1.6;
    ctx.fillRect(-9, -9, 18, 18);
    ctx.strokeRect(-9, -9, 18, 18);

    // Glowing amber core
    ctx.rotate(-Math.PI / 4);
    ctx.fillStyle = "#fde49b";
    ctx.beginPath();
    ctx.arc(0, 0, 4.5 * pulse, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawSeal(x, y, s, lit, level, row, col) {
    const cx = x + s / 2;
    const cy = y + s / 2;
    const baseR = s * 0.42;
    const lv = Math.max(1, Math.min(5, level || 1));

    ctx.save();
    ctx.translate(cx, cy);

    // Warm halo when struck by a glowing emitter cone
    if (lit) {
      const halo = ctx.createRadialGradient(0, 0, baseR * 0.4, 0, 0, baseR * 1.9);
      halo.addColorStop(0, "rgba(255, 224, 128, 0.72)");
      halo.addColorStop(1, "rgba(255, 196, 72, 0)");
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(0, 0, baseR * 1.9, 0, Math.PI * 2);
      ctx.fill();
    }

    // Subtle poured-wax drop shadow
    ctx.save();
    ctx.translate(1, 1.5);
    ctx.fillStyle = "rgba(42, 16, 10, 0.34)";
    ctx.beginPath();
    ctx.arc(0, 0, baseR, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Slightly organic scalloped round wax rim (deterministic per cell)
    const phase = (row * 7 + col * 13) * 0.37;
    const waxGrad = ctx.createRadialGradient(-2, -3, 1.5, 0, 0, baseR * 1.1);
    if (lit) {
      waxGrad.addColorStop(0, "#e3604e");
      waxGrad.addColorStop(0.65, "#b7382c");
      waxGrad.addColorStop(1, "#6f1d16");
    } else {
      waxGrad.addColorStop(0, "#be4336");
      waxGrad.addColorStop(0.65, "#922b23");
      waxGrad.addColorStop(1, "#591812");
    }

    ctx.fillStyle = waxGrad;
    ctx.strokeStyle = lit ? "#f7dc84" : "#4a1410";
    ctx.lineWidth = lit ? 1.6 : 1.2;
    ctx.beginPath();
    const lobes = 18;
    for (let i = 0; i <= lobes; i += 1) {
      const a = (i / lobes) * Math.PI * 2;
      const wobble = 1 + Math.sin(a * 7 + phase) * 0.055 + Math.cos(a * 5 - phase) * 0.035;
      const rx = Math.cos(a) * baseR * wobble;
      const ry = Math.sin(a) * baseR * wobble;
      if (i === 0) ctx.moveTo(rx, ry);
      else ctx.lineTo(rx, ry);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Recessed inner wax impression ring
    ctx.fillStyle = lit ? "rgba(92, 24, 18, 0.35)" : "rgba(56, 14, 10, 0.38)";
    ctx.strokeStyle = lit ? "#fff0b8" : "#e8c474";
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.arc(0, 0, baseR * 0.72, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Subtle narrowing ring visualizing level 1 (wide) -> 5 (tight)
    const innerRingR = baseR * (0.64 - (lv - 1) * 0.06);
    ctx.strokeStyle = lit
      ? "rgba(255, 240, 184, 0.52)"
      : "rgba(240, 207, 123, 0.32)";
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.arc(0, 0, innerRingR, 0, Math.PI * 2);
    ctx.stroke();

    // Embossed narrowing level numeral (1-5)
    ctx.font = '700 11px Georgia, "Times New Roman", serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "rgba(48, 12, 8, 0.55)";
    ctx.fillText(String(lv), 0.6, 1.3);
    ctx.fillStyle = lit ? "#fff7d6" : "#f5dca0";
    ctx.fillText(String(lv), 0, 0.5);

    ctx.restore();
  }

  function drawBeams() {
    if (!G.beams || G.beams.length === 0) return;
    const shimmer = 0.92 + Math.sin(G.ambientTime * 6.5) * 0.08 + G.activePulse * 0.28;

    ctx.save();
    // Clip glowing cones cleanly inside the 24x13 grid
    ctx.beginPath();
    ctx.rect(GRID.x, GRID.y, GRID.w, GRID.h);
    ctx.clip();

    for (const b of G.beams) {
      if (!b.segments || b.segments.length === 0) continue;

      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.shadowColor = "rgba(255, 200, 74, 0.7)";
      ctx.shadowBlur = 16;

      for (const seg of b.segments) {
        const px = -seg.dy;
        const py = seg.dx;

        const s1x = seg.startX + px * seg.startHalf;
        const s1y = seg.startY + py * seg.startHalf;
        const s2x = seg.startX - px * seg.startHalf;
        const s2y = seg.startY - py * seg.startHalf;

        const e1x = seg.endX + px * seg.endHalf;
        const e1y = seg.endY + py * seg.endHalf;
        const e2x = seg.endX - px * seg.endHalf;
        const e2y = seg.endY - py * seg.endHalf;

        // Outer glowing cone/ribbon segment
        const alphaBoost = seg.collimated * 0.14;
        const coneGrad = ctx.createLinearGradient(seg.startX, seg.startY, seg.endX, seg.endY);
        coneGrad.addColorStop(
          0,
          `rgba(255, 218, 108, ${Math.min(0.75, (0.42 + alphaBoost) * shimmer)})`
        );
        coneGrad.addColorStop(
          1,
          `rgba(245, 192, 74, ${Math.min(0.65, (0.32 + alphaBoost) * shimmer)})`
        );

        ctx.fillStyle = coneGrad;
        ctx.beginPath();
        ctx.moveTo(s1x, s1y);
        ctx.lineTo(e1x, e1y);
        ctx.lineTo(e2x, e2y);
        ctx.lineTo(s2x, s2y);
        ctx.closePath();
        ctx.fill();

        // Bright inner core
        const cStart = seg.startHalf * 0.42;
        const cEnd = seg.endHalf * 0.42;
        ctx.fillStyle = `rgba(255, 248, 210, ${Math.min(0.85, (0.42 + seg.collimated * 0.25) * shimmer)})`;
        ctx.beginPath();
        ctx.moveTo(seg.startX + px * cStart, seg.startY + py * cStart);
        ctx.lineTo(seg.endX + px * cEnd, seg.endY + py * cEnd);
        ctx.lineTo(seg.endX - px * cEnd, seg.endY - py * cEnd);
        ctx.lineTo(seg.startX - px * cStart, seg.startY - py * cStart);
        ctx.closePath();
        ctx.fill();

        // Straight, parallel ray lines become clearer as a seal narrows the beam (level 1 -> 5)
        if (seg.collimated > 0.15) {
          ctx.strokeStyle = `rgba(255, 250, 224, ${Math.min(0.85, seg.collimated * 0.65 * shimmer)})`;
          ctx.lineWidth = 1;
          for (const frac of [-0.65, 0, 0.65]) {
            ctx.beginPath();
            ctx.moveTo(seg.startX + px * seg.startHalf * frac, seg.startY + py * seg.startHalf * frac);
            ctx.lineTo(seg.endX + px * seg.endHalf * frac, seg.endY + py * seg.endHalf * frac);
            ctx.stroke();
          }
        }

        // Soft corner glow where a conveyor bends the beam
        if (seg.bent) {
          const bendGlow = ctx.createRadialGradient(
            seg.endX,
            seg.endY,
            1,
            seg.endX,
            seg.endY,
            TILE * 0.55
          );
          bendGlow.addColorStop(0, "rgba(255, 240, 180, 0.5)");
          bendGlow.addColorStop(1, "rgba(255, 198, 70, 0)");
          ctx.fillStyle = bendGlow;
          ctx.beginPath();
          ctx.arc(seg.endX, seg.endY, TILE * 0.55, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Soft impact glow where the beam stops against a blocker wall
      if (b.impact) {
        const imp = ctx.createRadialGradient(
          b.impact.x,
          b.impact.y,
          1,
          b.impact.x,
          b.impact.y,
          TILE * 0.65
        );
        imp.addColorStop(0, "rgba(255, 232, 148, 0.68)");
        imp.addColorStop(1, "rgba(255, 186, 52, 0)");
        ctx.fillStyle = imp;
        ctx.beginPath();
        ctx.arc(b.impact.x, b.impact.y, TILE * 0.65, 0, Math.PI * 2);
        ctx.fill();
      }

      // Soft glow flare at the emitter origin
      const flare = ctx.createRadialGradient(
        b.startX,
        b.startY,
        2,
        b.startX,
        b.startY,
        TILE * 0.9
      );
      flare.addColorStop(0, "rgba(255, 244, 194, 0.65)");
      flare.addColorStop(1, "rgba(255, 194, 62, 0)");
      ctx.fillStyle = flare;
      ctx.beginPath();
      ctx.arc(b.startX, b.startY, TILE * 0.9, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    }

    ctx.restore();
  }

  function drawAperture(x, y, s, cell) {
    const ratio = G.aperture / NARROW_MAX;
    const gap = 3 + ratio * (s * 0.42);
    const gateThickness = (s - gap) / 2;
    const fill = cell ? (cell.filled ? 1 : cell.fill || 0) : 0;
    const filled = Boolean(cell && cell.filled);
    const cx = x + s / 2;
    const cy = y + s / 2;

    ctx.save();
    // Soft frame backdrop
    ctx.fillStyle = filled ? "rgba(229, 184, 105, 0.3)" : "rgba(44, 114, 74, 0.14)";
    ctx.fillRect(x + 1, y + 1, s - 2, s - 2);

    // Two opposing brass/jade shutters that narrow with Q/E
    ctx.fillStyle = filled ? "#b68829" : "#2f6b4b";
    ctx.strokeStyle = filled ? "#6e4f12" : "#1c432e";
    ctx.lineWidth = 1.2;

    ctx.fillRect(x + 2, y + 2, s - 4, Math.max(2, gateThickness - 2));
    ctx.strokeRect(x + 2, y + 2, s - 4, Math.max(2, gateThickness - 2));

    const bottomY = y + s - Math.max(2, gateThickness - 2) - 2;
    ctx.fillRect(x + 2, bottomY, s - 4, Math.max(2, gateThickness - 2));
    ctx.strokeRect(x + 2, bottomY, s - 4, Math.max(2, gateThickness - 2));

    // Growing fill ring as a narrow beam charges the aperture (0 -> 1 over 2 seconds)
    if (fill > 0) {
      const ringR = s * (0.16 + fill * 0.3);
      ctx.save();
      if (filled) {
        const glow = ctx.createRadialGradient(cx, cy, ringR * 0.2, cx, cy, ringR * 1.45);
        glow.addColorStop(0, "rgba(255, 232, 148, 0.72)");
        glow.addColorStop(1, "rgba(229, 184, 105, 0)");
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(cx, cy, ringR * 1.45, 0, Math.PI * 2);
        ctx.fill();
      }

      // Faint ring track
      ctx.strokeStyle = "rgba(255, 240, 190, 0.35)";
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
      ctx.stroke();

      // Active growing progress arc
      ctx.strokeStyle = filled ? "#fff2bf" : "#f6d475";
      ctx.lineWidth = filled ? 3 : 2.6;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.arc(cx, cy, ringR, -Math.PI / 2, -Math.PI / 2 + fill * Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Gold inner slot highlight
    ctx.strokeStyle = filled ? "#fff0b3" : "rgba(229, 184, 105, 0.85)";
    ctx.lineWidth = filled ? 1.6 : 1;
    ctx.strokeRect(x + 1.5, y + 1.5, s - 3, s - 3);
    ctx.restore();
  }

  function drawGridMap() {
    const { x, y, w, h, tile, rows, cols } = GRID;

    ctx.save();
    // Subtle parchment inset backing
    ctx.fillStyle = "rgba(116, 82, 38, 0.08)";
    ctx.fillRect(x, y, w, h);

    // Grid cells
    ctx.strokeStyle = "rgba(116, 82, 38, 0.16)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let c = 0; c <= cols; c += 1) {
      const gx = x + c * tile + 0.5;
      ctx.moveTo(gx, y);
      ctx.lineTo(gx, y + h);
    }
    for (let r = 0; r <= rows; r += 1) {
      const gy = y + r * tile + 0.5;
      ctx.moveTo(x, gy);
      ctx.lineTo(x + w, gy);
    }
    ctx.stroke();

    // Draw glowing wide beam cones under emitters/seals so shapes stay crisp
    drawBeams();

    // Draw each cell's shape from G.grid
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        const cell = G.grid[r][c];
        const cx = x + c * tile;
        const cy = y + r * tile;
        if (cell.type === "blocker") drawBlocker(cx, cy, tile);
        else if (cell.type === "conveyor") drawConveyor(cx, cy, tile, cell.dir, cell.inked);
        else if (cell.type === "emitter") drawEmitter(cx, cy, tile);
        else if (cell.type === "seal") drawSeal(cx, cy, tile, cell.lit, cell.level, r, c);
        else if (cell.type === "aperture") drawAperture(cx, cy, tile, cell);
        if (cell.inked && (cell.type === "seal" || cell.type === "aperture")) {
          ctx.save();
          ctx.fillStyle = "rgba(22, 16, 12, 0.42)";
          ctx.fillRect(cx + 2, cy + 2, tile - 4, tile - 4);
          ctx.strokeStyle = "rgba(18, 12, 8, 0.65)";
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(cx + 6, cy + 6);
          ctx.lineTo(cx + tile - 6, cy + tile - 6);
          ctx.moveTo(cx + tile - 6, cy + 6);
          ctx.lineTo(cx + 6, cy + tile - 6);
          ctx.stroke();
          ctx.restore();
        }
      }
    }

    // Highlight hovered tile
    if (
      G.mouse.inside &&
      G.mouse.x >= x &&
      G.mouse.x < x + w &&
      G.mouse.y >= y &&
      G.mouse.y < y + h
    ) {
      const hc = Math.floor((G.mouse.x - x) / tile);
      const hr = Math.floor((G.mouse.y - y) / tile);
      ctx.strokeStyle = "rgba(184, 132, 36, 0.85)";
      ctx.lineWidth = 2;
      ctx.strokeRect(x + hc * tile + 1, y + hr * tile + 1, tile - 2, tile - 2);
    }

    // Activation pulse around the grid border
    if (G.activePulse > 0) {
      ctx.strokeStyle = `rgba(182, 128, 30, ${G.activePulse * 0.75})`;
      ctx.lineWidth = 4 * G.activePulse;
      ctx.strokeRect(x - 2, y - 2, w + 4, h + 4);
    }

    // Crisp outer frame
    ctx.strokeStyle = "rgba(122, 82, 24, 0.55)";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x, y, w, h);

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
      ctx.font = '700 12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(`[${sealNumber}]`, r.x + r.w / 2, r.y + 13);

      ctx.fillStyle = selected ? "#5b3b0f" : "#7c5a2c";
      ctx.font = '600 9.5px system-ui, -apple-system, "Segoe UI", sans-serif';
      ctx.fillText(`SEAL ${sealNumber}`, r.x + r.w / 2, r.y + 28);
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
    ctx.arc(0, 0, G.mouse.down ? 7 : 10, 0, Math.PI * 2);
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
    const level = getCurrentLevel();
    const maxEnergy = getLevelMaxEnergy();
    const energyRatio = Math.max(0, Math.min(1, G.energy / maxEnergy));
    const corrRatio = Math.max(0, Math.min(1, G.corruption / CORRUPTION_MAX));
    const cycleCount = G.activations % REVERSALS; // 0, 1, 2 (next = 3rd flip)

    const barX = PAGE.x + 28;
    const barY = 50;
    const barW = PAGE.w - 56;
    const barH = 36;
    const cy = barY + barH / 2;

    ctx.save();

    // Unified dark espresso & gold top bar
    ctx.fillStyle = "rgba(34, 24, 14, 0.9)";
    ctx.strokeStyle =
      G.energyWarn > 0
        ? `rgba(242, 109, 109, ${0.55 + G.energyWarn * 0.45})`
        : corrRatio >= 0.75
          ? "rgba(242, 109, 109, 0.85)"
          : "rgba(218, 174, 78, 0.58)";
    ctx.lineWidth = G.energyWarn > 0 || corrRatio >= 0.75 ? 1.8 : 1.2;
    ctx.beginPath();
    ctx.roundRect(barX, barY, barW, barH, 8);
    ctx.fill();
    ctx.stroke();

    const drawSep = (sx) => {
      ctx.strokeStyle = "rgba(218, 174, 78, 0.25)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(sx, barY + 8);
      ctx.lineTo(sx, barY + barH - 8);
      ctx.stroke();
    };

    ctx.textBaseline = "middle";

    // 1. LEVEL (with status dot)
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
    ctx.arc(barX + 18, cy, 4.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#f7eedb";
    ctx.font = '700 11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.textAlign = "left";
    ctx.fillText(`LV ${G.mapIndex + 1}/${LEVELS.length}`, barX + 30, cy + 0.5);

    ctx.fillStyle = "rgba(243, 227, 189, 0.7)";
    ctx.font = '600 10px system-ui, -apple-system, "Segoe UI", sans-serif';
    ctx.fillText(level.name.toUpperCase(), barX + 78, cy + 0.5);

    drawSep(barX + 168);

    // 2. TIME
    ctx.fillStyle = "rgba(243, 227, 189, 0.65)";
    ctx.font = '600 9.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.fillText("TIME", barX + 182, cy + 0.5);
    ctx.fillStyle = "#f7eedb";
    ctx.font = '700 12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.fillText(formatTime(G.elapsed), barX + 214, cy + 0.5);

    drawSep(barX + 266);

    // 3. ENERGY bar
    ctx.fillStyle = "rgba(243, 227, 189, 0.72)";
    ctx.font = '600 9.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.fillText("ENERGY", barX + 280, cy + 0.5);

    const eX = barX + 324;
    const eY = cy - 7;
    const eW = 104;
    const eH = 14;
    ctx.fillStyle = "rgba(16, 11, 7, 0.85)";
    ctx.beginPath();
    ctx.roundRect(eX, eY, eW, eH, 4);
    ctx.fill();

    if (energyRatio > 0) {
      const eGrad = ctx.createLinearGradient(eX, eY, eX + eW, eY);
      if (energyRatio < 0.25) {
        eGrad.addColorStop(0, "#b83a32");
        eGrad.addColorStop(1, "#f2786d");
      } else {
        eGrad.addColorStop(0, "#c89024");
        eGrad.addColorStop(1, "#f7dc84");
      }
      ctx.fillStyle = eGrad;
      ctx.beginPath();
      ctx.roundRect(eX + 1, eY + 1, Math.max(2, (eW - 2) * energyRatio), eH - 2, 3);
      ctx.fill();
    }
    ctx.strokeStyle = "rgba(218, 174, 78, 0.45)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(eX, eY, eW, eH, 4);
    ctx.stroke();

    ctx.fillStyle = energyRatio > 0.55 ? "#2e1f09" : "#fdf3d9";
    ctx.font = '700 9.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.textAlign = "center";
    ctx.fillText(`${Math.round(G.energy)}/${maxEnergy}`, eX + eW / 2, cy + 0.5);

    drawSep(barX + 444);

    // 4. 1-2-3 PIPS (3-activation conveyor flip cycle)
    ctx.fillStyle = "rgba(243, 227, 189, 0.72)";
    ctx.font = '600 9.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.textAlign = "left";
    ctx.fillText("FLIP", barX + 458, cy + 0.5);

    const pipStartX = barX + 498;
    const pipGap = 24;
    for (let i = 0; i < REVERSALS; i += 1) {
      const px = pipStartX + i * pipGap;
      const filled = i < cycleCount;
      const primed = cycleCount === REVERSALS - 1 && i === REVERSALS - 1;

      ctx.beginPath();
      ctx.arc(px, cy, 8, 0, Math.PI * 2);
      ctx.fillStyle = filled
        ? "#e5b869"
        : primed
          ? "rgba(242, 130, 82, 0.25)"
          : "rgba(16, 11, 7, 0.75)";
      ctx.fill();
      ctx.strokeStyle = filled
        ? "#fff0b8"
        : primed
          ? "#f2926b"
          : "rgba(218, 174, 78, 0.45)";
      ctx.lineWidth = filled || primed ? 1.5 : 1;
      ctx.stroke();

      ctx.fillStyle = filled ? "#2e1f09" : primed ? "#f7c4a8" : "rgba(243, 227, 189, 0.55)";
      ctx.font = '700 9.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
      ctx.textAlign = "center";
      ctx.fillText(String(i + 1), px, cy + 0.5);
    }

    drawSep(barX + 572);

    // 5. CORRUPTION bar
    ctx.fillStyle = corrRatio >= 0.75 ? "#f7a29e" : "rgba(243, 227, 189, 0.72)";
    ctx.font = '600 9.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.textAlign = "left";
    ctx.fillText("CORR", barX + 586, cy + 0.5);

    const cX = barX + 622;
    const cY = cy - 7;
    const cW = 112;
    const cH = 14;
    ctx.fillStyle = "rgba(16, 11, 7, 0.85)";
    ctx.beginPath();
    ctx.roundRect(cX, cY, cW, cH, 4);
    ctx.fill();

    if (corrRatio > 0) {
      const cGrad = ctx.createLinearGradient(cX, cY, cX + cW, cY);
      if (corrRatio >= 0.75) {
        cGrad.addColorStop(0, "#8c232d");
        cGrad.addColorStop(1, "#f26d6d");
      } else {
        cGrad.addColorStop(0, "#4c1f35");
        cGrad.addColorStop(1, "#c45684");
      }
      ctx.fillStyle = cGrad;
      ctx.beginPath();
      ctx.roundRect(cX + 1, cY + 1, Math.max(2, (cW - 2) * corrRatio), cH - 2, 3);
      ctx.fill();
    }
    ctx.strokeStyle = corrRatio >= 0.75 ? "rgba(242, 109, 109, 0.75)" : "rgba(218, 174, 78, 0.4)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(cX, cY, cW, cH, 4);
    ctx.stroke();

    ctx.fillStyle = "#fdf3d9";
    ctx.font = '700 9.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.textAlign = "center";
    ctx.fillText(`${Math.round(G.corruption)}%`, cX + cW / 2, cy + 0.5);

    // Compact FPS readout far right
    ctx.fillStyle = "rgba(243, 227, 189, 0.5)";
    ctx.font = '600 9.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.textAlign = "right";
    ctx.fillText(`${String(G.fps).padStart(2, " ")} FPS`, barX + barW - 14, cy + 0.5);

    ctx.restore();
  }

  function drawInkBolts() {
    if (!G.inkBolts || G.inkBolts.length === 0) return;

    ctx.save();
    // Clip ink bolts cleanly inside the parchment page
    ctx.beginPath();
    ctx.roundRect(PAGE.x + 2, PAGE.y + 2, PAGE.w - 4, PAGE.h - 4, PAGE.radius);
    ctx.clip();

    for (const b of G.inkBolts) {
      if (b.alpha <= 0.01) continue;
      ctx.save();
      ctx.globalAlpha = b.alpha * 0.72;
      ctx.translate(b.x, b.y);

      const inkGrad = ctx.createRadialGradient(-4, -4, b.r * 0.12, 0, 0, b.r * 1.15);
      inkGrad.addColorStop(0, "#120d0a");
      inkGrad.addColorStop(0.68, "#201712");
      inkGrad.addColorStop(1, "rgba(32, 23, 18, 0.25)");
      ctx.fillStyle = inkGrad;

      // Organic creeping ink blot shape
      ctx.beginPath();
      const lobes = 20;
      for (let i = 0; i <= lobes; i += 1) {
        const a = (i / lobes) * Math.PI * 2;
        const wobble =
          1 +
          Math.sin(a * 5 + b.seed + b.age * 0.8) * 0.14 +
          Math.cos(a * 3 - b.seed * 0.7) * 0.11;
        const rx = Math.cos(a) * b.r * wobble;
        const ry = Math.sin(a) * b.r * wobble;
        if (i === 0) ctx.moveTo(rx, ry);
        else ctx.lineTo(rx, ry);
      }
      ctx.closePath();
      ctx.fill();

      // Small satellite ink droplets trailing behind
      ctx.fillStyle = "#19120e";
      for (let d = 0; d < 4; d += 1) {
        const da = b.seed + d * 1.57;
        const dist = b.r * (0.98 + (d % 2) * 0.24);
        ctx.beginPath();
        ctx.arc(Math.cos(da) * dist, Math.sin(da) * dist, 3.2 + (d % 3) * 1.4, 0, Math.PI * 2);
        ctx.fill();
      }

      // Golden burn ring when a narrow beam is actively clearing this ink bolt
      if (b.beingCleared) {
        ctx.strokeStyle = "rgba(255, 224, 120, 0.9)";
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(0, 0, b.r * (1.05 - b.clearProgress * 0.35), 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.restore();
    }

    ctx.restore();
  }

  function drawCorruptionBar() {
    const x = GRID.x + GRID.w + 26;
    const y = GRID.y + 26;
    const w = 24;
    const h = GRID.h - 68;
    const ratio = Math.max(0, Math.min(1, G.corruption / CORRUPTION_MAX));

    ctx.save();

    // Label above vertical gauge
    ctx.fillStyle = "rgba(74, 48, 22, 0.85)";
    ctx.font = '700 9.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.textAlign = "center";
    ctx.fillText("CORR", x + w / 2, y - 10);

    // Outer frame
    ctx.fillStyle = "rgba(32, 22, 16, 0.85)";
    ctx.strokeStyle =
      ratio >= 0.75 ? "#e05a52" : "rgba(218, 174, 78, 0.55)";
    ctx.lineWidth = ratio >= 0.75 ? 1.8 : 1.2;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 6);
    ctx.fill();
    ctx.stroke();

    // Inner fill rising from the bottom
    if (ratio > 0) {
      const innerPad = 3;
      const maxFillH = h - innerPad * 2;
      const fillH = Math.max(3, maxFillH * ratio);
      const fy = y + h - innerPad - fillH;

      const corrGrad = ctx.createLinearGradient(x, fy, x, y + h);
      if (ratio >= 0.75) {
        corrGrad.addColorStop(0, "#f26d6d");
        corrGrad.addColorStop(1, "#5c1921");
      } else {
        corrGrad.addColorStop(0, "#a8446e");
        corrGrad.addColorStop(1, "#2a1420");
      }
      ctx.fillStyle = corrGrad;
      ctx.beginPath();
      ctx.roundRect(x + innerPad, fy, w - innerPad * 2, fillH, 3);
      ctx.fill();
    }

    // Percentage readout below gauge
    ctx.fillStyle = ratio >= 0.75 ? "#9b2323" : "rgba(68, 46, 22, 0.9)";
    ctx.font = '700 11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.fillText(`${Math.round(G.corruption)}%`, x + w / 2, y + h + 16);

    ctx.restore();
  }

  function drawTipBanner() {
    const level = LEVELS[G.mapIndex];
    if (!level || !level.tip || G.state !== STATES.PLAYING) return;

    const text = `TIP: ${level.tip}`;
    const bx = GRID.x + 28;
    const bw = GRID.w - 56;
    const bh = 28;
    const by = GRID.y + GRID.h - 46;

    ctx.save();
    ctx.fillStyle = "rgba(44, 30, 14, 0.86)";
    ctx.strokeStyle = "rgba(229, 184, 105, 0.6)";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.roundRect(bx, by, bw, bh, 6);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = "#f7e5b6";
    ctx.font = 'italic 600 12px Georgia, "Times New Roman", serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, bx + bw / 2, by + bh / 2 + 0.5);
    ctx.restore();
  }

  function drawSplashes() {
    if (!G.splashes || G.splashes.length === 0) return;

    ctx.save();
    for (const p of G.splashes) {
      const t = p.age / p.life;
      const alpha = Math.max(0, 1 - t);
      ctx.globalAlpha = alpha * (p.gold ? 0.92 : 0.85);
      ctx.fillStyle = p.gold ? "#f4cf6a" : "#1b1410";
      ctx.beginPath();
      ctx.arc(p.x, p.y, Math.max(0.8, p.r * (1 - t * 0.4)), 0, Math.PI * 2);
      ctx.fill();
    }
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

    ctx.save();
    if (G.shakeTime > 0 && G.shakeIntensity > 0) {
      const power = (G.shakeTime / G.shakeDuration) * G.shakeIntensity;
      const ox = (Math.random() * 2 - 1) * power;
      const oy = (Math.random() * 2 - 1) * power;
      ctx.translate(ox, oy);
    }

    drawParchmentPage();
    drawVineDrawings();
    drawFancyInitial();
    drawGridMap();
    drawInkBolts();
    drawSplashes();
    drawTipBanner();
    drawSealDock();
    drawHud();
    drawMouseReticle();

    ctx.restore();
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

  if (undoBtn) {
    undoBtn.addEventListener("click", () => {
      if (G.state === STATES.PLAYING) {
        undo();
      }
    });
  }

  if (muteBtn) {
    muteBtn.addEventListener("click", () => {
      toggleMute();
    });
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
      return;
    }

    // Clicking a wax seal stamp on the grid cycles its narrowing level (1 -> 5 -> 1)
    if (
      pos.x >= GRID.x &&
      pos.x < GRID.x + GRID.w &&
      pos.y >= GRID.y &&
      pos.y < GRID.y + GRID.h
    ) {
      const col = Math.floor((pos.x - GRID.x) / TILE);
      const row = Math.floor((pos.y - GRID.y) / TILE);
      const cell = G.grid[row][col];
      if (cell.type === "seal") {
        if (cell.inked) {
          G.lastAction = "Seal disabled by ink!";
          return;
        }
        if (!spendEnergy(SEAL_ENERGY_COST)) return;
        pushUndo();
        cell.level = (cell.level % 5) + 1;
        recordSealActivation(cell, `Seal L${cell.level}`);
        updateBeams();
        return;
      }
    }

    activate();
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

    if (key === "m") {
      toggleMute();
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

  updateBeams();
  setState(STATES.MENU);
  G.rafId = window.requestAnimationFrame(loop);
})();
