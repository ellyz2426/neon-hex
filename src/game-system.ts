import {
  createSystem,
  Entity,
  Mesh,
  CylinderGeometry,
  MeshStandardMaterial,
  Color,
  Group,
  EdgesGeometry,
  LineSegments,
  LineBasicMaterial,
  RayInteractable,
  Hovered,
  Pressed,
  InputComponent,
  SphereGeometry,
  TorusGeometry,
  BoxGeometry,
} from '@iwsdk/core';

// === Types ===
export type Player = 0 | 1 | 2;
export type GameMode = 'classic' | 'speed' | 'zen' | 'challenge' | 'twoplayer';
export type Difficulty = 'easy' | 'medium' | 'hard';
export type ColorScheme = 'cyan' | 'green' | 'pink' | 'gold';

export interface HexCell {
  q: number;
  r: number;
  owner: Player;
  mesh: Mesh;
  edges: LineSegments;
  entity: Entity;
  group: Group;
  stoneMesh: Mesh | null;
  hovered: boolean;
}

export interface GameStats {
  gamesPlayed: number;
  wins: number;
  losses: number;
  winStreak: number;
  bestStreak: number;
  totalMoves: number;
  fastestWin: number;
  bySize: Record<string, { played: number; won: number }>;
  byDifficulty: Record<string, { played: number; won: number }>;
}

export const COLOR_SCHEMES: Record<ColorScheme, { p1: string; p2: string; accent: string; bg: string }> = {
  cyan: { p1: '#00ffff', p2: '#ff00ff', accent: '#00ffff', bg: '#001122' },
  green: { p1: '#00ff88', p2: '#ff4444', accent: '#00ff88', bg: '#001108' },
  pink: { p1: '#ff66cc', p2: '#66ccff', accent: '#ff66cc', bg: '#110022' },
  gold: { p1: '#ffcc00', p2: '#00ccff', accent: '#ffcc00', bg: '#111100' },
};

export const ACHIEVEMENTS = [
  { id: 'first_win', name: 'First Victory', desc: 'Win your first game' },
  { id: 'win_7x7', name: 'Small Board Master', desc: 'Win on a 7x7 board' },
  { id: 'win_9x9', name: 'Standard Strategist', desc: 'Win on a 9x9 board' },
  { id: 'win_11x11', name: 'Grand Master', desc: 'Win on an 11x11 board' },
  { id: 'win_easy', name: 'Warm Up', desc: 'Win on Easy difficulty' },
  { id: 'win_medium', name: 'Challenger', desc: 'Win on Medium difficulty' },
  { id: 'win_hard', name: 'Hex Expert', desc: 'Win on Hard difficulty' },
  { id: 'win_streak_3', name: 'Hat Trick', desc: 'Win 3 games in a row' },
  { id: 'win_streak_5', name: 'Unstoppable', desc: 'Win 5 games in a row' },
  { id: 'win_streak_10', name: 'Legendary', desc: 'Win 10 games in a row' },
  { id: 'speed_win', name: 'Speed Demon', desc: 'Win a Speed mode game' },
  { id: 'fast_win', name: 'Lightning Strike', desc: 'Win in under 60 seconds' },
  { id: 'challenge_win', name: 'Comeback Kid', desc: 'Win a Challenge game' },
  { id: 'play_10', name: 'Dedicated', desc: 'Play 10 games' },
  { id: 'play_25', name: 'Veteran', desc: 'Play 25 games' },
  { id: 'play_50', name: 'Obsessed', desc: 'Play 50 games' },
  { id: 'center_first', name: 'Center Control', desc: 'Place first move on center' },
  { id: 'bridge_win', name: 'Bridge Builder', desc: 'Win with a bridge connection' },
  { id: 'minimal_win', name: 'Efficient Path', desc: 'Win with minimum moves' },
  { id: 'all_sizes', name: 'Well Rounded', desc: 'Win on all 3 board sizes' },
];

const HEX_DIRS: [number, number][] = [
  [1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, 1],
];

export class GameSystem extends createSystem({
  interactables: { required: [RayInteractable] },
}) {
  boardSize = 9;
  board: Player[][] = [];
  cells: HexCell[][] = [];
  currentPlayer: Player = 1;
  gameMode: GameMode = 'classic';
  difficulty: Difficulty = 'medium';
  colorScheme: ColorScheme = 'cyan';
  isGameOver = false;
  winner: Player = 0;
  moveHistory: { q: number; r: number; player: Player }[] = [];
  boardGroup!: Group;
  cursorQ = 0;
  cursorR = 0;
  cursorMesh: Mesh | null = null;
  isAIThinking = false;
  aiThinkTimer = 0;
  aiMoveQ = -1;
  aiMoveR = -1;
  p1Time = 90;
  p2Time = 90;
  gameStartTime = 0;
  gameElapsed = 0;
  moveCount = 0;
  soundMuted = false;
  stats: GameStats = this.loadStats();
  unlockedAchievements: Set<string> = new Set(this.loadAchievements());
  pendingAchievement = '';
  hexSize = 0.25;

  // Game history (last N results)
  gameHistory: { won: boolean; diff: string; size: number; mode: string; time: number; moves: number }[] = [];

  // Input debounce
  private kdb = 0;

  // Hover state for ray interaction
  private hoveredCell: HexCell | null = null;

  // Pressed debounce
  private pressDebounce = 0;

  // Swap rule (pie rule)
  swapAvailable = false;
  swapUsed = false;

  // Coordinate labels
  private labelMeshes: Mesh[] = [];

  // Win path sequential reveal
  private winPathCells: { q: number; r: number }[] = [];
  private winRevealIdx = 0;
  private winRevealTimer = 0;
  private winRevealing = false;

  // Last move indicator
  private lastMoveMesh: Mesh | null = null;
  private lastMoveQ = -1;
  private lastMoveR = -1;

  // Board rotation
  private boardRotY = 0;
  private targetRotY = 0;
  private rotDebounce = 0;

  // Callbacks
  onStateChange: (() => void) | null = null;
  onAchievement: ((id: string) => void) | null = null;
  onPlaySound: ((sound: string) => void) | null = null;
  onWinPath: ((path: { q: number; r: number }[]) => void) | null = null;
  onPlaceEffect: ((x: number, y: number, z: number, color: string) => void) | null = null;
  onCameraAdjust: ((size: number) => void) | null = null;
  onConnectionsChanged: (() => void) | null = null;
  onThreatPathChanged: (() => void) | null = null;
  // Screen state (set by UI system)
  screenState: string = 'menu';

  // Move number markers
  private moveNumberMeshes: Mesh[] = [];
  showMoveNumbers = true;

  // Camera zoom
  private zoomLevel = 1.0;
  private targetZoom = 1.0;
  private zoomDb = 0;

  // Ghost stone preview
  private ghostMesh: Mesh | null = null;
  private ghostQ = -1;
  private ghostR = -1;

  // Speed timer warning
  private timerWarningPlayed = false;
  private timerCriticalPlayed = false;

  // Territory overlay
  showTerritory = false;
  private territoryDb = 0;

  // Last move strength (Dijkstra delta, reported to UI)
  lastMoveStrength = 0;

  // Last move marker
  private lastMoveRing: Mesh | null = null;

  init() {
    this.boardGroup = new Group();
    this.boardGroup.position.set(0, 0.85, -1.6);
    this.boardGroup.rotation.x = -Math.PI * 0.35;
    this.world.scene.add(this.boardGroup);
    // Load game history from localStorage
    this.gameHistory = this.loadHistory();
  }

  getBoardGroup(): Group { return this.boardGroup; }

  hexToWorld(q: number, r: number): [number, number, number] {
    const s = this.hexSize;
    const x = s * (Math.sqrt(3) * q + Math.sqrt(3) / 2 * r);
    const z = s * (1.5 * r);
    const cq = (this.boardSize - 1) / 2;
    const cr = (this.boardSize - 1) / 2;
    const cx = s * (Math.sqrt(3) * cq + Math.sqrt(3) / 2 * cr);
    const cz = s * (1.5 * cr);
    return [x - cx, 0, z - cz];
  }

  createBoard() {
    // Clear existing board
    while (this.boardGroup.children.length > 0) {
      this.boardGroup.remove(this.boardGroup.children[0]);
    }
    this.cells = [];

    const N = this.boardSize;
    this.board = [];
    this.cells = [];
    const colors = COLOR_SCHEMES[this.colorScheme];

    for (let r = 0; r < N; r++) {
      this.board[r] = [];
      this.cells[r] = [];
      for (let q = 0; q < N; q++) {
        this.board[r][q] = 0;
        const [x, y, z] = this.hexToWorld(q, r);

        // Group for this cell
        const cellGroup = new Group();
        cellGroup.position.set(x, y, z);
        this.boardGroup.add(cellGroup);

        // Hex tile mesh
        const geo = new CylinderGeometry(this.hexSize * 0.92, this.hexSize * 0.92, 0.06, 6);
        const mat = new MeshStandardMaterial({
          color: new Color('#0a0a14'),
          emissive: new Color('#050510'),
          emissiveIntensity: 0.3,
          metalness: 0.3,
          roughness: 0.7,
        });
        const mesh = new Mesh(geo, mat);
        mesh.rotation.y = Math.PI / 6;
        cellGroup.add(mesh);

        // Edge outline
        const edgeGeo = new EdgesGeometry(geo);
        const edgeMat = new LineBasicMaterial({
          color: new Color('#224466'),
          transparent: true,
          opacity: 0.5,
        });
        const edges = new LineSegments(edgeGeo, edgeMat);
        edges.rotation.y = Math.PI / 6;
        cellGroup.add(edges);

        // Interaction mesh (slightly larger, invisible)
        const hitGeo = new CylinderGeometry(this.hexSize * 0.88, this.hexSize * 0.88, 0.1, 6);
        const hitMat = new MeshStandardMaterial({ visible: false });
        const hitMesh = new Mesh(hitGeo, hitMat);
        hitMesh.rotation.y = Math.PI / 6;
        hitMesh.position.y = 0.02;
        cellGroup.add(hitMesh);

        // Create entity for ray interaction
        const entity = this.world.createTransformEntity(cellGroup);
        entity.addComponent(RayInteractable);

        // Store cell coordinates on group for ray-click lookup
        (cellGroup as any)._hexQ = q;
        (cellGroup as any)._hexR = r;

        this.cells[r][q] = { q, r, owner: 0, mesh, edges, entity, group: cellGroup, stoneMesh: null, hovered: false };
      }
    }

    this.createEdgeIndicators(colors);
    this.createCoordinateLabels(colors);

    // Notify camera adjustment based on board size
    this.onCameraAdjust?.(N);

    // Cursor — glowing torus ring
    if (this.cursorMesh) {
      this.boardGroup.remove(this.cursorMesh);
    }
    const cursorGeo = new TorusGeometry(this.hexSize * 0.78, 0.018, 8, 24);
    const cursorMat = new MeshStandardMaterial({
      color: new Color(colors.p1),
      emissive: new Color(colors.p1),
      emissiveIntensity: 0.8,
      transparent: true,
      opacity: 0.5,
    });
    this.cursorMesh = new Mesh(cursorGeo, cursorMat);
    this.cursorMesh.rotation.x = -Math.PI / 2;
    this.boardGroup.add(this.cursorMesh);

    // Last move indicator ring
    if (this.lastMoveMesh) {
      this.boardGroup.remove(this.lastMoveMesh);
    }
    const ringGeo = new TorusGeometry(this.hexSize * 0.72, 0.012, 8, 24);
    const ringMat = new MeshStandardMaterial({
      color: new Color('#ffffff'),
      emissive: new Color('#ffffff'),
      emissiveIntensity: 1.0,
      transparent: true,
      opacity: 0.0,
    });
    this.lastMoveMesh = new Mesh(ringGeo, ringMat);
    this.lastMoveMesh.rotation.x = -Math.PI / 2;
    this.boardGroup.add(this.lastMoveMesh);
    this.lastMoveQ = -1;
    this.lastMoveR = -1;

    this.cursorQ = Math.floor(N / 2);
    this.cursorR = Math.floor(N / 2);
    this.updateCursorPosition();

    // Ghost stone (semi-transparent preview)
    if (this.ghostMesh) {
      this.boardGroup.remove(this.ghostMesh);
    }
    const ghostGeo = new CylinderGeometry(this.hexSize * 0.65, this.hexSize * 0.65, 0.12, 16);
    const ghostMat = new MeshStandardMaterial({
      color: new Color(colors.p1),
      emissive: new Color(colors.p1),
      emissiveIntensity: 0.3,
      transparent: true,
      opacity: 0.0,
      metalness: 0.6,
      roughness: 0.3,
    });
    this.ghostMesh = new Mesh(ghostGeo, ghostMat);
    this.ghostMesh.position.y = -50;
    this.boardGroup.add(this.ghostMesh);
    this.ghostQ = -1;
    this.ghostR = -1;
  }

  // Edge border meshes for proximity glow
  private edgeBarsP1: Mesh[] = [];
  private edgeBarsP2: Mesh[] = [];

  createEdgeIndicators(colors: { p1: string; p2: string }) {
    const N = this.boardSize;
    this.edgeBarsP1 = [];
    this.edgeBarsP2 = [];

    // P1 left/right edges — elongated bars along the left and right columns
    for (let r = 0; r < N; r++) {
      for (const qOff of [-0.75, N - 0.25]) {
        const [lx, ly, lz] = this.hexToWorld(qOff, r);
        const barGeo = new BoxGeometry(0.04, 0.03, this.hexSize * 1.3, 1, 1, 1);
        const barMat = new MeshStandardMaterial({
          color: new Color(colors.p1),
          emissive: new Color(colors.p1),
          emissiveIntensity: 0.6,
          transparent: true,
          opacity: 0.7,
        });
        const bar = new Mesh(barGeo, barMat);
        bar.position.set(lx, ly, lz);
        this.boardGroup.add(bar);
        this.edgeBarsP1.push(bar);
      }
    }
    // P2 top/bottom edges — elongated bars along the top and bottom rows
    for (let q = 0; q < N; q++) {
      for (const rOff of [-0.75, N - 0.25]) {
        const [tx, ty, tz] = this.hexToWorld(q, rOff);
        const barGeo = new BoxGeometry(this.hexSize * 1.3, 0.03, 0.04, 1, 1, 1);
        const barMat = new MeshStandardMaterial({
          color: new Color(colors.p2),
          emissive: new Color(colors.p2),
          emissiveIntensity: 0.6,
          transparent: true,
          opacity: 0.7,
        });
        const bar = new Mesh(barGeo, barMat);
        bar.position.set(tx, ty, tz);
        this.boardGroup.add(bar);
        this.edgeBarsP2.push(bar);
      }
    }
  }

  createCoordinateLabels(colors: { p1: string; p2: string }) {
    // Clear existing labels
    for (const m of this.labelMeshes) {
      m.parent?.remove(m);
    }
    this.labelMeshes = [];

    const N = this.boardSize;
    const dotSize = this.hexSize * 0.06;

    // Column labels (left side — letters A-K)
    for (let q = 0; q < N; q++) {
      const [x, , z] = this.hexToWorld(q, -1.2);
      const geo = new SphereGeometry(dotSize, 6, 6);
      const mat = new MeshStandardMaterial({
        color: new Color(colors.p2),
        emissive: new Color(colors.p2),
        emissiveIntensity: 0.6,
        transparent: true,
        opacity: 0.7,
      });
      const dot = new Mesh(geo, mat);
      dot.position.set(x, 0, z);
      this.boardGroup.add(dot);
      this.labelMeshes.push(dot);
    }

    // Row labels (left side — numbers 1-11)
    for (let r = 0; r < N; r++) {
      const [x, , z] = this.hexToWorld(-1.2, r);
      const geo = new SphereGeometry(dotSize, 6, 6);
      const mat = new MeshStandardMaterial({
        color: new Color(colors.p1),
        emissive: new Color(colors.p1),
        emissiveIntensity: 0.6,
        transparent: true,
        opacity: 0.7,
      });
      const dot = new Mesh(geo, mat);
      dot.position.set(x, 0, z);
      this.boardGroup.add(dot);
      this.labelMeshes.push(dot);
    }
  }

  updateCursorPosition() {
    if (!this.cursorMesh) return;
    const [x, y, z] = this.hexToWorld(this.cursorQ, this.cursorR);
    this.cursorMesh.position.set(x, y + 0.04, z);
    const colors = COLOR_SCHEMES[this.colorScheme];
    const c = this.currentPlayer === 1 ? colors.p1 : colors.p2;
    (this.cursorMesh.material as MeshStandardMaterial).color.set(c);
    (this.cursorMesh.material as MeshStandardMaterial).emissive.set(c);
  }

  updateLastMoveIndicator(color: string) {
    if (!this.lastMoveMesh || this.lastMoveQ < 0 || this.lastMoveR < 0) return;
    const [x, , z] = this.hexToWorld(this.lastMoveQ, this.lastMoveR);
    this.lastMoveMesh.position.set(x, 0.14, z);
    (this.lastMoveMesh.material as MeshStandardMaterial).color.set(color);
    (this.lastMoveMesh.material as MeshStandardMaterial).emissive.set(color);
    (this.lastMoveMesh.material as MeshStandardMaterial).opacity = 0.9;
  }

  startGame(mode: GameMode, size: number, diff: Difficulty) {
    this.gameMode = mode;
    this.boardSize = size;
    this.difficulty = diff;
    this.currentPlayer = 1;
    this.isGameOver = false;
    this.winner = 0;
    this.moveHistory = [];
    this.moveCount = 0;
    this.p1Time = size === 7 ? 60 : size === 9 ? 90 : 120; // Scale timer with board size
    this.p2Time = this.p1Time;
    this.gameStartTime = Date.now();
    this.gameElapsed = 0;
    this.isAIThinking = false;
    this.pendingAchievement = '';
    this.hoveredCell = null;
    this.swapAvailable = false;
    this.swapUsed = false;
    this.winRevealing = false;
    this.winPathCells = [];
    this.winRevealIdx = 0;
    this.targetRotY = 0;
    this.boardRotY = 0;
    this.timerWarningPlayed = false;
    this.timerCriticalPlayed = false;
    this.zoomLevel = 1.0;
    this.targetZoom = 1.0;
    // Scale hex size based on board size for readability
    this.hexSize = size === 7 ? 0.30 : size === 9 ? 0.25 : 0.20;
    this.clearMoveNumberMarkers();
    this.createBoard();
    if (mode === 'challenge') this.placeChallengeStonesForAI();
    this.onStateChange?.();
  }

  placeChallengeStonesForAI() {
    const N = this.boardSize;
    const count = N <= 7 ? 2 : N <= 9 ? 3 : 4;
    let placed = 0;
    const center = Math.floor(N / 2);
    const candidates: [number, number][] = [];
    for (let r = 0; r < N; r++) {
      for (let q = 0; q < N; q++) {
        if (q === center && r === center) continue;
        if (Math.abs(q - center) + Math.abs(r - center) <= 2) candidates.push([q, r]);
      }
    }
    for (let i = candidates.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
    }
    for (const [q, r] of candidates) {
      if (placed >= count) break;
      this.board[r][q] = 2;
      this.cells[r][q].owner = 2;
      this.placeStoneVisual(q, r, 2);
      placed++;
    }
  }

  placeStoneVisual(q: number, r: number, player: Player) {
    const cell = this.cells[r]?.[q];
    if (!cell) return;
    const colors = COLOR_SCHEMES[this.colorScheme];
    const c = player === 1 ? colors.p1 : colors.p2;

    if (cell.stoneMesh) cell.group.remove(cell.stoneMesh);

    const geo = new CylinderGeometry(this.hexSize * 0.65, this.hexSize * 0.65, 0.12, 16);
    const mat = new MeshStandardMaterial({
      color: new Color(c), emissive: new Color(c), emissiveIntensity: 0.5,
      metalness: 0.6, roughness: 0.3,
    });
    const stone = new Mesh(geo, mat);
    stone.position.y = 0.06;
    // Animate scale-up
    stone.scale.set(0.01, 0.01, 0.01);
    (stone as any)._animT = 0;
    (stone as any)._animating = true;
    cell.group.add(stone);
    cell.stoneMesh = stone;

    (cell.mesh.material as MeshStandardMaterial).emissive.set(c);
    (cell.mesh.material as MeshStandardMaterial).emissiveIntensity = 0.15;
    (cell.edges.material as LineBasicMaterial).color.set(c);
    (cell.edges.material as LineBasicMaterial).opacity = 0.8;

    // Last-move ring marker
    if (this.lastMoveRing) {
      this.lastMoveRing.parent?.remove(this.lastMoveRing);
      this.lastMoveRing = null;
    }
    const ringGeo = new CylinderGeometry(this.hexSize * 0.8, this.hexSize * 0.8, 0.005, 24);
    const ringMat = new MeshStandardMaterial({
      color: new Color('#ffffff'),
      emissive: new Color('#ffffff'),
      emissiveIntensity: 0.8,
      transparent: true,
      opacity: 0.6,
    });
    const ring = new Mesh(ringGeo, ringMat);
    ring.position.y = 0.13;
    cell.group.add(ring);
    this.lastMoveRing = ring;

    // Fire placement effect
    const worldPos = this.boardGroup.localToWorld(cell.group.position.clone());
    this.onPlaceEffect?.(worldPos.x, worldPos.y, worldPos.z, c);

    // Update last move indicator
    this.lastMoveQ = q;
    this.lastMoveR = r;
    this.updateLastMoveIndicator(c);

    // Add move number marker
    this.addMoveNumberMarker(q, r, this.moveHistory.length);
  }

  private setHover(q: number, r: number) {
    if (this.hoveredCell && (this.hoveredCell.q !== q || this.hoveredCell.r !== r)) {
      this.clearHover();
    }
    const cell = this.cells[r]?.[q];
    if (!cell || cell.owner !== 0 || cell.hovered) return;
    cell.hovered = true;
    this.hoveredCell = cell;
    const colors = COLOR_SCHEMES[this.colorScheme];
    const c = this.currentPlayer === 1 ? colors.p1 : colors.p2;
    (cell.mesh.material as MeshStandardMaterial).emissive.set(c);
    (cell.mesh.material as MeshStandardMaterial).emissiveIntensity = 0.12;
    (cell.edges.material as LineBasicMaterial).color.set(c);
    (cell.edges.material as LineBasicMaterial).opacity = 0.7;

    // Show ghost stone preview
    this.showGhost(q, r);
  }

  private clearHover() {
    if (!this.hoveredCell) return;
    const cell = this.hoveredCell;
    if (cell.owner === 0) {
      (cell.mesh.material as MeshStandardMaterial).emissive.set('#050510');
      (cell.mesh.material as MeshStandardMaterial).emissiveIntensity = 0.3;
      (cell.edges.material as LineBasicMaterial).color.set('#224466');
      (cell.edges.material as LineBasicMaterial).opacity = 0.5;
    }
    cell.hovered = false;
    this.hoveredCell = null;
    this.hideGhost();
  }

  private showGhost(q: number, r: number) {
    if (!this.ghostMesh) return;
    if (this.ghostQ === q && this.ghostR === r) return;
    this.ghostQ = q;
    this.ghostR = r;
    const [x, y, z] = this.hexToWorld(q, r);
    this.ghostMesh.position.set(x, y + 0.06, z);
    const colors = COLOR_SCHEMES[this.colorScheme];
    const c = this.currentPlayer === 1 ? colors.p1 : colors.p2;
    (this.ghostMesh.material as MeshStandardMaterial).color.set(c);
    (this.ghostMesh.material as MeshStandardMaterial).emissive.set(c);
    (this.ghostMesh.material as MeshStandardMaterial).opacity = 0.25;
  }

  private hideGhost() {
    if (!this.ghostMesh) return;
    this.ghostQ = -1;
    this.ghostR = -1;
    (this.ghostMesh.material as MeshStandardMaterial).opacity = 0.0;
    this.ghostMesh.position.y = -50;
  }

  // Adjacent cell glow: empty cells next to placed stones get a faint glow
  updateAdjacentGlow() {
    const N = this.boardSize;
    const colors = COLOR_SCHEMES[this.colorScheme];
    for (let r = 0; r < N; r++) {
      for (let q = 0; q < N; q++) {
        const cell = this.cells[r]?.[q];
        if (!cell || cell.owner !== 0) continue;
        // Check if any neighbor has a stone
        let nearP1 = false, nearP2 = false;
        for (const [dq, dr] of HEX_DIRS) {
          const nq = q + dq, nr = r + dr;
          if (nq >= 0 && nq < N && nr >= 0 && nr < N) {
            if (this.board[nr][nq] === 1) nearP1 = true;
            if (this.board[nr][nq] === 2) nearP2 = true;
          }
        }
        if (nearP1 || nearP2) {
          const glowColor = nearP1 && nearP2 ? '#444466' : nearP1 ? colors.p1 : colors.p2;
          (cell.mesh.material as MeshStandardMaterial).emissive.set(glowColor);
          (cell.mesh.material as MeshStandardMaterial).emissiveIntensity = 0.06;
          (cell.edges.material as LineBasicMaterial).color.set(glowColor);
          (cell.edges.material as LineBasicMaterial).opacity = 0.55;
        } else if (!cell.hovered) {
          (cell.mesh.material as MeshStandardMaterial).emissive.set('#050510');
          (cell.mesh.material as MeshStandardMaterial).emissiveIntensity = 0.3;
          (cell.edges.material as LineBasicMaterial).color.set('#224466');
          (cell.edges.material as LineBasicMaterial).opacity = 0.5;
        }
      }
    }
  }

  makeMove(q: number, r: number): boolean {
    if (this.isGameOver || q < 0 || q >= this.boardSize || r < 0 || r >= this.boardSize) return false;
    if (this.board[r][q] !== 0 || this.isAIThinking) return false;

    // Clear hover on the cell we're placing on
    if (this.hoveredCell && this.hoveredCell.q === q && this.hoveredCell.r === r) {
      this.hoveredCell.hovered = false;
      this.hoveredCell = null;
    }

    const player = this.currentPlayer;
    this.board[r][q] = player;
    this.cells[r][q].owner = player;
    this.moveHistory.push({ q, r, player });
    this.moveCount++;
    this.placeStoneVisual(q, r, player);
    this.onPlaySound?.('place');
    this.hideGhost();
    this.onConnectionsChanged?.();
    this.onThreatPathChanged?.();
    this.updateAdjacentGlow();

    // Compute move strength (how much this shortened player's path)
    if (player === 1) {
      const pathNow = this.shortestPathCost(1);
      // Temporarily undo the move to measure before
      this.board[r][q] = 0;
      const pathBefore = this.shortestPathCost(1);
      this.board[r][q] = player;
      this.lastMoveStrength = pathBefore - pathNow;
    }

    if (this.moveHistory.length === 1) {
      const center = Math.floor(this.boardSize / 2);
      if (q === center && r === center) this.checkAchievement('center_first');
      // Enable swap rule for classic/speed modes after first move
      if (this.gameMode === 'classic' || this.gameMode === 'speed') {
        this.swapAvailable = true;
      }
    }

    const winPath = this.checkWin(player);
    if (winPath) {
      this.isGameOver = true;
      this.winner = player;
      this.gameElapsed = (Date.now() - this.gameStartTime) / 1000;
      // Start sequential win path reveal
      this.winPathCells = winPath;
      this.winRevealIdx = 0;
      this.winRevealTimer = 0;
      this.winRevealing = true;
      this.onWinPath?.(winPath);
      if (player === 1) { this.onPlaySound?.('win'); this.updateStatsOnWin(); }
      else { this.onPlaySound?.('lose'); this.updateStatsOnLoss(); }
      this.onStateChange?.();
      return true;
    }

    this.currentPlayer = this.currentPlayer === 1 ? 2 : 1;
    this.updateCursorPosition();

    // After first move, AI might swap in classic/speed
    if (this.swapAvailable && this.currentPlayer === 2 && this.gameMode !== 'twoplayer') {
      if (this.shouldAISwap(q, r)) {
        this.performSwap();
        this.swapAvailable = false;
        return true;
      }
      this.swapAvailable = false;
    }

    if (this.gameMode !== 'twoplayer' && this.currentPlayer === 2) this.startAIThink();
    this.onStateChange?.();
    return true;
  }

  shouldAISwap(lastQ: number, lastR: number): boolean {
    // AI swaps if the first move is on or near center (strong opening)
    const center = Math.floor(this.boardSize / 2);
    const dist = Math.abs(lastQ - center) + Math.abs(lastR - center);
    if (this.difficulty === 'hard') return dist <= 1;
    if (this.difficulty === 'medium') return dist === 0;
    return false; // easy never swaps
  }

  performSwap() {
    // Swap: AI takes P1's first stone and becomes P1, original P1 becomes P2
    const firstMove = this.moveHistory[0];
    if (!firstMove) return;
    const { q, r } = firstMove;

    // Remove P1's stone visually
    const cell = this.cells[r][q];
    if (cell.stoneMesh) { cell.group.remove(cell.stoneMesh); cell.stoneMesh = null; }

    // Reassign to P2 (AI)
    this.board[r][q] = 2;
    cell.owner = 2;
    this.moveHistory[0].player = 2;
    this.placeStoneVisual(q, r, 2);

    this.swapUsed = true;
    this.currentPlayer = 1; // P1's turn again
    this.updateCursorPosition();
    this.onPlaySound?.('undo');
    this.onStateChange?.();
  }

  undoMove(): boolean {
    if (this.gameMode !== 'zen' || this.moveHistory.length === 0 || this.isAIThinking) return false;
    const undoCount = this.moveHistory.length >= 2 ? 2 : 1;
    for (let i = 0; i < undoCount && this.moveHistory.length > 0; i++) {
      const move = this.moveHistory.pop()!;
      this.board[move.r][move.q] = 0;
      this.cells[move.r][move.q].owner = 0;
      const cell = this.cells[move.r][move.q];
      if (cell.stoneMesh) {
        // Shrink-down animation before removal
        (cell.stoneMesh as any)._undoAnim = true;
        (cell.stoneMesh as any)._undoT = 0;
        (cell.stoneMesh as any)._undoCallback = () => {
          if (cell.stoneMesh) { cell.group.remove(cell.stoneMesh); cell.stoneMesh = null; }
        };
      }
      (cell.mesh.material as MeshStandardMaterial).emissive.set('#050510');
      (cell.mesh.material as MeshStandardMaterial).emissiveIntensity = 0.3;
      (cell.edges.material as LineBasicMaterial).color.set('#224466');
      (cell.edges.material as LineBasicMaterial).opacity = 0.5;
    }
    this.currentPlayer = 1;
    this.isGameOver = false;
    this.winner = 0;
    this.moveCount = Math.max(0, this.moveCount - undoCount);
    this.updateCursorPosition();
    this.onPlaySound?.('undo');
    this.onConnectionsChanged?.();
    this.onThreatPathChanged?.();
    this.updateAdjacentGlow();
    // Clear last-move ring
    if (this.lastMoveRing) {
      this.lastMoveRing.parent?.remove(this.lastMoveRing);
      this.lastMoveRing = null;
    }
    this.onStateChange?.();
    return true;
  }

  startAIThink() {
    this.isAIThinking = true;
    this.aiThinkTimer = this.difficulty === 'easy' ? 0.3 : this.difficulty === 'medium' ? 0.6 : 1.0;
    const [q, r] = this.computeAIMove();
    this.aiMoveQ = q;
    this.aiMoveR = r;
  }

  computeAIMove(): [number, number] {
    const N = this.boardSize;
    const empties: [number, number][] = [];
    for (let r = 0; r < N; r++) for (let q = 0; q < N; q++) if (this.board[r][q] === 0) empties.push([q, r]);
    if (empties.length === 0) return [0, 0];
    if (this.difficulty === 'easy') return empties[Math.floor(Math.random() * empties.length)];

    // Opening book for hard/medium: on first AI move, prefer strong positions
    if (this.difficulty === 'hard' && this.moveHistory.filter(m => m.player === 2).length === 0) {
      const opening = this.getOpeningMove(empties);
      if (opening) return opening;
    }

    // Check for immediate blocking/winning moves first
    const urgentBlock = this.findUrgentMove(empties);
    if (urgentBlock) return urgentBlock;

    const scores = empties.map(([q, r]) => {
      let score = 0;
      const center = (N - 1) / 2;
      // Positional scoring: center cells are stronger
      const distFromCenter = Math.abs(q - center) + Math.abs(r - center);
      score += (N - distFromCenter) * 2;
      // Proximity to own edges (top/bottom for P2)
      score += (N - Math.min(r, N - 1 - r)) * 1.5;
      // Adjacent stones
      let adjOwn = 0, adjOpp = 0;
      for (const [dq, dr] of HEX_DIRS) {
        const nq = q + dq, nr = r + dr;
        if (nq >= 0 && nq < N && nr >= 0 && nr < N) {
          if (this.board[nr][nq] === 2) adjOwn++;
          if (this.board[nr][nq] === 1) adjOpp++;
        }
      }
      score += adjOwn * 8 + adjOpp * 5;
      if (this.difficulty === 'hard') {
        score += this.evaluateBridges(q, r, 2) * 12;
        score += this.evalPath(q, r, 2) * 6;
        score += this.evalPath(q, r, 1) * 4; // blocking value
        // Check if this move connects two groups
        score += this.evalGroupConnection(q, r, 2) * 10;
        // Shortest-path heuristic: how much does this move shorten AI's path?
        const pathBefore = this.shortestPathCost(2);
        this.board[r][q] = 2;
        const pathAfter = this.shortestPathCost(2);
        this.board[r][q] = 0;
        score += (pathBefore - pathAfter) * 15;
        // How much does it lengthen opponent's path?
        const oppBefore = this.shortestPathCost(1);
        this.board[r][q] = 2; // placing AI stone blocks opponent
        const oppAfter = this.shortestPathCost(1);
        this.board[r][q] = 0;
        score += (oppAfter - oppBefore) * 10;
      } else if (this.difficulty === 'medium') {
        // Medium AI gets Dijkstra at reduced weight + basic bridge eval
        score += this.evaluateBridges(q, r, 2) * 6;
        score += this.evalGroupConnection(q, r, 2) * 5;
        const pathBefore = this.shortestPathCost(2);
        this.board[r][q] = 2;
        const pathAfter = this.shortestPathCost(2);
        this.board[r][q] = 0;
        score += (pathBefore - pathAfter) * 8;
      }
      score += Math.random() * 2;
      return { q, r, score };
    });
    scores.sort((a, b) => b.score - a.score);
    return [scores[0].q, scores[0].r];
  }

  // Dijkstra-based shortest path cost for a player
  // Lower cost = closer to winning. Empty cells cost 1, own cells cost 0, opponent cells cost Infinity
  private shortestPathCost(player: Player): number {
    const N = this.boardSize;
    const INF = 9999;
    // For player 1: left-to-right (q=0 to q=N-1)
    // For player 2: top-to-bottom (r=0 to r=N-1)
    const dist: number[][] = [];
    for (let r = 0; r < N; r++) { dist[r] = []; for (let q = 0; q < N; q++) dist[r][q] = INF; }

    // Priority queue (simple sorted array for small boards)
    const pq: { q: number; r: number; cost: number }[] = [];

    // Initialize starting edge
    for (let i = 0; i < N; i++) {
      const q = player === 1 ? 0 : i;
      const r = player === 1 ? i : 0;
      const opp = player === 1 ? 2 : 1;
      if (this.board[r][q] === opp) continue;
      const cost = this.board[r][q] === player ? 0 : 1;
      if (cost < dist[r][q]) {
        dist[r][q] = cost;
        pq.push({ q, r, cost });
      }
    }

    pq.sort((a, b) => a.cost - b.cost);

    while (pq.length > 0) {
      const { q, r, cost } = pq.shift()!;
      if (cost > dist[r][q]) continue;

      // Check if reached target edge
      if ((player === 1 && q === N - 1) || (player === 2 && r === N - 1)) {
        return cost;
      }

      for (const [dq, dr] of HEX_DIRS) {
        const nq = q + dq, nr = r + dr;
        if (nq < 0 || nq >= N || nr < 0 || nr >= N) continue;
        const opp = player === 1 ? 2 : 1;
        if (this.board[nr][nq] === opp) continue;
        const edgeCost = this.board[nr][nq] === player ? 0 : 1;
        const newCost = cost + edgeCost;
        if (newCost < dist[nr][nq]) {
          dist[nr][nq] = newCost;
          // Insert into sorted pq
          let idx = pq.length;
          for (let i = 0; i < pq.length; i++) { if (pq[i].cost > newCost) { idx = i; break; } }
          pq.splice(idx, 0, { q: nq, r: nr, cost: newCost });
        }
      }
    }

    return INF;
  }

  // AI opening book — strong known Hex opening positions
  private getOpeningMove(empties: [number, number][]): [number, number] | null {
    const N = this.boardSize;
    const center = Math.floor(N / 2);
    // P2 wants to connect top-to-bottom (rows). Strong openings:
    // 1. Center cell if available (strongest first move)
    // 2. One-off-center along the main diagonal
    // 3. Acute corner approach (near corners but not on edge)
    const candidates: [number, number][] = [
      [center, center],
      [center - 1, center],
      [center + 1, center],
      [center, center - 1],
      [center, center + 1],
      [center - 1, center + 1],
      [center + 1, center - 1],
    ];
    // Filter to available cells
    for (const [q, r] of candidates) {
      if (q >= 0 && q < N && r >= 0 && r < N && this.board[r][q] === 0) {
        return [q, r];
      }
    }
    return null;
  }

  private findUrgentMove(empties: [number, number][]): [number, number] | null {
    if (this.difficulty === 'easy') return null;
    // Check if AI can win in one move
    for (const [q, r] of empties) {
      this.board[r][q] = 2;
      if (this.checkWin(2)) { this.board[r][q] = 0; return [q, r]; }
      this.board[r][q] = 0;
    }
    // Check if player can win in one move (block it) - medium and hard
    for (const [q, r] of empties) {
      this.board[r][q] = 1;
      if (this.checkWin(1)) { this.board[r][q] = 0; return [q, r]; }
      this.board[r][q] = 0;
    }
    return null;
  }

  private evalGroupConnection(q: number, r: number, player: Player): number {
    const N = this.boardSize;
    const groups: Set<string>[] = [];
    for (const [dq, dr] of HEX_DIRS) {
      const nq = q + dq, nr = r + dr;
      if (nq >= 0 && nq < N && nr >= 0 && nr < N && this.board[nr][nq] === player) {
        const group = this.floodGroup(nq, nr, player);
        let merged = false;
        for (const g of groups) {
          if (g.has(`${nq},${nr}`)) { merged = true; break; }
        }
        if (!merged) groups.push(group);
      }
    }
    return Math.max(0, groups.length - 1) * 3; // connecting separate groups is very valuable
  }

  private floodGroup(startQ: number, startR: number, player: Player): Set<string> {
    const N = this.boardSize;
    const visited = new Set<string>();
    const stack: [number, number][] = [[startQ, startR]];
    while (stack.length > 0) {
      const [cq, cr] = stack.pop()!;
      const key = `${cq},${cr}`;
      if (visited.has(key)) continue;
      if (cq < 0 || cq >= N || cr < 0 || cr >= N) continue;
      if (this.board[cr][cq] !== player) continue;
      visited.add(key);
      for (const [dq, dr] of HEX_DIRS) stack.push([cq + dq, cr + dr]);
    }
    return visited;
  }

  // Shortest-path threat overlay data: returns the cells on each player's current shortest path
  getThreatPaths(): { p1Path: { q: number; r: number }[]; p2Path: { q: number; r: number }[] } {
    return { p1Path: this.computeThreatPath(1), p2Path: this.computeThreatPath(2) };
  }

  private computeThreatPath(player: Player): { q: number; r: number }[] {
    const N = this.boardSize;
    const INF = 9999;
    const dist: number[][] = [];
    const prev: (string | null)[][] = [];
    for (let r = 0; r < N; r++) {
      dist[r] = [];
      prev[r] = [];
      for (let q = 0; q < N; q++) { dist[r][q] = INF; prev[r][q] = null; }
    }

    const pq: { q: number; r: number; cost: number }[] = [];
    const opp: Player = player === 1 ? 2 : 1;

    // Starting edge
    for (let i = 0; i < N; i++) {
      const q = player === 1 ? 0 : i;
      const r = player === 1 ? i : 0;
      if (this.board[r][q] === opp) continue;
      const cost = this.board[r][q] === player ? 0 : 1;
      if (cost < dist[r][q]) {
        dist[r][q] = cost;
        pq.push({ q, r, cost });
      }
    }

    pq.sort((a, b) => a.cost - b.cost);

    let endQ = -1, endR = -1;
    while (pq.length > 0) {
      const { q, r, cost } = pq.shift()!;
      if (cost > dist[r][q]) continue;
      if ((player === 1 && q === N - 1) || (player === 2 && r === N - 1)) {
        endQ = q; endR = r;
        break;
      }
      for (const [dq, dr] of HEX_DIRS) {
        const nq = q + dq, nr = r + dr;
        if (nq < 0 || nq >= N || nr < 0 || nr >= N) continue;
        if (this.board[nr][nq] === opp) continue;
        const edgeCost = this.board[nr][nq] === player ? 0 : 1;
        const newCost = cost + edgeCost;
        if (newCost < dist[nr][nq]) {
          dist[nr][nq] = newCost;
          prev[nr][nq] = `${q},${r}`;
          let idx = pq.length;
          for (let i = 0; i < pq.length; i++) { if (pq[i].cost > newCost) { idx = i; break; } }
          pq.splice(idx, 0, { q: nq, r: nr, cost: newCost });
        }
      }
    }

    if (endQ < 0) return [];
    const path: { q: number; r: number }[] = [];
    let cur: string | null = `${endQ},${endR}`;
    while (cur) {
      const sp = cur.split(',');
      const cq = parseInt(sp[0], 10);
      const cr = parseInt(sp[1], 10);
      path.push({ q: cq, r: cr });
      cur = prev[cr][cq];
    }
    return path.reverse();
  }

  // Move number marker management
  addMoveNumberMarker(q: number, r: number, moveNum: number) {
    if (!this.showMoveNumbers) return;
    const [x, , z] = this.hexToWorld(q, r);
    // Create a small dot pattern representing the move number
    // Use tiny spheres arranged in a pattern on top of the stone
    const geo = new SphereGeometry(0.015, 4, 4);
    const mat = new MeshStandardMaterial({
      color: new Color('#ffffff'),
      emissive: new Color('#ffffff'),
      emissiveIntensity: 0.6,
      transparent: true,
      opacity: 0.9,
    });

    // Single center dot for odd numbers, ring arrangement for grouping
    const positions = this.getMarkerPositions(moveNum);
    for (const [dx, dz] of positions) {
      const dot = new Mesh(geo, mat);
      dot.position.set(x + dx, 0.14, z + dz);
      this.boardGroup.add(dot);
      this.moveNumberMeshes.push(dot);
    }
  }

  private getMarkerPositions(num: number): [number, number][] {
    // Simple dot-based encoding: 1 center dot, then add surrounding dots
    const s = 0.025; // spacing
    if (num <= 1) return [[0, 0]];
    if (num === 2) return [[-s, 0], [s, 0]];
    if (num === 3) return [[0, -s], [-s, s * 0.5], [s, s * 0.5]];
    if (num === 4) return [[-s, -s], [s, -s], [-s, s], [s, s]];
    if (num === 5) return [[0, 0], [-s, -s], [s, -s], [-s, s], [s, s]];
    // For 6+, just show a center dot (keeps it clean at high counts)
    return [[0, 0]];
  }

  clearMoveNumberMarkers() {
    for (const m of this.moveNumberMeshes) {
      m.parent?.remove(m);
    }
    this.moveNumberMeshes = [];
  }

  // Edge proximity glow: how close each player's connected group is to each edge
  getEdgeProximity(): { p1Left: number; p1Right: number; p2Top: number; p2Bottom: number } {
    const N = this.boardSize;
    // P1 connects left (q=0) to right (q=N-1)
    let p1Left = 0, p1Right = 0;
    // P2 connects top (r=0) to bottom (r=N-1)
    let p2Top = 0, p2Bottom = 0;

    // For each edge cell that has a stone, check how deep the connected group extends
    // P1 left edge: find longest chain from q=0
    for (let r = 0; r < N; r++) {
      if (this.board[r][0] === 1) {
        const group = this.floodGroup(0, r, 1);
        for (const key of group) {
          const q = parseInt(key.split(',')[0]);
          p1Left = Math.max(p1Left, (q + 1) / N);
        }
      }
    }
    // P1 right edge: find longest chain from q=N-1
    for (let r = 0; r < N; r++) {
      if (this.board[r][N - 1] === 1) {
        const group = this.floodGroup(N - 1, r, 1);
        for (const key of group) {
          const q = parseInt(key.split(',')[0]);
          p1Right = Math.max(p1Right, (N - q) / N);
        }
      }
    }
    // P2 top edge: find longest chain from r=0
    for (let q = 0; q < N; q++) {
      if (this.board[0][q] === 2) {
        const group = this.floodGroup(q, 0, 2);
        for (const key of group) {
          const r = parseInt(key.split(',')[1]);
          p2Top = Math.max(p2Top, (r + 1) / N);
        }
      }
    }
    // P2 bottom edge: find longest chain from r=N-1
    for (let q = 0; q < N; q++) {
      if (this.board[N - 1][q] === 2) {
        const group = this.floodGroup(q, N - 1, 2);
        for (const key of group) {
          const r = parseInt(key.split(',')[1]);
          p2Bottom = Math.max(p2Bottom, (N - r) / N);
        }
      }
    }

    return { p1Left, p1Right, p2Top, p2Bottom };
  }

  evaluateBridges(q: number, r: number, player: Player): number {
    let bridges = 0;
    const N = this.boardSize;
    for (const [dq, dr] of HEX_DIRS) {
      const nq = q + dq, nr = r + dr;
      if (nq >= 0 && nq < N && nr >= 0 && nr < N && this.board[nr][nq] === player) {
        let sharedEmpty = 0;
        for (const [dq2, dr2] of HEX_DIRS) {
          const sq = q + dq2, sr = r + dr2;
          if (sq >= 0 && sq < N && sr >= 0 && sr < N && this.board[sr][sq] === 0) {
            for (const [dq3, dr3] of HEX_DIRS) { if (nq + dq3 === sq && nr + dr3 === sr) { sharedEmpty++; break; } }
          }
        }
        if (sharedEmpty >= 2) bridges++;
      }
    }
    return bridges;
  }

  evalPath(q: number, r: number, player: Player): number {
    const N = this.boardSize;
    const visited = new Set<string>();
    let count = 0;
    const stack: [number, number][] = [[q, r]];
    while (stack.length > 0) {
      const [cq, cr] = stack.pop()!;
      const key = `${cq},${cr}`;
      if (visited.has(key)) continue;
      visited.add(key);
      if (cq < 0 || cq >= N || cr < 0 || cr >= N) continue;
      if (this.board[cr][cq] !== player && !(cq === q && cr === r)) continue;
      count++;
      for (const [dq, dr] of HEX_DIRS) stack.push([cq + dq, cr + dr]);
    }
    return count;
  }

  checkWin(player: Player): { q: number; r: number }[] | null {
    const N = this.boardSize;
    const starts: [number, number][] = [];
    if (player === 1) { for (let r = 0; r < N; r++) if (this.board[r][0] === player) starts.push([0, r]); }
    else { for (let q = 0; q < N; q++) if (this.board[0][q] === player) starts.push([q, 0]); }

    for (const [sq, sr] of starts) {
      const visited = new Map<string, string>();
      const queue: [number, number][] = [[sq, sr]];
      visited.set(`${sq},${sr}`, '');
      while (queue.length > 0) {
        const [cq, cr] = queue.shift()!;
        if ((player === 1 && cq === N - 1) || (player === 2 && cr === N - 1)) {
          const path: { q: number; r: number }[] = [];
          let key: string | undefined = `${cq},${cr}`;
          while (key) { const [pq, pr] = key.split(',').map(Number); path.push({ q: pq, r: pr }); key = visited.get(key) || undefined; if (key === '') break; }
          return path.reverse();
        }
        for (const [dq, dr] of HEX_DIRS) {
          const nq = cq + dq, nr = cr + dr, nkey = `${nq},${nr}`;
          if (nq >= 0 && nq < N && nr >= 0 && nr < N && this.board[nr][nq] === player && !visited.has(nkey)) {
            visited.set(nkey, `${cq},${cr}`);
            queue.push([nq, nr]);
          }
        }
      }
    }
    return null;
  }

  moveCursor(dq: number, dr: number) {
    if (this.isGameOver) return;
    const nq = this.cursorQ + dq, nr = this.cursorR + dr;
    if (nq >= 0 && nq < this.boardSize && nr >= 0 && nr < this.boardSize) {
      this.cursorQ = nq; this.cursorR = nr;
      this.updateCursorPosition();
      this.onPlaySound?.('click');
    }
  }

  placeCursorStone() { this.makeMove(this.cursorQ, this.cursorR); }

  updateStatsOnWin() {
    const s = this.stats;
    s.gamesPlayed++; s.wins++; s.winStreak++;
    if (s.winStreak > s.bestStreak) s.bestStreak = s.winStreak;
    s.totalMoves += this.moveCount;
    if (s.fastestWin === 0 || this.gameElapsed < s.fastestWin) s.fastestWin = this.gameElapsed;
    const sk = `${this.boardSize}x${this.boardSize}`;
    if (!s.bySize[sk]) s.bySize[sk] = { played: 0, won: 0 };
    s.bySize[sk].played++; s.bySize[sk].won++;
    if (!s.byDifficulty[this.difficulty]) s.byDifficulty[this.difficulty] = { played: 0, won: 0 };
    s.byDifficulty[this.difficulty].played++; s.byDifficulty[this.difficulty].won++;
    this.saveStats();
    this.checkAchievement('first_win');
    if (this.boardSize === 7) this.checkAchievement('win_7x7');
    if (this.boardSize === 9) this.checkAchievement('win_9x9');
    if (this.boardSize === 11) this.checkAchievement('win_11x11');
    if (this.difficulty === 'easy') this.checkAchievement('win_easy');
    if (this.difficulty === 'medium') this.checkAchievement('win_medium');
    if (this.difficulty === 'hard') this.checkAchievement('win_hard');
    if (s.winStreak >= 3) this.checkAchievement('win_streak_3');
    if (s.winStreak >= 5) this.checkAchievement('win_streak_5');
    if (s.winStreak >= 10) this.checkAchievement('win_streak_10');
    if (this.gameMode === 'speed') this.checkAchievement('speed_win');
    if (this.gameElapsed < 60) this.checkAchievement('fast_win');
    if (this.gameMode === 'challenge') this.checkAchievement('challenge_win');
    if (s.gamesPlayed >= 10) this.checkAchievement('play_10');
    if (s.gamesPlayed >= 25) this.checkAchievement('play_25');
    if (s.gamesPlayed >= 50) this.checkAchievement('play_50');
    if (this.moveHistory.filter(m => m.player === 1).length === this.boardSize) this.checkAchievement('minimal_win');
    if (['7x7','9x9','11x11'].every(sz => s.bySize[sz]?.won > 0)) this.checkAchievement('all_sizes');
    // Check bridge win: did winning path use a bridge?
    const hasBridge = this.moveHistory.some((m, i) => {
      if (m.player !== 1) return false;
      return this.moveHistory.some((m2, j) => {
        if (j <= i || m2.player !== 1) return false;
        const dq = Math.abs(m.q - m2.q), dr = Math.abs(m.r - m2.r);
        return (dq + dr >= 2) && this.evaluateBridges(m.q, m.r, 1) > 0;
      });
    });
    if (hasBridge) this.checkAchievement('bridge_win');
    this.addHistoryEntry(true);
  }

  updateStatsOnLoss() {
    const s = this.stats;
    s.gamesPlayed++; s.losses++; s.winStreak = 0; s.totalMoves += this.moveCount;
    const sk = `${this.boardSize}x${this.boardSize}`;
    if (!s.bySize[sk]) s.bySize[sk] = { played: 0, won: 0 }; s.bySize[sk].played++;
    if (!s.byDifficulty[this.difficulty]) s.byDifficulty[this.difficulty] = { played: 0, won: 0 };
    s.byDifficulty[this.difficulty].played++;
    this.saveStats();
    if (s.gamesPlayed >= 10) this.checkAchievement('play_10');
    if (s.gamesPlayed >= 25) this.checkAchievement('play_25');
    if (s.gamesPlayed >= 50) this.checkAchievement('play_50');
    this.addHistoryEntry(false);
  }

  checkAchievement(id: string) {
    if (!this.unlockedAchievements.has(id)) {
      this.unlockedAchievements.add(id);
      this.saveAchievements();
      this.pendingAchievement = id;
      this.onAchievement?.(id);
      this.onPlaySound?.('achievement');
    }
  }

  loadStats(): GameStats {
    try { const d = localStorage.getItem('neon-hex-stats'); if (d) return JSON.parse(d); } catch {}
    return { gamesPlayed: 0, wins: 0, losses: 0, winStreak: 0, bestStreak: 0, totalMoves: 0, fastestWin: 0, bySize: {}, byDifficulty: {} };
  }
  saveStats() { try { localStorage.setItem('neon-hex-stats', JSON.stringify(this.stats)); } catch {} }
  loadAchievements(): string[] { try { const d = localStorage.getItem('neon-hex-achievements'); if (d) return JSON.parse(d); } catch {} return []; }
  saveAchievements() { try { localStorage.setItem('neon-hex-achievements', JSON.stringify([...this.unlockedAchievements])); } catch {} }

  // Game history persistence
  loadHistory(): { won: boolean; diff: string; size: number; mode: string; time: number; moves: number }[] {
    try { const d = localStorage.getItem('neon-hex-history'); if (d) return JSON.parse(d); } catch {}
    return [];
  }
  saveHistory() {
    try { localStorage.setItem('neon-hex-history', JSON.stringify(this.gameHistory.slice(-20))); } catch {}
  }
  addHistoryEntry(won: boolean) {
    this.gameHistory.push({
      won,
      diff: this.difficulty,
      size: this.boardSize,
      mode: this.gameMode,
      time: this.gameElapsed,
      moves: this.moveCount,
    });
    if (this.gameHistory.length > 20) this.gameHistory = this.gameHistory.slice(-20);
    this.saveHistory();
  }

  // Settings persistence
  loadSettings(): { mode: number; size: number; diff: number; color: number; muted: boolean } | null {
    try { const d = localStorage.getItem('neon-hex-settings'); if (d) return JSON.parse(d); } catch {}
    return null;
  }
  saveSettings(modeIdx: number, sizeIdx: number, diffIdx: number, colorIdx: number, muted: boolean) {
    try { localStorage.setItem('neon-hex-settings', JSON.stringify({ mode: modeIdx, size: sizeIdx, diff: diffIdx, color: colorIdx, muted })); } catch {}
  }

  // Difficulty suggestion: returns suggested difficulty string or empty
  getDifficultySuggestion(): string {
    const s = this.stats;
    if (s.winStreak >= 3 && this.difficulty === 'easy') return 'Try Medium difficulty!';
    if (s.winStreak >= 3 && this.difficulty === 'medium') return 'Ready for Hard mode?';
    if (s.winStreak >= 5 && this.difficulty === 'hard') return 'Unstoppable! Try 11x11!';
    return '';
  }
  // Territory overlay: shade empty cells based on which player is closer (Dijkstra)
  updateTerritoryOverlay() {
    const N = this.boardSize;
    if (!this.showTerritory || this.moveHistory.length === 0) {
      // Clear territory colors
      for (let r = 0; r < N; r++) {
        for (let q = 0; q < N; q++) {
          const cell = this.cells[r]?.[q];
          if (cell && cell.owner === 0 && !cell.hovered) {
            (cell.mesh.material as MeshStandardMaterial).emissive.set('#050510');
            (cell.mesh.material as MeshStandardMaterial).emissiveIntensity = 0.3;
          }
        }
      }
      this.updateAdjacentGlow();
      return;
    }

    const colors = COLOR_SCHEMES[this.colorScheme];
    // Compute Dijkstra distance for each empty cell for both players
    const d1 = this.computeDistanceMap(1);
    const d2 = this.computeDistanceMap(2);

    for (let r = 0; r < N; r++) {
      for (let q = 0; q < N; q++) {
        const cell = this.cells[r]?.[q];
        if (!cell || cell.owner !== 0 || cell.hovered) continue;
        const dist1 = d1[r][q], dist2 = d2[r][q];
        if (dist1 < dist2) {
          (cell.mesh.material as MeshStandardMaterial).emissive.set(colors.p1);
          (cell.mesh.material as MeshStandardMaterial).emissiveIntensity = 0.04 + (dist2 - dist1) * 0.01;
        } else if (dist2 < dist1) {
          (cell.mesh.material as MeshStandardMaterial).emissive.set(colors.p2);
          (cell.mesh.material as MeshStandardMaterial).emissiveIntensity = 0.04 + (dist1 - dist2) * 0.01;
        } else {
          (cell.mesh.material as MeshStandardMaterial).emissive.set('#444466');
          (cell.mesh.material as MeshStandardMaterial).emissiveIntensity = 0.03;
        }
      }
    }
  }

  // Distance map for territory visualization
  private computeDistanceMap(player: Player): number[][] {
    const N = this.boardSize;
    const INF = 9999;
    const dist: number[][] = [];
    for (let r = 0; r < N; r++) { dist[r] = []; for (let q = 0; q < N; q++) dist[r][q] = INF; }
    const opp: Player = player === 1 ? 2 : 1;
    const pq: { q: number; r: number; cost: number }[] = [];

    // All cells owned by this player are distance 0
    for (let r = 0; r < N; r++) {
      for (let q = 0; q < N; q++) {
        if (this.board[r][q] === player) {
          dist[r][q] = 0;
          pq.push({ q, r, cost: 0 });
        }
      }
    }

    pq.sort((a, b) => a.cost - b.cost);
    while (pq.length > 0) {
      const { q, r, cost } = pq.shift()!;
      if (cost > dist[r][q]) continue;
      for (const [dq, dr] of HEX_DIRS) {
        const nq = q + dq, nr = r + dr;
        if (nq < 0 || nq >= N || nr < 0 || nr >= N) continue;
        if (this.board[nr][nq] === opp) continue;
        const edgeCost = this.board[nr][nq] === player ? 0 : 1;
        const newCost = cost + edgeCost;
        if (newCost < dist[nr][nq]) {
          dist[nr][nq] = newCost;
          let idx = pq.length;
          for (let i = 0; i < pq.length; i++) { if (pq[i].cost > newCost) { idx = i; break; } }
          pq.splice(idx, 0, { q: nq, r: nr, cost: newCost });
        }
      }
    }
    return dist;
  }

  getFormattedTime(seconds: number): string { const m = Math.floor(seconds / 60); const s = Math.floor(seconds % 60); return `${m}:${s.toString().padStart(2, '0')}`; }

  update(delta: number) {
    // Last-move ring pulse
    if (this.lastMoveRing) {
      const et = this.gameElapsed;
      const pulse = 0.5 + Math.sin(et * 3) * 0.15;
      (this.lastMoveRing.material as MeshStandardMaterial).opacity = pulse;
      (this.lastMoveRing.material as MeshStandardMaterial).emissiveIntensity = 0.6 + Math.sin(et * 2.5) * 0.3;
    }

    // Animate stone scale-up and undo shrink-down
    for (let r = 0; r < this.boardSize; r++) {
      for (let q = 0; q < this.boardSize; q++) {
        const cell = this.cells[r]?.[q];
        if (cell?.stoneMesh && (cell.stoneMesh as any)._animating) {
          const t = ((cell.stoneMesh as any)._animT += delta * 6);
          if (t >= 1) {
            cell.stoneMesh.scale.set(1, 1, 1);
            (cell.stoneMesh as any)._animating = false;
          } else {
            // Elastic ease-out
            const p = 1 - Math.pow(1 - t, 3) * Math.cos(t * Math.PI * 0.5);
            cell.stoneMesh.scale.set(p, p, p);
          }
        }
        // Undo shrink animation
        if (cell?.stoneMesh && (cell.stoneMesh as any)._undoAnim) {
          const ut = ((cell.stoneMesh as any)._undoT += delta * 8);
          if (ut >= 1) {
            (cell.stoneMesh as any)._undoAnim = false;
            const cb = (cell.stoneMesh as any)._undoCallback;
            if (cb) cb();
          } else {
            const s = 1 - ut;
            cell.stoneMesh.scale.set(s, s, s);
            (cell.stoneMesh.material as MeshStandardMaterial).opacity = 1 - ut;
          }
        }
      }
    }

    // Sequential win path reveal
    if (this.winRevealing && this.winPathCells.length > 0) {
      this.winRevealTimer += delta;
      if (this.winRevealTimer >= 0.08 && this.winRevealIdx < this.winPathCells.length) {
        this.winRevealTimer = 0;
        const pc = this.winPathCells[this.winRevealIdx];
        const cell = this.cells[pc.r]?.[pc.q];
        if (cell?.stoneMesh) {
          // Pulse the stone bigger briefly
          (cell.stoneMesh as any)._winPulse = 1.0;
          this.onPlaySound?.('click');
        }
        this.winRevealIdx++;
        if (this.winRevealIdx >= this.winPathCells.length) {
          this.winRevealing = false;
        }
      }
    }

    // Win pulse animation on stones
    for (const pc of this.winPathCells) {
      const cell = this.cells[pc.r]?.[pc.q];
      if (cell?.stoneMesh && (cell.stoneMesh as any)._winPulse !== undefined) {
        const wp = (cell.stoneMesh as any)._winPulse as number;
        if (wp > 0) {
          (cell.stoneMesh as any)._winPulse = Math.max(0, wp - delta * 2);
          const s = 1.0 + wp * 0.3;
          cell.stoneMesh.scale.set(s, s, s);
          (cell.stoneMesh.material as MeshStandardMaterial).emissiveIntensity = 0.5 + wp * 0.8;
        }
      }
    }

    // Subtle board floating animation
    if (this.boardGroup) {
      const t = Date.now() * 0.001;
      this.boardGroup.position.y = 0.85 + Math.sin(t * 0.5) * 0.015;

      // Smooth board rotation
      const rotDiff = this.targetRotY - this.boardRotY;
      if (Math.abs(rotDiff) > 0.001) {
        this.boardRotY += rotDiff * Math.min(1, delta * 8);
        this.boardGroup.rotation.y = this.boardRotY;
      }
    }

    // Last move indicator pulse
    if (this.lastMoveMesh && this.lastMoveQ >= 0) {
      const t = Date.now() * 0.001;
      (this.lastMoveMesh.material as MeshStandardMaterial).opacity = 0.5 + Math.sin(t * 3) * 0.3;
    }

    // Edge bar proximity glow
    if (!this.isGameOver && this.moveHistory.length > 0 && this.edgeBarsP1.length > 0) {
      const t = Date.now() * 0.001;
      const prox = this.getEdgeProximity();
      const N = this.boardSize;
      // P1 bars: left side is first N entries, right side is next N entries
      for (let i = 0; i < this.edgeBarsP1.length; i++) {
        const bar = this.edgeBarsP1[i];
        const isLeft = i < N;
        const intensity = isLeft ? prox.p1Left : prox.p1Right;
        const baseOpacity = 0.4 + intensity * 0.5;
        const pulse = Math.sin(t * 2 + i * 0.3) * 0.1 * intensity;
        (bar.material as MeshStandardMaterial).opacity = baseOpacity + pulse;
        (bar.material as MeshStandardMaterial).emissiveIntensity = 0.4 + intensity * 1.2;
      }
      // P2 bars: top side is first N entries, bottom side is next N entries
      for (let i = 0; i < this.edgeBarsP2.length; i++) {
        const bar = this.edgeBarsP2[i];
        const isTop = i < N;
        const intensity = isTop ? prox.p2Top : prox.p2Bottom;
        const baseOpacity = 0.4 + intensity * 0.5;
        const pulse = Math.sin(t * 2 + i * 0.3) * 0.1 * intensity;
        (bar.material as MeshStandardMaterial).opacity = baseOpacity + pulse;
        (bar.material as MeshStandardMaterial).emissiveIntensity = 0.4 + intensity * 1.2;
      }
    }

    // AI timer
    if (this.isAIThinking) {
      this.aiThinkTimer -= delta;
      if (this.aiThinkTimer <= 0) {
        this.isAIThinking = false;
        if (this.aiMoveQ >= 0 && this.aiMoveR >= 0) {
          this.currentPlayer = 2;
          const q = this.aiMoveQ, r = this.aiMoveR;
          this.board[r][q] = 2; this.cells[r][q].owner = 2;
          this.moveHistory.push({ q, r, player: 2 }); this.moveCount++;
          this.placeStoneVisual(q, r, 2);
          this.onPlaySound?.('place');
          this.onConnectionsChanged?.();
          this.onThreatPathChanged?.();
          this.updateAdjacentGlow();
          const winPath = this.checkWin(2);
          if (winPath) {
            this.isGameOver = true; this.winner = 2;
            this.gameElapsed = (Date.now() - this.gameStartTime) / 1000;
            this.winPathCells = winPath;
            this.winRevealIdx = 0;
            this.winRevealTimer = 0;
            this.winRevealing = true;
            this.onWinPath?.(winPath); this.onPlaySound?.('lose'); this.updateStatsOnLoss();
          } else { this.currentPlayer = 1; this.updateCursorPosition(); }
          this.onStateChange?.();
        }
      }
    }

    // Speed mode timer
    if (this.gameMode === 'speed' && !this.isGameOver && this.moveHistory.length > 0) {
      if (this.currentPlayer === 1) {
        this.p1Time -= delta;
        // Timer warnings for player
        if (this.p1Time <= 15 && this.p1Time > 5 && !this.timerWarningPlayed) {
          this.timerWarningPlayed = true;
          this.onPlaySound?.('warning');
        }
        if (this.p1Time <= 5 && !this.timerCriticalPlayed) {
          this.timerCriticalPlayed = true;
          this.onPlaySound?.('warning');
        }
        if (this.p1Time <= 0) { this.p1Time = 0; this.isGameOver = true; this.winner = 2; this.onPlaySound?.('lose'); this.updateStatsOnLoss(); this.onStateChange?.(); }
      }
      else if (!this.isAIThinking) { this.p2Time -= delta; if (this.p2Time <= 0) { this.p2Time = 0; this.isGameOver = true; this.winner = 1; this.onPlaySound?.('win'); this.updateStatsOnWin(); this.onStateChange?.(); } }
    }

    if (!this.isGameOver && this.moveHistory.length > 0) this.gameElapsed = (Date.now() - this.gameStartTime) / 1000;

    // Camera zoom (smooth lerp)
    this.zoomDb -= delta;
    if (Math.abs(this.zoomLevel - this.targetZoom) > 0.001) {
      this.zoomLevel += (this.targetZoom - this.zoomLevel) * Math.min(1, delta * 8);
      this.boardGroup.scale.setScalar(this.zoomLevel);
    }

    // Keyboard zoom (+ / -)
    if (this.screenState === 'playing') {
      const kb = this.input.keyboard;
      if (this.zoomDb <= 0) {
        if (kb.getKeyDown('Equal') || kb.getKeyDown('NumpadAdd')) {
          this.targetZoom = Math.min(1.6, this.targetZoom + 0.1);
          this.zoomDb = 0.15;
        } else if (kb.getKeyDown('Minus') || kb.getKeyDown('NumpadSubtract')) {
          this.targetZoom = Math.max(0.5, this.targetZoom - 0.1);
          this.zoomDb = 0.15;
        }
      }
    }

    // Cursor pulse
    if (this.cursorMesh && !this.isGameOver) {
      (this.cursorMesh.material as MeshStandardMaterial).opacity = 0.3 + Math.sin(Date.now() * 0.004) * 0.15;
    }

    // Ghost stone pulse
    if (this.ghostMesh && this.ghostQ >= 0) {
      (this.ghostMesh.material as MeshStandardMaterial).opacity = 0.18 + Math.sin(Date.now() * 0.003) * 0.07;
    }

    // Ray-click interaction: process interactable entities
    if (this.screenState === 'playing' && !this.isGameOver && !this.isAIThinking) {
      let clickedQ = -1, clickedR = -1;
      let hovQ = -1, hovR = -1;
      this.pressDebounce -= delta;

      for (const entity of this.queries.interactables.entities) {
        const grp = entity.object3D;
        const q = (grp as any)._hexQ as number | undefined;
        const r = (grp as any)._hexR as number | undefined;
        if (q === undefined || r === undefined) continue;

        if (entity.hasComponent(Hovered)) {
          hovQ = q;
          hovR = r;
        }

        if (entity.hasComponent(Pressed) && this.pressDebounce <= 0) {
          clickedQ = q;
          clickedR = r;
        }
      }

      // Handle hover
      if (hovQ >= 0 && hovR >= 0) {
        this.setHover(hovQ, hovR);
      } else {
        this.clearHover();
      }

      // Handle click: place stone directly
      if (clickedQ >= 0 && clickedR >= 0) {
        if (this.makeMove(clickedQ, clickedR)) {
          this.pressDebounce = 0.3;
        }
      }
    }

    // Keyboard input
    if (this.screenState === 'playing' && !this.isGameOver) {
      this.kdb -= delta;
      this.rotDebounce -= delta;
      const kb = this.input.keyboard;
      if (this.kdb <= 0) {
        let moved = false;
        if (kb.getKeyDown('ArrowLeft')) { this.moveCursor(-1, 0); moved = true; }
        else if (kb.getKeyDown('ArrowRight')) { this.moveCursor(1, 0); moved = true; }
        else if (kb.getKeyDown('ArrowUp')) { this.moveCursor(0, -1); moved = true; }
        else if (kb.getKeyDown('ArrowDown')) { this.moveCursor(0, 1); moved = true; }
        if (moved) this.kdb = 0.12;
        if (kb.getKeyDown('Space') || kb.getKeyDown('Enter')) { this.placeCursorStone(); this.kdb = 0.2; }
        if (kb.getKeyDown('KeyZ')) { this.undoMove(); this.kdb = 0.2; }
      }
      // Board rotation (Q/E) - no debounce conflict with movement
      if (this.rotDebounce <= 0) {
        if (kb.getKeyDown('KeyQ')) { this.targetRotY += Math.PI / 6; this.rotDebounce = 0.25; this.onPlaySound?.('click'); }
        else if (kb.getKeyDown('KeyE')) { this.targetRotY -= Math.PI / 6; this.rotDebounce = 0.25; this.onPlaySound?.('click'); }
        else if (kb.getKeyDown('KeyR')) { this.targetRotY = 0; this.rotDebounce = 0.25; this.onPlaySound?.('click'); }
      }

      // Territory overlay toggle (T key)
      this.territoryDb -= delta;
      if (this.territoryDb <= 0 && kb.getKeyDown('KeyT')) {
        this.showTerritory = !this.showTerritory;
        this.territoryDb = 0.3;
        this.onPlaySound?.('click');
        this.updateTerritoryOverlay();
      }

      // Zoom controls (+/- keys)
      this.zoomDb -= delta;
      if (this.zoomDb <= 0) {
        if (kb.getKeyDown('Equal') || kb.getKeyDown('NumpadAdd')) {
          this.targetZoom = Math.min(1.5, this.targetZoom + 0.1);
          this.zoomDb = 0.15;
        } else if (kb.getKeyDown('Minus') || kb.getKeyDown('NumpadSubtract')) {
          this.targetZoom = Math.max(0.5, this.targetZoom - 0.1);
          this.zoomDb = 0.15;
        }
      }
    }

    // XR input
    const rp = this.input.xr?.gamepads?.right;
    if (rp && this.screenState === 'playing' && !this.isGameOver) {
      if (rp.getButtonDown(InputComponent.A_Button)) this.placeCursorStone();
      const lp = this.input.xr?.gamepads?.left;
      if (lp && lp.getButtonDown(InputComponent.Y_Button)) this.undoMove();
      const stk = rp.getAxesValues(InputComponent.Thumbstick);
      if (stk && this.kdb <= 0) {
        if (stk.x > 0.5) { this.moveCursor(1, 0); this.kdb = 0.15; }
        else if (stk.x < -0.5) { this.moveCursor(-1, 0); this.kdb = 0.15; }
        else if (stk.y < -0.5) { this.moveCursor(0, 1); this.kdb = 0.15; }
        else if (stk.y > 0.5) { this.moveCursor(0, -1); this.kdb = 0.15; }
      }
      // Left thumbstick for board rotation in XR
      if (lp) {
        const lstk = lp.getAxesValues(InputComponent.Thumbstick);
        if (lstk && this.rotDebounce <= 0) {
          if (lstk.x > 0.5) { this.targetRotY -= Math.PI / 6; this.rotDebounce = 0.25; this.onPlaySound?.('click'); }
          else if (lstk.x < -0.5) { this.targetRotY += Math.PI / 6; this.rotDebounce = 0.25; this.onPlaySound?.('click'); }
        }
      }
    }
  }
}
