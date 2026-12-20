import { useEffect, useRef, useState, useCallback } from "react";
import { AudioEngine, type Settings } from "@/game/audio";
import { supabase } from "@/lib/supabase";
import { cleanName, fetchTopScores, submitScore, type LeaderboardEntry } from "@/lib/leaderboard";

type Phase = "start" | "playing" | "paused" | "over";

type Vec = { x: number; y: number };

type FlowerColor = {
  petal: string;
  petalDark: string;
  center: string;
  glow: string;
};

type GameObject = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  rot: number;
  vr: number;
  type: "go" | "nogo";
  color: FlowerColor;
  spawnTime: number;
  sliced: boolean;
  resolved: boolean;
  animPhase: number;
  legPhase: number;
};

type Particle = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  life: number;
  decay: number;
  color: string;
};

type Shockwave = {
  x: number;
  y: number;
  r: number;
  life: number;
  color: string;
};

type TrailPoint = { x: number; y: number; t: number };

const FLOWER_COLORS: FlowerColor[] = [
  { petal: "#ff9fcb", petalDark: "#d14e8c", center: "#fff6ea", glow: "255,159,203" },
  { petal: "#ffb7d9", petalDark: "#c23e7a", center: "#fff0f5", glow: "255,183,217" },
  { petal: "#ff7fae", petalDark: "#a82c68", center: "#fff6ea", glow: "255,127,174" },
  { petal: "#f5a6ff", petalDark: "#8e3aa8", center: "#fff6ea", glow: "245,166,255" },
];

const GRAVITY = 0.42;
const PLAYER_ID_KEY = "bloom-player-id";
const PLAYER_NAME_KEY = "bloom-player-name";

function getOrCreatePlayerId(): string {
  try {
    let id = localStorage.getItem(PLAYER_ID_KEY);
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem(PLAYER_ID_KEY, id);
    }
    return id;
  } catch {
    return crypto.randomUUID();
  }
}

export default function BloomGame() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [phase, setPhase] = useState<Phase>("start");
  const phaseRef = useRef<Phase>("start");
  phaseRef.current = phase;

  const [score, setScore] = useState(0);
  const [combo, setCombo] = useState(0);
  const [lives, setLives] = useState(3);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settings, setSettings] = useState<Settings>({
    musicVolume: 0.5,
    sfxVolume: 0.7,
    muted: false,
  });

  const [endStats, setEndStats] = useState({
    score: 0,
    avg: 0,
    acc: 0,
    bestCombo: 0,
    title: "RUN OVER",
  });

  // score saving state
  const [playerName, setPlayerName] = useState("");
  const [scoreSaved, setScoreSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showLeaderboard, setShowLeaderboard] = useState(false);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [loadingLeaderboard, setLoadingLeaderboard] = useState(false);
  const [leaderboardOnline, setLeaderboardOnline] = useState(true);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedOnline, setSavedOnline] = useState(true);
  const [lastSavedId, setLastSavedId] = useState<string | null>(null);
  const [playerBest, setPlayerBest] = useState(0);
  const [totalGames, setTotalGames] = useState(0);

  const audioRef = useRef<AudioEngine | null>(null);
  const playerIdRef = useRef<string>("");

  // mutable game state in refs
  const stateRef = useRef({
    running: false,
    score: 0,
    combo: 0,
    bestCombo: 0,
    lives: 3,
    hits: 0,
    misses: 0,
    falseAlarms: 0,
    correctInhibits: 0,
    reactionTimes: [] as number[],
    frame: 0,
    spawnTimer: 0,
    spawnInterval: 52,
    elapsed: 0,
    objects: [] as GameObject[],
    particles: [] as Particle[],
    shockwaves: [] as Shockwave[],
    trauma: 0,
    trail: [] as TrailPoint[],
    pointerDown: false,
    lastPoint: null as Vec | null,
    grassOffset: 0,
    fireflies: [] as { x: number; y: number; r: number; vy: number; vx: number; a: number; hue: string; phase: number }[],
  });

  // ---- load player state on mount ----
  useEffect(() => {
    const engine = new AudioEngine();
    audioRef.current = engine;
    const initialSettings = engine.getSettings();
    setSettings(initialSettings);

    playerIdRef.current = getOrCreatePlayerId();
    const pid = playerIdRef.current;

    (async () => {
      // Pre-fill the last name used on this device, even without the backend.
      try {
        const localName = localStorage.getItem(PLAYER_NAME_KEY);
        if (localName) setPlayerName(localName);
      } catch {
        /* ignore */
      }
      if (!supabase) return;
      const { data } = await supabase
        .from("player_state")
        .select("player_name, best_score, total_games, settings")
        .eq("id", pid)
        .maybeSingle();

      if (data) {
        const ps = data as {
          player_name: string;
          best_score: number;
          total_games: number;
          settings: Settings | null;
        };
        if (ps.player_name) setPlayerName(ps.player_name);
        setPlayerBest(ps.best_score || 0);
        setTotalGames(ps.total_games || 0);
        if (ps.settings) {
          const merged = { ...initialSettings, ...ps.settings };
          engine.updateSettings(merged);
          setSettings(merged);
        }
      }
    })();
  }, []);

  // ---- save settings to player_state whenever they change ----
  const saveSettingsToCloud = useCallback((s: Settings) => {
    const pid = playerIdRef.current;
    if (!pid || !supabase) return;
    supabase
      .from("player_state")
      .upsert({
        id: pid,
        settings: s,
        updated_at: new Date().toISOString(),
      })
      .then(() => {});
  }, []);

  // ---- save on page hide / beforeunload ----
  useEffect(() => {
    const save = () => {
      const pid = playerIdRef.current;
      if (!pid || !supabase) return;
      const s = audioRef.current?.getSettings();
      supabase
        .from("player_state")
        .upsert({
          id: pid,
          player_name: playerName,
          settings: s || settings,
          updated_at: new Date().toISOString(),
        })
        .then(() => {});
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") save();
    };
    window.addEventListener("beforeunload", save);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("beforeunload", save);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [playerName, settings]);

  const playSfx = (type: "slice" | "bomb" | "combo" | "click" | "lifeLost") => {
    audioRef.current?.playSfx(type);
  };

  const updateSettings = (patch: Partial<Settings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    audioRef.current?.updateSettings(patch);
    saveSettingsToCloud(next);
  };

  const syncHud = () => {
    const s = stateRef.current;
    setScore(s.score);
    setCombo(s.combo);
    setLives(s.lives);
  };

  const resetGame = () => {
    const s = stateRef.current;
    s.score = 0;
    s.combo = 0;
    s.bestCombo = 0;
    s.lives = 3;
    s.hits = 0;
    s.misses = 0;
    s.falseAlarms = 0;
    s.correctInhibits = 0;
    s.reactionTimes = [];
    s.frame = 0;
    s.spawnTimer = 0;
    s.spawnInterval = 52;
    s.elapsed = 0;
    s.objects = [];
    s.particles = [];
    s.shockwaves = [];
    s.trauma = 0;
    s.trail = [];
    syncHud();
  };

  // ---- leaderboard fetch ----
  const fetchLeaderboard = useCallback(async () => {
    setLoadingLeaderboard(true);
    const { entries, online } = await fetchTopScores();
    setLeaderboard(entries);
    setLeaderboardOnline(online);
    setLoadingLeaderboard(false);
  }, []);

  const openLeaderboard = () => {
    fetchLeaderboard();
    setShowLeaderboard(true);
    playSfx("click");
  };

  // ---- save score ----
  const saveScore = async () => {
    if (saving || scoreSaved) return;
    const name = cleanName(playerName) || "Anonymous";
    setPlayerName(name);
    setSaving(true);
    setSaveError(null);
    try {
      localStorage.setItem(PLAYER_NAME_KEY, name);
    } catch {
      /* ignore */
    }

    const result = await submitScore({
      player_name: name,
      score: endStats.score,
      best_combo: endStats.bestCombo,
      avg_reaction_ms: endStats.avg,
      accuracy_pct: endStats.acc,
    });

    setScoreSaved(true);
    setSavedOnline(result.online);
    setLastSavedId(result.entry.id);
    if (!result.online) setSaveError(result.error ?? "Could not reach the online leaderboard.");
    setPlayerBest((prev) => Math.max(prev, endStats.score));
    setTotalGames((prev) => prev + 1);
    playSfx("combo");

    const pid = playerIdRef.current;
    if (pid && supabase && result.online) {
      const { error } = await supabase.from("player_state").upsert({
        id: pid,
        player_name: name,
        best_score: Math.max(playerBest, endStats.score),
        total_games: totalGames + 1,
        settings: audioRef.current?.getSettings() || settings,
        updated_at: new Date().toISOString(),
      });
      if (error) console.warn("[Bloom or Bug] Could not update player state:", error);
    }
    setSaving(false);
  };

  // ---------------- game logic ----------------
  const spawnObject = () => {
    const s = stateRef.current;
    const isBomb = Math.random() < 0.32;
    const radius = isBomb ? 30 : 26 + Math.random() * 10;
    const x = W * 0.15 + Math.random() * W * 0.7;
    const targetY = H * 0.32 + Math.random() * H * 0.22;
    const startY = H + radius;
    const vy = -Math.sqrt(2 * GRAVITY * (startY - targetY));
    s.objects.push({
      x,
      y: startY,
      vx: (Math.random() - 0.5) * 1.6,
      vy,
      r: radius,
      rot: Math.random() * Math.PI * 2,
      vr: (Math.random() - 0.5) * 0.08,
      type: isBomb ? "nogo" : "go",
      color: FLOWER_COLORS[Math.floor(Math.random() * FLOWER_COLORS.length)],
      spawnTime: performance.now(),
      sliced: false,
      resolved: false,
      animPhase: Math.random() * 10,
      legPhase: Math.random() * Math.PI * 2,
    });
  };

  const updateObjects = (dt: number) => {
    const s = stateRef.current;
    for (const o of s.objects) {
      o.x += o.vx * dt;
      o.y += o.vy * dt;
      o.vy += GRAVITY * dt;
      o.rot += o.vr * dt;
      o.animPhase += 0.3 * dt;
      o.legPhase += 0.35 * dt;

      if (!o.resolved && o.y - o.r > H) {
        o.resolved = true;
        if (o.type === "go") {
          s.misses++;
          s.combo = 0;
          syncHud();
        } else {
          s.correctInhibits++;
          s.combo++;
          s.bestCombo = Math.max(s.bestCombo, s.combo);
          syncHud();
        }
      }
    }
    s.objects = s.objects.filter(
      (o) => o.y - o.r < H + 60 && !(o.resolved && o.y - o.r > H + 40)
    );
  };

  const burst = (x: number, y: number, color: string, count = 18, speedMul = 1) => {
    const s = stateRef.current;
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const speed = (Math.random() * 3.5 + 1.5) * speedMul;
      s.particles.push({
        x,
        y,
        vx: Math.cos(a) * speed,
        vy: Math.sin(a) * speed,
        r: Math.random() * 3 + 1.5,
        life: 1,
        decay: Math.random() * 0.02 + 0.015,
        color,
      });
    }
  };

  const addShockwave = (x: number, y: number, color: string) => {
    stateRef.current.shockwaves.push({ x, y, r: 4, life: 1, color });
  };

  const updateParticles = (dt: number) => {
    const s = stateRef.current;
    for (const p of s.particles) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 0.12 * dt;
      p.vx *= Math.pow(0.98, dt);
      p.life -= p.decay * dt;
    }
    s.particles = s.particles.filter((p) => p.life > 0);
  };

  const updateShockwaves = (dt: number) => {
    const s = stateRef.current;
    for (const sw of s.shockwaves) {
      sw.r += 5.5 * dt;
      sw.life -= 0.045 * dt;
    }
    s.shockwaves = s.shockwaves.filter((sw) => sw.life > 0);
  };

  const segCircleHit = (
    x1: number, y1: number, x2: number, y2: number,
    cx: number, cy: number, r: number
  ) => {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len2 = dx * dx + dy * dy;
    let t = len2 === 0 ? 0 : ((cx - x1) * dx + (cy - y1) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    const px = x1 + t * dx;
    const py = y1 + t * dy;
    const distSq = (cx - px) * (cx - px) + (cy - py) * (cy - py);
    return distSq <= r * r;
  };

  const sliceObject = (o: GameObject) => {
    const s = stateRef.current;
    o.sliced = true;
    o.resolved = true;
    const rt = Math.round(performance.now() - o.spawnTime);

    if (o.type === "go") {
      s.hits++;
      s.reactionTimes.push(rt);
      s.combo++;
      s.bestCombo = Math.max(s.bestCombo, s.combo);
      const speedBonus = rt < 400 ? 15 : rt < 700 ? 8 : 3;
      s.score += 10 + speedBonus + Math.floor(s.combo / 3);
      burst(o.x, o.y, `rgba(${o.color.glow},0.95)`, 22);
      addShockwave(o.x, o.y, `rgba(${o.color.glow},0.9)`);
      if (s.combo > 0 && s.combo % 5 === 0) {
        playSfx("combo");
      } else {
        playSfx("slice");
      }
      syncHud();
    } else {
      s.falseAlarms++;
      s.combo = 0;
      s.lives--;
      s.trauma = 1;
      burst(o.x, o.y, "rgba(150,210,80,0.95)", 30, 1.6);
      burst(o.x, o.y, "rgba(90,140,40,0.85)", 12, 1.1);
      addShockwave(o.x, o.y, "rgba(150,210,80,0.9)");
      playSfx("lifeLost");
      syncHud();
      if (s.lives <= 0) {
        setTimeout(() => endGame(), 250);
      }
    }
  };

  const checkSlices = (x1: number, y1: number, x2: number, y2: number) => {
    const s = stateRef.current;
    for (const o of s.objects) {
      if (o.sliced || o.resolved) continue;
      if (segCircleHit(x1, y1, x2, y2, o.x, o.y, o.r)) {
        sliceObject(o);
      }
    }
  };

  // ---------------- pixel-art drawing ----------------
  const drawPixelCircle = (
    cx: number, cy: number, r: number, color: string,
    fill = true
  ) => {
    const ctx = ctxRef.current!;
    ctx.fillStyle = color;
    const step = 2;
    for (let y = -r; y <= r; y += step) {
      const w = Math.floor(Math.sqrt(r * r - y * y));
      const px = Math.floor((cx - w) / step) * step;
      const pw = Math.floor((2 * w) / step) * step;
      if (fill) {
        ctx.fillRect(px, Math.floor((cy + y) / step) * step, pw, step);
      } else {
        if (w > 0) {
          ctx.fillRect(px, Math.floor((cy + y) / step) * step, pw, step);
        }
      }
    }
  };

  const drawPixelDisc = (
    cx: number, cy: number, r: number, color: string
  ) => {
    drawPixelCircle(cx, cy, r, color, true);
  };

  const drawPixelEllipse = (
    cx: number, cy: number, rx: number, ry: number, color: string
  ) => {
    const ctx = ctxRef.current!;
    ctx.fillStyle = color;
    const step = 2;
    for (let y = -ry; y <= ry; y += step) {
      const w = Math.floor(Math.sqrt(rx * rx * (1 - (y * y) / (ry * ry))));
      const px = Math.floor((cx - w) / step) * step;
      const pw = Math.floor((2 * w) / step) * step;
      if (pw > 0) {
        ctx.fillRect(px, Math.floor((cy + y) / step) * step, pw, step);
      }
    }
  };

  // ---------------- background: animated pixel grass ----------------
  const drawBackground = (dt: number) => {
    const ctx = ctxRef.current!;
    const s = stateRef.current;

    const skyBands = [
      "#1a2a3a",
      "#243d4e",
      "#2d4f5e",
      "#3a6b6e",
      "#4d8a6a",
      "#5fa65c",
    ];
    const bandH = H / skyBands.length;
    for (let i = 0; i < skyBands.length; i++) {
      ctx.fillStyle = skyBands[i];
      ctx.fillRect(0, Math.floor(i * bandH), W, Math.ceil(bandH) + 1);
    }

    const sunX = W * 0.78;
    const sunY = H * 0.22;
    drawPixelDisc(sunX, sunY, 26, "#ffe98a");
    drawPixelDisc(sunX, sunY, 20, "#ffd24a");
    drawPixelDisc(sunX - 4, sunY - 4, 8, "#fff4c2");

    const hillOffset = (s.grassOffset * 0.15) % 40;
    for (let i = -1; i < W / 40 + 2; i++) {
      const bx = i * 40 - hillOffset;
      const by = H * 0.58;
      const h = 28 + Math.sin(i * 1.3) * 10;
      drawPixelHill(bx, by, 40, h, "#3d6e4a");
    }

    const hill2Offset = (s.grassOffset * 0.3) % 60;
    for (let i = -1; i < W / 60 + 2; i++) {
      const bx = i * 60 - hill2Offset;
      const by = H * 0.68;
      const h = 40 + Math.sin(i * 0.7 + 1) * 16;
      drawPixelHill(bx, by, 60, h, "#4f8a4f");
    }

    const grassY = H * 0.72;
    ctx.fillStyle = "#3a7a3a";
    ctx.fillRect(0, grassY, W, H - grassY);

    ctx.fillStyle = "#2a5a2a";
    ctx.fillRect(0, H * 0.92, W, H * 0.08);

    const bladeSpacing = 6;
    const bladeOffset = Math.floor(s.grassOffset) % bladeSpacing;
    for (let x = -bladeSpacing; x < W + bladeSpacing; x += bladeSpacing) {
      const px = x - bladeOffset;
      const seed = Math.floor((x + Math.floor(s.grassOffset)) / bladeSpacing);
      const wave = Math.sin(s.grassOffset * 0.02 + seed * 0.5) * 3;
      const height = 10 + ((seed * 73) % 14);
      const green = seed % 3 === 0 ? "#5fbf5f" : seed % 3 === 1 ? "#4faf4f" : "#6fcf6f";
      drawPixelGrassBlade(px, grassY, height, wave, green);
    }

    for (const f of s.fireflies) {
      f.x += f.vx * dt;
      f.y += f.vy * dt;
      f.phase += 0.05 * dt;
      if (f.y < -10) f.y = H + 10;
      if (f.x < -10) f.x = W + 10;
      if (f.x > W + 10) f.x = -10;
      const flicker = 0.5 + Math.sin(f.phase) * 0.5;
      ctx.fillStyle = `rgba(${f.hue},${f.a * flicker})`;
      ctx.fillRect(Math.floor(f.x / 2) * 2, Math.floor(f.y / 2) * 2, 2, 2);
    }
  };

  const drawPixelHill = (
    x: number, y: number, w: number, h: number, color: string
  ) => {
    const ctx = ctxRef.current!;
    ctx.fillStyle = color;
    const step = 2;
    for (let i = 0; i <= h; i += step) {
      const halfW = Math.floor((w / 2) * Math.sqrt(1 - ((h - i) / h) ** 2));
      const px = Math.floor((x + w / 2 - halfW) / step) * step;
      const pw = Math.floor((2 * halfW) / step) * step;
      if (pw > 0) {
        ctx.fillRect(px, Math.floor((y - i) / step) * step, pw, step);
      }
    }
  };

  const drawPixelGrassBlade = (
    x: number, baseY: number, height: number, sway: number, color: string
  ) => {
    const ctx = ctxRef.current!;
    ctx.fillStyle = color;
    const step = 2;
    const segments = Math.ceil(height / step);
    for (let i = 0; i < segments; i++) {
      const t = i / segments;
      const swayOffset = Math.round((sway * t) / step) * step;
      ctx.fillRect(x + swayOffset, Math.floor((baseY - i * step) / step) * step, 2, step);
    }
  };

  // ---------------- objects ----------------
  const drawObjects = () => {
    const ctx = ctxRef.current!;
    const s = stateRef.current;
    for (const o of s.objects) {
      if (o.sliced) continue;
      ctx.save();
      ctx.translate(Math.floor(o.x), Math.floor(o.y));
      ctx.rotate(o.rot);

      if (o.type === "go") {
        drawPixelFlower(o);
      } else {
        drawPixelAphid(o);
      }
      ctx.restore();
    }
  };

  const drawPixelFlower = (o: GameObject) => {
    const r = o.r;
    const petalCount = 6;
    const petalLen = r * 0.95;
    const petalWide = r * 0.44;

    const ctx = ctxRef.current!;
    ctx.globalAlpha = 0.25;
    drawPixelDisc(0, 0, r * 1.15, `rgba(${o.color.glow},1)`);
    ctx.globalAlpha = 1;

    for (let i = 0; i < petalCount; i++) {
      const a = (i / petalCount) * Math.PI * 2;
      ctx.save();
      ctx.rotate(a);
      drawPixelEllipse(0, -petalLen * 0.42, petalWide * 0.55, petalLen * 0.6, o.color.petalDark);
      drawPixelEllipse(0, -petalLen * 0.5, petalWide * 0.38, petalLen * 0.45, o.color.petal);
      drawPixelEllipse(-petalWide * 0.12, -petalLen * 0.55, petalWide * 0.15, petalLen * 0.18, "#ffffff");
      ctx.restore();
    }

    drawPixelDisc(0, 0, r * 0.34, o.color.center);
    drawPixelDisc(0, 0, r * 0.22, "#ffd24a");
    drawPixelDisc(-r * 0.06, -r * 0.06, r * 0.1, "#fff4c2");

    for (let i = 0; i < 6; i++) {
      const a2 = (i / 6) * Math.PI * 2 + o.animPhase * 0.1;
      const px = Math.cos(a2) * r * 0.16;
      const py = Math.sin(a2) * r * 0.16;
      ctx.fillStyle = "#d28a3a";
      ctx.fillRect(Math.floor(px / 2) * 2, Math.floor(py / 2) * 2, 2, 2);
    }
  };

  const drawPixelAphid = (o: GameObject) => {
    const r = o.r;
    const ctx = ctxRef.current!;
    const wig = Math.sin(o.legPhase);
    const wig2 = Math.sin(o.legPhase + Math.PI * 0.5);

    ctx.strokeStyle = "#2e4a12";
    ctx.lineWidth = 2;
    ctx.lineCap = "butt";
    for (let side = -1; side <= 1; side += 2) {
      for (let i = 0; i < 3; i++) {
        const baseX = side * r * 0.28;
        const baseY = -r * 0.4 + i * r * 0.42;
        const swing = (i % 2 === 0 ? wig : wig2) * 0.3;
        const kneeX = baseX + side * r * 0.85;
        const kneeY = baseY + r * 0.15 * swing - r * 0.1;
        const footX = baseX + side * r * 1.35;
        const footY = baseY + r * 0.75 + r * 0.15 * swing;
        ctx.beginPath();
        ctx.moveTo(Math.floor(baseX), Math.floor(baseY));
        ctx.lineTo(Math.floor(kneeX), Math.floor(kneeY));
        ctx.lineTo(Math.floor(footX), Math.floor(footY));
        ctx.stroke();
      }
    }

    drawPixelEllipse(r * 0.08, r * 0.08, r * 0.68, r * 0.62, "#4c7420");
    drawPixelEllipse(r * 0.05, r * 0.05, r * 0.58, r * 0.52, "#7fae3c");
    drawPixelEllipse(-r * 0.05, -r * 0.1, r * 0.3, r * 0.2, "#b7de6b");

    ctx.strokeStyle = "rgba(46,74,18,0.6)";
    ctx.lineWidth = 1.5;
    for (let i = -1; i <= 2; i++) {
      ctx.beginPath();
      const rx = r * 0.68 - i * r * 0.16;
      const ry = r * 0.62 - i * r * 0.14;
      ctx.ellipse(r * 0.08, r * 0.08, Math.max(2, rx), Math.max(2, ry), 0, Math.PI * 0.15, Math.PI * 0.85);
      ctx.stroke();
    }

    drawPixelEllipse(-r * 0.55, -r * 0.05, r * 0.36, r * 0.32, "#4c7420");
    drawPixelEllipse(-r * 0.55, -r * 0.05, r * 0.28, r * 0.24, "#7fae3c");

    ctx.strokeStyle = "#2e4a12";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-r * 0.8, -r * 0.15);
    ctx.quadraticCurveTo(-r * 1.05, -r * 0.55 + wig * 3, -r * 1.15, -r * 0.85);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-r * 0.8, r * 0.02);
    ctx.quadraticCurveTo(-r * 1.1, -r * 0.3 + wig2 * 3, -r * 1.2, -r * 0.55);
    ctx.stroke();

    drawPixelDisc(-r * 0.62, -r * 0.12, r * 0.09, "#1a2408");
    drawPixelDisc(-r * 0.62, r * 0.08, r * 0.09, "#1a2408");
    drawPixelDisc(-r * 0.6, -r * 0.14, r * 0.03, "#ffffff");
    drawPixelDisc(-r * 0.6, r * 0.06, r * 0.03, "#ffffff");
  };

  // ---------------- particles & effects ----------------
  const drawParticles = () => {
    const ctx = ctxRef.current!;
    const s = stateRef.current;
    for (const p of s.particles) {
      ctx.globalAlpha = Math.max(p.life, 0);
      ctx.fillStyle = p.color;
      const size = Math.max(2, Math.floor(p.r * 2));
      ctx.fillRect(Math.floor(p.x / 2) * 2, Math.floor(p.y / 2) * 2, size, size);
    }
    ctx.globalAlpha = 1;
  };

  const drawShockwaves = () => {
    const ctx = ctxRef.current!;
    const s = stateRef.current;
    for (const sw of s.shockwaves) {
      ctx.globalAlpha = Math.max(sw.life, 0) * 0.6;
      ctx.strokeStyle = sw.color;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(sw.x, sw.y, sw.r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  };

  const drawTrail = () => {
    const ctx = ctxRef.current!;
    const s = stateRef.current;
    if (s.trail.length < 2) return;
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    const now = performance.now();
    for (let i = 1; i < s.trail.length; i++) {
      const p0 = s.trail[i - 1];
      const p1 = s.trail[i];
      const age = (now - p1.t) / 140;
      const alpha = Math.max(0, 1 - age);
      const width = Math.max(2, Math.floor(10 * (1 - age) / 2) * 2);
      ctx.strokeStyle = `rgba(255,255,255,${alpha * 0.9})`;
      ctx.lineWidth = width;
      ctx.shadowColor = "rgba(92,246,255,0.8)";
      ctx.shadowBlur = 12;
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.stroke();
    }
    ctx.restore();
  };

  // ---------------- input ----------------
  const getPos = (evt: Event): Vec => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    if ("touches" in evt && (evt as TouchEvent).touches[0]) {
      return { x: (evt as TouchEvent).touches[0].clientX - rect.left, y: (evt as TouchEvent).touches[0].clientY - rect.top };
    }
    const e = evt as MouseEvent;
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  const addTrailPoint = (x: number, y: number) => {
    const s = stateRef.current;
    const now = performance.now();
    s.trail.push({ x, y, t: now });
    s.trail = s.trail.filter((p) => now - p.t < 140);
  };

  const onDown = (evt: Event) => {
    const s = stateRef.current;
    if (!s.running) return;
    evt.preventDefault();
    s.pointerDown = true;
    const p = getPos(evt);
    s.lastPoint = p;
    addTrailPoint(p.x, p.y);
  };

  const onMove = (evt: Event) => {
    const s = stateRef.current;
    if (!s.running || !s.pointerDown) return;
    evt.preventDefault();
    const p = getPos(evt);
    addTrailPoint(p.x, p.y);
    if (s.lastPoint) {
      checkSlices(s.lastPoint.x, s.lastPoint.y, p.x, p.y);
    }
    s.lastPoint = p;
  };

  const onUp = () => {
    const s = stateRef.current;
    s.pointerDown = false;
    s.lastPoint = null;
  };

  // ---------------- main loop ----------------
  let W = 0;
  let H = 0;
  let DPR = 1;
  const ctxRef = useRef<CanvasRenderingContext2D | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext("2d")!;
    ctxRef.current = ctx;

    function resize() {
      DPR = Math.min(window.devicePixelRatio || 1, 2);
      W = window.innerWidth;
      H = window.innerHeight;
      canvas.width = W * DPR;
      canvas.height = H * DPR;
      canvas.style.width = W + "px";
      canvas.style.height = H + "px";
      ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
      ctx.imageSmoothingEnabled = false;

      const s = stateRef.current;
      if (s.fireflies.length === 0) {
        for (let i = 0; i < 35; i++) {
          s.fireflies.push({
            x: Math.random() * W,
            y: Math.random() * H,
            r: Math.random() * 1.6 + 0.4,
            vy: -(Math.random() * 0.25 + 0.05),
            vx: (Math.random() - 0.5) * 0.15,
            a: Math.random() * 0.5 + 0.2,
            hue: Math.random() < 0.5 ? "92,246,255" : "255,236,140",
            phase: Math.random() * Math.PI * 2,
          });
        }
      }
    }
    resize();
    window.addEventListener("resize", resize);

    canvas.addEventListener("mousedown", onDown);
    canvas.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    canvas.addEventListener("touchstart", onDown, { passive: false });
    canvas.addEventListener("touchmove", onMove, { passive: false });
    canvas.addEventListener("touchend", onUp);

    let rafId = 0;
    let lastTime = performance.now();
    function loop(now: number) {
      const s = stateRef.current;

      // dt is normalized so that dt === 1 at a reference rate of 60fps.
      // This makes every increment below represent "how much happened in
      // this slice of real time" instead of "how many frames passed" —
      // so the game runs at the same speed regardless of the device's
      // actual frame rate. Clamp to avoid huge jumps after a tab is
      // backgrounded or a device briefly stutters.
      const rawDt = (now - lastTime) / (1000 / 60);
      const dt = Math.max(0, Math.min(rawDt, 3));
      lastTime = now;

      s.frame++;
      s.grassOffset += 0.5 * dt;

      if (s.running) {
        s.elapsed += dt;
        s.spawnInterval = Math.max(18, 52 - Math.floor(s.elapsed / 200) * 4);
        s.spawnTimer += dt;
        if (s.spawnTimer > s.spawnInterval) {
          s.spawnTimer = 0;
          spawnObject();
          if (Math.random() < 0.18 && s.elapsed > 300) {
            setTimeout(() => {
              if (s.running) spawnObject();
            }, 120);
          }
        }

        updateObjects(dt);
        updateParticles(dt);
        updateShockwaves(dt);
      } else {
        updateParticles(dt);
        updateShockwaves(dt);
      }

      ctx.save();
      if (s.trauma > 0) {
        const shake = s.trauma * s.trauma;
        const dx = (Math.random() - 0.5) * 18 * shake;
        const dy = (Math.random() - 0.5) * 18 * shake;
        ctx.translate(dx, dy);
        s.trauma = Math.max(0, s.trauma - 0.06 * dt);
      }

      drawBackground(dt);
      drawShockwaves();
      drawObjects();
      drawParticles();
      drawTrail();

      ctx.restore();

      rafId = requestAnimationFrame(loop);
    }
    rafId = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
      canvas.removeEventListener("mousedown", onDown);
      canvas.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      canvas.removeEventListener("touchstart", onDown);
      canvas.removeEventListener("touchmove", onMove);
      canvas.removeEventListener("touchend", onUp);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // keyboard: Esc / P to pause
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" || e.key === "p" || e.key === "P") {
        if (phaseRef.current === "playing") {
          pauseGame();
        } else if (phaseRef.current === "paused" && !settingsOpen) {
          resumeGame();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settingsOpen]);

  const startGame = () => {
    audioRef.current?.init();
    audioRef.current?.resume();
    audioRef.current?.startMusic();
    resetGame();
    setScoreSaved(false);
    setSaveError(null);
    setLastSavedId(null);
    setPhase("playing");
    stateRef.current.running = true;
    playSfx("click");
  };

  const pauseGame = () => {
    stateRef.current.running = false;
    audioRef.current?.stopMusic();
    setPhase("paused");
    playSfx("click");
  };

  const resumeGame = () => {
    audioRef.current?.resume();
    audioRef.current?.startMusic();
    stateRef.current.running = true;
    setPhase("playing");
    playSfx("click");
  };

  const quitToMenu = () => {
    stateRef.current.running = false;
    audioRef.current?.stopMusic();
    setSettingsOpen(false);
    setShowLeaderboard(false);
    setPhase("start");
    playSfx("click");
  };

  const endGame = () => {
    const s = stateRef.current;
    s.running = false;
    audioRef.current?.stopMusic();
    const avg = s.reactionTimes.length
      ? Math.round(s.reactionTimes.reduce((a, b) => a + b, 0) / s.reactionTimes.length)
      : 0;
    const totalTrials = s.hits + s.misses + s.falseAlarms + s.correctInhibits;
    const correct = s.hits + s.correctInhibits;
    const acc = totalTrials ? Math.round((correct / totalTrials) * 100) : 0;

    setEndStats({
      score: s.score,
      avg,
      acc,
      bestCombo: s.bestCombo,
      title: s.lives <= 0 ? "INFESTED" : "RUN OVER",
    });
    setScoreSaved(false);
    setSaveError(null);
    setLastSavedId(null);
    setPhase("over");
  };

  const pixelBtn =
    "font-pixel text-xs sm:text-sm text-white px-8 py-4 rounded-md border-2 border-[#C6FF6B]/40 bg-[#2d5a3d] hover:bg-[#3a7a4d] active:scale-95 transition-all";
  const pixelBtnStyle = {
    boxShadow: "0 0 0 2px rgba(0,0,0,0.4) inset, 0 6px 20px rgba(45,90,61,0.6)",
  };
  const secondaryBtn =
    "font-pixel text-[10px] sm:text-xs text-amber-100/70 px-6 py-3 rounded-md border-2 border-amber-100/20 bg-black/30 hover:bg-black/50 active:scale-95 transition-all";

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#0a0d1c]">
      <canvas ref={canvasRef} className="pixel-canvas absolute inset-0 block touch-none" />

      {/* HUD */}
      {phase === "playing" && (
        <div className="absolute top-0 left-0 right-0 flex justify-between items-start p-4 sm:p-6 pointer-events-none z-10">
          <div className="flex flex-col gap-1">
            <span className="font-pixel text-[8px] sm:text-[10px] tracking-widest text-amber-100/60 uppercase">
              Score
            </span>
            <span className="font-pixel text-xl sm:text-2xl text-white drop-shadow-[0_0_8px_rgba(92,246,255,0.5)]">
              {score}
            </span>
          </div>
          <div className="flex flex-col items-center gap-1">
            <span className="font-pixel text-[8px] sm:text-[10px] tracking-widest text-amber-100/60 uppercase">
              Combo
            </span>
            <span className="font-pixel text-xl sm:text-2xl text-[#C6FF6B] drop-shadow-[0_0_10px_rgba(198,255,107,0.6)]">
              {combo}×
            </span>
          </div>
          <div className="flex flex-col items-end gap-2">
            <div className="flex flex-col items-end gap-1">
              <span className="font-pixel text-[8px] sm:text-[10px] tracking-widest text-amber-100/60 uppercase">
                Lives
              </span>
              <div className="flex gap-1.5">
                {[0, 1, 2].map((i) => (
                  <div
                    key={i}
                    className="w-3 h-3 sm:w-4 sm:h-4 transition-all duration-300"
                    style={{
                      background: i < lives ? "#ff2e7a" : "#333",
                      boxShadow: i < lives ? "0 0 6px rgba(255,46,122,0.8)" : "none",
                      opacity: i < lives ? 1 : 0.3,
                      clipPath:
                        "polygon(50% 100%, 0 35%, 0 15%, 25% 0, 50% 20%, 75% 0, 100% 15%, 100% 35%)",
                    }}
                  />
                ))}
              </div>
            </div>
            <button
              onClick={pauseGame}
              className="pointer-events-auto font-pixel text-[8px] sm:text-[10px] text-white px-3 py-2 rounded border-2 border-[#5CF6FF]/40 bg-[#1a3a4a] hover:bg-[#2a5a6a] active:scale-95 transition-all"
              style={{ boxShadow: "0 0 0 2px rgba(0,0,0,0.4) inset" }}
            >
              II
            </button>
          </div>
        </div>
      )}

      {/* Pause overlay */}
      {phase === "paused" && !settingsOpen && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center text-center gap-5 px-6 bg-black/55 backdrop-blur-[2px]">
          <h1
            className="font-pixel text-2xl sm:text-4xl text-white"
            style={{ textShadow: "0 0 20px rgba(92,246,255,0.4), 4px 4px 0 #2d5a3d" }}
          >
            PAUSED
          </h1>
          <div className="flex flex-col gap-3 w-full max-w-xs">
            <button onClick={resumeGame} className={pixelBtn} style={pixelBtnStyle}>
              RESUME
            </button>
            <button
              onClick={() => { setSettingsOpen(true); playSfx("click"); }}
              className={pixelBtn}
              style={pixelBtnStyle}
            >
              SETTINGS
            </button>
            <button onClick={quitToMenu} className={pixelBtn} style={pixelBtnStyle}>
              MAIN MENU
            </button>
          </div>
          <p className="font-term text-base text-amber-100/40 mt-2">
            Press Esc or P to resume
          </p>
        </div>
      )}

      {/* Settings overlay */}
      {settingsOpen && (
        <div className="absolute inset-0 z-30 flex flex-col items-center justify-center text-center gap-6 px-6 bg-black/65 backdrop-blur-[3px]">
          <h1
            className="font-pixel text-xl sm:text-2xl text-white"
            style={{ textShadow: "0 0 16px rgba(92,246,255,0.4), 3px 3px 0 #2d5a3d" }}
          >
            SETTINGS
          </h1>

          <div className="flex flex-col gap-6 w-full max-w-sm">
            <label className="flex items-center justify-between gap-4 cursor-pointer">
              <span className="font-pixel text-[10px] sm:text-xs text-amber-100/80 uppercase tracking-wider">
                Mute All
              </span>
              <button
                onClick={() => { updateSettings({ muted: !settings.muted }); playSfx("click"); }}
                className="relative w-14 h-7 rounded-full border-2 transition-all"
                style={{
                  background: settings.muted ? "#3a2a2a" : "#2d5a3d",
                  borderColor: settings.muted ? "#ff2e7a40" : "#C6FF6B40",
                }}
              >
                <div
                  className="absolute top-0.5 w-5 h-5 rounded-full bg-white transition-all"
                  style={{ left: settings.muted ? "calc(100% - 22px)" : "2px" }}
                />
              </button>
            </label>

            <div className="flex flex-col gap-2">
              <div className="flex justify-between items-center">
                <span className="font-pixel text-[10px] sm:text-xs text-amber-100/80 uppercase tracking-wider">
                  Music
                </span>
                <span className="font-pixel text-[10px] text-[#5CF6FF]">
                  {Math.round(settings.musicVolume * 100)}%
                </span>
              </div>
              <input
                type="range" min={0} max={1} step={0.05}
                value={settings.musicVolume}
                onChange={(e) => updateSettings({ musicVolume: parseFloat(e.target.value), muted: false })}
                className="w-full h-2 rounded-full appearance-none cursor-pointer accent-[#5CF6FF]"
                style={{ background: "#1a2a3a" }}
              />
            </div>

            <div className="flex flex-col gap-2">
              <div className="flex justify-between items-center">
                <span className="font-pixel text-[10px] sm:text-xs text-amber-100/80 uppercase tracking-wider">
                  Sound Effects
                </span>
                <span className="font-pixel text-[10px] text-[#5CF6FF]">
                  {Math.round(settings.sfxVolume * 100)}%
                </span>
              </div>
              <input
                type="range" min={0} max={1} step={0.05}
                value={settings.sfxVolume}
                onChange={(e) => { updateSettings({ sfxVolume: parseFloat(e.target.value), muted: false }); playSfx("slice"); }}
                className="w-full h-2 rounded-full appearance-none cursor-pointer accent-[#C6FF6B]"
                style={{ background: "#1a2a3a" }}
              />
            </div>
          </div>

          <button
            onClick={() => { setSettingsOpen(false); playSfx("click"); }}
            className={pixelBtn}
            style={pixelBtnStyle}
          >
            BACK
          </button>
        </div>
      )}

      {/* Start screen */}
      {phase === "start" && !settingsOpen && !showLeaderboard && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center text-center gap-5 px-6 bg-black/40 backdrop-blur-[2px]">
          <h1
            className="font-pixel text-2xl sm:text-4xl md:text-5xl text-white leading-tight"
            style={{ textShadow: "0 0 20px rgba(92,246,255,0.4), 4px 4px 0 #2d5a3d" }}
          >
            BLOOM<br />OR BUG
          </h1>
          <p className="font-term text-xl sm:text-2xl text-amber-100/80 max-w-md leading-relaxed">
            Slice the <span className="text-[#ff9fcb]">blossoms</span> the instant they bloom.
            Let the <span className="text-[#9ACD4E]">aphids</span> crawl past untouched.
          </p>
          <div className="flex gap-8 my-2">
            <div className="flex flex-col items-center gap-2">
              <div
                className="w-10 h-10 rounded-full"
                style={{
                  background: "radial-gradient(circle at 50% 50%, #fffdf5 0 18%, #ff9fcb 20% 48%, transparent 50%), radial-gradient(circle at 35% 30%, #ff9fcb, #d14e8c 60%, #a82c68)",
                  boxShadow: "0 0 18px rgba(255,150,200,0.55)",
                }}
              />
              <span className="font-pixel text-[8px] text-amber-100/60">SLICE</span>
            </div>
            <div className="flex flex-col items-center gap-2">
              <div
                className="w-10 h-10 rounded-full"
                style={{
                  background: "radial-gradient(circle at 40% 32%, #b7de6b, #7fae3c 55%, #4c7420)",
                  boxShadow: "0 0 16px rgba(140,200,60,0.4)",
                }}
              />
              <span className="font-pixel text-[8px] text-amber-100/60">AVOID</span>
            </div>
          </div>
          {playerBest > 0 && (
            <div className="font-pixel text-[10px] text-[#C6FF6B]/80">
              BEST: {playerBest} &nbsp;|&nbsp; GAMES: {totalGames}
            </div>
          )}
          <div className="flex flex-col gap-3 items-center">
            <button onClick={startGame} className={pixelBtn} style={pixelBtnStyle}>
              START
            </button>
            <div className="flex gap-3">
              <button
                onClick={openLeaderboard}
                className={secondaryBtn}
              >
                LEADERBOARD
              </button>
              <button
                onClick={() => { audioRef.current?.init(); audioRef.current?.resume(); setSettingsOpen(true); playSfx("click"); }}
                className={secondaryBtn}
              >
                SETTINGS
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Leaderboard overlay */}
      {showLeaderboard && (
        <div className="absolute inset-0 z-30 flex flex-col items-center justify-center text-center gap-4 px-6 bg-black/70 backdrop-blur-[3px]">
          <h1
            className="font-pixel text-xl sm:text-2xl text-white"
            style={{ textShadow: "0 0 16px rgba(198,255,107,0.4), 3px 3px 0 #2d5a3d" }}
          >
            LEADERBOARD
          </h1>
          {!loadingLeaderboard && !leaderboardOnline && (
            <p className="font-term text-base text-amber-100/50 max-w-md">
              Online leaderboard unavailable, showing scores saved on this device.
            </p>
          )}
          <div className="w-full max-w-md max-h-[60vh] overflow-y-auto">
            {loadingLeaderboard ? (
              <p className="font-pixel text-[10px] text-amber-100/60 py-8">LOADING...</p>
            ) : leaderboard.length === 0 ? (
              <p className="font-pixel text-[10px] text-amber-100/60 py-8">
                No scores yet. Be the first!
              </p>
            ) : (
              <div className="flex flex-col gap-1">
                <div className="flex font-pixel text-[8px] text-amber-100/50 uppercase tracking-wider px-3 py-2 border-b border-amber-100/10">
                  <span className="w-8 text-left">#</span>
                  <span className="flex-1 text-left">Name</span>
                  <span className="w-16 text-right">Score</span>
                  <span className="w-12 text-right">Combo</span>
                  <span className="w-12 text-right">Acc</span>
                </div>
                {leaderboard.map((entry, i) => (
                  <div
                    key={entry.id}
                    className="flex font-pixel text-[10px] sm:text-xs px-3 py-2.5 rounded transition-colors"
                    style={{
                      outline: entry.id === lastSavedId ? "2px solid rgba(92,246,255,0.6)" : undefined,
                      background: i === 0 ? "rgba(255,215,0,0.08)" : i < 3 ? "rgba(198,255,107,0.05)" : "transparent",
                      color: i === 0 ? "#ffd700" : i < 3 ? "#C6FF6B" : "rgba(255,255,255,0.8)",
                    }}
                  >
                    <span className="w-8 text-left">{i + 1}</span>
                    <span className="flex-1 text-left truncate">
                      {entry.player_name}
                    </span>
                    <span className="w-16 text-right">{entry.score}</span>
                    <span className="w-12 text-right">{entry.best_combo}×</span>
                    <span className="w-12 text-right">{entry.accuracy_pct}%</span>
                  </div>
                ))}
              </div>
            )}
          </div>
          <button
            onClick={() => { setShowLeaderboard(false); playSfx("click"); }}
            className={pixelBtn}
            style={pixelBtnStyle}
          >
            BACK
          </button>
        </div>
      )}

      {/* End screen with score saving */}
      {phase === "over" && !settingsOpen && !showLeaderboard && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center text-center gap-4 px-6 bg-black/50 backdrop-blur-[2px]">
          <h1
            className="font-pixel text-2xl sm:text-4xl text-white"
            style={{ textShadow: "0 0 20px rgba(255,46,122,0.4), 4px 4px 0 #5a2d2d" }}
          >
            {endStats.title}
          </h1>
          <div className="grid grid-cols-2 gap-x-8 gap-y-3 my-2">
            <div className="text-left">
              <div className="font-pixel text-lg sm:text-xl text-[#5CF6FF]">{endStats.score}</div>
              <div className="font-pixel text-[8px] text-amber-100/60 uppercase tracking-wider">Score</div>
            </div>
            <div className="text-left">
              <div className="font-pixel text-lg sm:text-xl text-[#5CF6FF]">{endStats.avg}ms</div>
              <div className="font-pixel text-[8px] text-amber-100/60 uppercase tracking-wider">Avg Reaction</div>
            </div>
            <div className="text-left">
              <div className="font-pixel text-lg sm:text-xl text-[#5CF6FF]">{endStats.acc}%</div>
              <div className="font-pixel text-[8px] text-amber-100/60 uppercase tracking-wider">Accuracy</div>
            </div>
            <div className="text-left">
              <div className="font-pixel text-lg sm:text-xl text-[#5CF6FF]">{endStats.bestCombo}</div>
              <div className="font-pixel text-[8px] text-amber-100/60 uppercase tracking-wider">Best Combo</div>
            </div>
          </div>

          {/* Score saving section */}
          {!scoreSaved ? (
            <div className="flex flex-col gap-3 items-center w-full max-w-xs">
              <div className="flex flex-col gap-2 w-full">
                <span className="font-pixel text-[10px] text-amber-100/70 uppercase tracking-wider">
                  Save Your Score
                </span>
                <input
                  type="text"
                  value={playerName}
                  onChange={(e) => setPlayerName(e.target.value.slice(0, 12))}
                  autoFocus
                  placeholder="Enter name..."
                  maxLength={12}
                  className="w-full px-4 py-3 rounded-md bg-[#1a2a3a] border-2 border-[#5CF6FF]/30 text-white font-pixel text-xs sm:text-sm text-center placeholder-amber-100/30 focus:outline-none focus:border-[#5CF6FF]/60 transition-colors"
                  onKeyDown={(e) => {
                    if (e.key === "Enter") saveScore();
                  }}
                />
              </div>
              <div className="flex gap-3">
                <button
                  onClick={saveScore}
                  disabled={saving}
                  className={`${pixelBtn} disabled:opacity-60`}
                  style={pixelBtnStyle}
                >
                  {saving ? "SAVING..." : "SAVE"}
                </button>
                <button
                  onClick={openLeaderboard}
                  className={secondaryBtn}
                >
                  RANKINGS
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-3 items-center">
              <p className="font-pixel text-[10px] text-[#C6FF6B]">
                {savedOnline ? `SAVED AS ${playerName}!` : `SAVED ON THIS DEVICE AS ${playerName}`}
              </p>
              {saveError && (
                <p className="font-term text-base text-amber-100/50 max-w-xs">
                  Couldn't reach the online leaderboard, so your score was kept on this device. It
                  will be uploaded the next time the leaderboard loads.
                </p>
              )}
              <div className="flex gap-3">
                <button onClick={startGame} className={pixelBtn} style={pixelBtnStyle}>
                  RETRY
                </button>
                <button
                  onClick={openLeaderboard}
                  className={secondaryBtn}
                >
                  RANKINGS
                </button>
              </div>
            </div>
          )}
          <button onClick={quitToMenu} className={secondaryBtn}>
            MAIN MENU
          </button>
        </div>
      )}
    </div>
  );
}
