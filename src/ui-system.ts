import {
  createSystem,
  PanelUI,
  PanelDocument,
  UIKitDocument,
  UIKit,
  eq,
  Entity,
  InputComponent,
} from '@iwsdk/core';
import { GameSystem, COLOR_SCHEMES, ACHIEVEMENTS, type GameMode, type Difficulty, type ColorScheme } from './game-system.js';
import { AudioSystem } from './audio-system.js';
import { EffectsSystem } from './effects-system.js';

type PanelKey = 'menu' | 'hud' | 'results' | 'settings' | 'pause' | 'achpanel' | 'tutorial' | 'stats';

export class UISystem extends createSystem({
  menuP:     { required: [PanelUI, PanelDocument], where: [eq(PanelUI, 'config', './ui/menu.json')] },
  hudP:      { required: [PanelUI, PanelDocument], where: [eq(PanelUI, 'config', './ui/hud.json')] },
  resultsP:  { required: [PanelUI, PanelDocument], where: [eq(PanelUI, 'config', './ui/results.json')] },
  settingsP: { required: [PanelUI, PanelDocument], where: [eq(PanelUI, 'config', './ui/settings.json')] },
  pauseP:    { required: [PanelUI, PanelDocument], where: [eq(PanelUI, 'config', './ui/pause.json')] },
  achP:      { required: [PanelUI, PanelDocument], where: [eq(PanelUI, 'config', './ui/achpanel.json')] },
  tutP:      { required: [PanelUI, PanelDocument], where: [eq(PanelUI, 'config', './ui/tutorial.json')] },
  statsP:    { required: [PanelUI, PanelDocument], where: [eq(PanelUI, 'config', './ui/stats.json')] },
}) {
  private game!: GameSystem;
  private audio!: AudioSystem;
  private effects!: EffectsSystem;
  private panels!: Record<PanelKey, Entity>;
  private positions!: Record<PanelKey, [number, number, number]>;
  private docs: Partial<Record<PanelKey, UIKitDocument>> = {};
  private visible: PanelKey = 'menu';
  private sizeIdx = 1; // 0=7, 1=9, 2=11
  private diffIdx = 1; // 0=easy, 1=medium, 2=hard
  private colorIdx = 0;
  private modeIdx = 0;
  private achPage = 0;
  private hudTimer = 0;
  private onThemeChange?: (colorIdx: number) => void;

  private sizes = [7, 9, 11];
  private diffs: Difficulty[] = ['easy', 'medium', 'hard'];
  private colorKeys: ColorScheme[] = ['cyan', 'green', 'pink', 'gold'];
  private modeKeys: GameMode[] = ['classic', 'speed', 'zen', 'challenge', 'twoplayer'];
  private modeNames = ['Classic', 'Speed', 'Zen', 'Challenge', '2 Player'];
  private diffNames = ['Easy', 'Medium', 'Hard'];
  private colorNames = ['Neon Cyan', 'Matrix Green', 'Sakura Pink', 'Solar Gold'];

  setRefs(r: {
    game: GameSystem;
    audio: AudioSystem;
    effects: EffectsSystem;
    panels: Record<string, Entity>;
    positions: Record<string, [number, number, number]>;
    onThemeChange?: (colorIdx: number) => void;
    onCameraAdjust?: (size: number) => void;
  }) {
    this.game = r.game;
    this.audio = r.audio;
    this.effects = r.effects;
    this.panels = r.panels as Record<PanelKey, Entity>;
    this.positions = r.positions as Record<PanelKey, [number, number, number]>;
    this.onThemeChange = r.onThemeChange;

    // Wire game callbacks
    this.game.onStateChange = () => this.onGameStateChange();
    this.game.onPlaySound = (s) => this.audio.sfx(s);
    this.game.onWinPath = (path) => {
      const colors = COLOR_SCHEMES[this.game.colorScheme];
      const c = this.game.winner === 1 ? colors.p1 : colors.p2;
      this.effects.showWinPath(path, (q, r) => this.game.hexToWorld(q, r), c, this.game.getBoardGroup());
    };
    this.game.onAchievement = (id) => this.showAchNotification(id);
    this.game.onPlaceEffect = (x, y, z, color) => this.effects.spawnBurst(x, y, z, color);
    this.game.onCameraAdjust = r.onCameraAdjust ?? null;
    this.game.onConnectionsChanged = () => this.updateConnections();
    this.game.onThreatPathChanged = () => this.updateThreatPaths();
  }

  private updateThreatPaths() {
    const g = this.game;
    if (g.isGameOver || g.moveHistory.length === 0) return;
    const colors = COLOR_SCHEMES[g.colorScheme];
    const { p1Path, p2Path } = g.getThreatPaths();
    this.effects.updateThreatPaths(
      p1Path, p2Path,
      g.board,
      (q, r) => g.hexToWorld(q, r),
      g.getBoardGroup(),
      colors
    );
  }

  private updateConnections() {
    const g = this.game;
    const colors = COLOR_SCHEMES[g.colorScheme];
    this.effects.updateConnections(
      g.board,
      g.boardSize,
      (q, r) => g.hexToWorld(q, r),
      g.getBoardGroup(),
      colors
    );
  }

  private resignGame() {
    const g = this.game;
    if (g.isGameOver) return;
    g.isGameOver = true;
    g.winner = 2;
    g.gameElapsed = (Date.now() - g.gameStartTime) / 1000;
    g.updateStatsOnLoss();
    this.audio.sfx('lose');
    this.showResults();
  }

  init() {
    // Load saved settings
    const savedSettings = this.game?.loadSettings();
    if (savedSettings) {
      this.modeIdx = savedSettings.mode;
      this.sizeIdx = savedSettings.size;
      this.diffIdx = savedSettings.diff;
      this.colorIdx = savedSettings.color;
      if (savedSettings.muted && this.audio) this.audio.muted = true;
      this.applyTheme();
    }

    const wirePanel = (qName: string, key: PanelKey, cb: (doc: UIKitDocument) => void) => {
      (this.queries as any)[qName].subscribe('qualify', (entity: Entity) => {
        const doc = entity.getValue(PanelDocument, 'document') as UIKitDocument | undefined;
        if (!doc) return;
        this.docs[key] = doc;
        cb(doc);
      });
    };

    wirePanel('menuP', 'menu', (doc) => {
      this.btn(doc, 'btn-play', () => this.startGame());
      this.btn(doc, 'btn-settings', () => this.showPanel('settings'));
      this.btn(doc, 'btn-tutorial', () => this.showPanel('tutorial'));
      this.btn(doc, 'btn-achievements', () => { this.achPage = 0; this.updAchPanel(); this.showPanel('achpanel'); });
      this.btn(doc, 'btn-stats', () => { this.updStatsPanel(); this.showPanel('stats'); });
      this.btn(doc, 'btn-mode-prev', () => { this.modeIdx = (this.modeIdx + this.modeKeys.length - 1) % this.modeKeys.length; this.updMenuDisplay(); });
      this.btn(doc, 'btn-mode-next', () => { this.modeIdx = (this.modeIdx + 1) % this.modeKeys.length; this.updMenuDisplay(); });
      this.btn(doc, 'btn-size-prev', () => { this.sizeIdx = (this.sizeIdx + this.sizes.length - 1) % this.sizes.length; this.updMenuDisplay(); });
      this.btn(doc, 'btn-size-next', () => { this.sizeIdx = (this.sizeIdx + 1) % this.sizes.length; this.updMenuDisplay(); });
      this.btn(doc, 'btn-diff-prev', () => { this.diffIdx = (this.diffIdx + this.diffs.length - 1) % this.diffs.length; this.updMenuDisplay(); });
      this.btn(doc, 'btn-diff-next', () => { this.diffIdx = (this.diffIdx + 1) % this.diffs.length; this.updMenuDisplay(); });
      this.updMenuDisplay();
    });

    wirePanel('hudP', 'hud', (doc) => {
      this.btn(doc, 'btn-swap', () => {
        if (this.game.swapAvailable && this.game.currentPlayer === 1) {
          // Player manually swaps
          this.game.performSwap();
          this.game.swapAvailable = false;
          this.updHud();
        }
      });
    });

    wirePanel('resultsP', 'results', (doc) => {
      this.btn(doc, 'btn-replay', () => this.startGame());
      this.btn(doc, 'btn-menu', () => { this.effects.clearWinGlow(); this.audio.stopAmbient(); this.showPanel('menu'); });
    });

    wirePanel('settingsP', 'settings', (doc) => {
      this.btn(doc, 'btn-color-prev', () => { this.colorIdx = (this.colorIdx + this.colorKeys.length - 1) % this.colorKeys.length; this.updSettingsDisplay(); this.applyTheme(); this.game.saveSettings(this.modeIdx, this.sizeIdx, this.diffIdx, this.colorIdx, this.audio.muted); });
      this.btn(doc, 'btn-color-next', () => { this.colorIdx = (this.colorIdx + 1) % this.colorKeys.length; this.updSettingsDisplay(); this.applyTheme(); this.game.saveSettings(this.modeIdx, this.sizeIdx, this.diffIdx, this.colorIdx, this.audio.muted); });
      this.btn(doc, 'btn-sound', () => { this.audio.muted = !this.audio.muted; this.updSettingsDisplay(); this.game.saveSettings(this.modeIdx, this.sizeIdx, this.diffIdx, this.colorIdx, this.audio.muted); });
      this.btn(doc, 'btn-back', () => this.showPanel('menu'));
      this.updSettingsDisplay();
    });

    wirePanel('pauseP', 'pause', (doc) => {
      this.btn(doc, 'btn-resume', () => this.showPanel('hud'));
      this.btn(doc, 'btn-restart', () => this.startGame());
      this.btn(doc, 'btn-resign', () => this.resignGame());
      this.btn(doc, 'btn-quit', () => { this.effects.clearWinGlow(); this.audio.stopAmbient(); this.showPanel('menu'); });
    });

    wirePanel('achP', 'achpanel', (doc) => {
      this.btn(doc, 'btn-back', () => this.showPanel('menu'));
      this.btn(doc, 'btn-prev', () => { if (this.achPage > 0) { this.achPage--; this.updAchPanel(); } });
      this.btn(doc, 'btn-next', () => {
        const maxPage = Math.ceil(ACHIEVEMENTS.length / 5) - 1;
        if (this.achPage < maxPage) { this.achPage++; this.updAchPanel(); }
      });
    });

    wirePanel('tutP', 'tutorial', (doc) => {
      this.btn(doc, 'btn-back', () => this.showPanel('menu'));
    });

    wirePanel('statsP', 'stats', (doc) => {
      this.btn(doc, 'btn-back', () => this.showPanel('menu'));
    });
  }

  private btn(doc: UIKitDocument, id: string, cb: () => void) {
    const el = doc.getElementById(id) as UIKit.Text | undefined;
    el?.addEventListener('click', () => { this.audio.sfx('select'); cb(); });
  }

  private txt(key: PanelKey, id: string, text: string) {
    const el = this.docs[key]?.getElementById(id) as UIKit.Text | undefined;
    el?.setProperties({ text });
  }

  showPanel(key: PanelKey) {
    this.visible = key;
    const keys: PanelKey[] = ['menu', 'hud', 'results', 'settings', 'pause', 'achpanel', 'tutorial', 'stats'];
    for (const k of keys) {
      const ent = this.panels[k];
      if (!ent?.object3D) continue;
      const pos = this.positions[k];
      if (k === key) {
        ent.object3D.position.set(pos[0], pos[1], pos[2]);
      } else {
        ent.object3D.position.set(0, -50, 0);
      }
    }
    // Update game system screen state
    if (this.game) {
      this.game.screenState = key === 'hud' ? 'playing' : key;
    }
  }

  private updMenuDisplay() {
    this.txt('menu', 'txt-mode', this.modeNames[this.modeIdx]);
    this.txt('menu', 'txt-size', `${this.sizes[this.sizeIdx]}x${this.sizes[this.sizeIdx]}`);
    this.txt('menu', 'txt-diff', this.diffNames[this.diffIdx]);
  }

  private updSettingsDisplay() {
    this.txt('settings', 'txt-color', this.colorNames[this.colorIdx]);
    this.txt('settings', 'txt-sound', this.audio.muted ? 'OFF' : 'ON');
  }

  private applyTheme() {
    this.game.colorScheme = this.colorKeys[this.colorIdx];
    this.effects.setAccentColor(COLOR_SCHEMES[this.colorKeys[this.colorIdx]].accent);
    this.onThemeChange?.(this.colorIdx);
  }

  private startGame() {
    this.effects.clearWinGlow();
    this.game.startGame(this.modeKeys[this.modeIdx], this.sizes[this.sizeIdx], this.diffs[this.diffIdx]);
    this.audio.startAmbient();
    this.showPanel('hud');
    this.updHud();
    // Persist settings
    this.game.saveSettings(this.modeIdx, this.sizeIdx, this.diffIdx, this.colorIdx, this.audio.muted);
  }

  private onGameStateChange() {
    this.updHud();
    if (this.game.isGameOver) {
      this.showResults();
    }
  }

  private updHud() {
    const g = this.game;
    let turn: string;
    if (g.isGameOver) {
      turn = 'Game Over';
    } else if (g.swapUsed && g.moveHistory.length <= 2) {
      turn = 'AI Swapped! Your Turn';
    } else {
      turn = g.currentPlayer === 1 ? 'Your Turn' : (g.isAIThinking ? 'AI Thinking...' : 'P2 Turn');
    }
    this.txt('hud', 'txt-turn', turn);
    this.txt('hud', 'txt-mode', `${this.modeNames[this.modeIdx]} ${g.boardSize}x${g.boardSize}`);
    this.txt('hud', 'txt-moves', `Moves: ${g.moveCount}`);
    if (g.gameMode === 'speed') {
      const p1Str = g.getFormattedTime(g.p1Time);
      const p2Str = g.getFormattedTime(g.p2Time);
      // Show warning indicator when time is low
      const warn = g.currentPlayer === 1 && g.p1Time <= 15;
      const timerText = warn ? `P1: ${p1Str}  P2: ${p2Str}` : `P1: ${p1Str}  P2: ${p2Str}`;
      this.txt('hud', 'txt-timer', timerText);
    } else {
      this.txt('hud', 'txt-timer', g.getFormattedTime(g.gameElapsed));
    }

    // Show last 3 moves
    const moves = g.moveHistory.slice(-3);
    if (moves.length > 0) {
      const letters = 'ABCDEFGHIJK';
      const parts = moves.map(m => {
        const col = letters[m.q] ?? `${m.q}`;
        return `${m.player === 1 ? 'P1' : 'P2'}:${col}${m.r + 1}`;
      });
      this.txt('hud', 'txt-last-moves', parts.join('  '));
    } else {
      this.txt('hud', 'txt-last-moves', '');
    }

    if (g.gameMode === 'zen') {
      this.txt('hud', 'txt-hint', 'Z = Undo | T = Territory');
    } else if (g.lastMoveStrength > 0 && g.currentPlayer === 2) {
      // Show strength of player's last move
      const str = g.lastMoveStrength >= 2 ? 'Strong move!' : g.lastMoveStrength >= 1 ? 'Good move' : '';
      this.txt('hud', 'txt-hint', str);
    } else {
      this.txt('hud', 'txt-hint', '');
    }

    // Swap button
    if (g.swapAvailable && g.currentPlayer === 1 && !g.isGameOver) {
      this.txt('hud', 'btn-swap', 'SWAP (take AI stone)');
    } else {
      this.txt('hud', 'btn-swap', '');
    }
  }

  private showResults() {
    const g = this.game;
    const winMessages = ['YOU WIN!', 'VICTORY!', 'WELL PLAYED!', 'BRILLIANT!'];
    const loseMessages = ['AI WINS!', 'DEFEATED!', 'TRY AGAIN!'];
    if (g.winner === 1) {
      this.txt('results', 'txt-result', winMessages[Math.floor(Math.random() * winMessages.length)]);
      const isNewBest = g.stats.fastestWin === g.gameElapsed;
      this.txt('results', 'txt-subtitle', isNewBest ? 'New fastest win!' : `${g.moveHistory.filter(m => m.player === 1).length} moves to connect`);
    } else if (g.winner === 2) {
      if (g.gameMode === 'twoplayer') {
        this.txt('results', 'txt-result', 'PLAYER 2 WINS!');
        this.txt('results', 'txt-subtitle', '');
      } else {
        this.txt('results', 'txt-result', loseMessages[Math.floor(Math.random() * loseMessages.length)]);
        this.txt('results', 'txt-subtitle', 'The AI found a path');
      }
    } else {
      this.txt('results', 'txt-result', 'GAME OVER');
      this.txt('results', 'txt-subtitle', '');
    }
    this.txt('results', 'txt-time', g.getFormattedTime(g.gameElapsed));
    this.txt('results', 'txt-total-moves', `${g.moveCount}`);
    // Average time per move
    const avgMove = g.moveCount > 0 ? g.gameElapsed / g.moveCount : 0;
    this.txt('results', 'txt-avg-move', avgMove < 60 ? `${avgMove.toFixed(1)}s` : g.getFormattedTime(avgMove));
    this.txt('results', 'txt-difficulty', `${this.diffNames[this.diffIdx]} | ${g.boardSize}x${g.boardSize}`);
    // Win rate
    const s = g.stats;
    if (s.gamesPlayed > 0) {
      const rate = Math.round((s.wins / s.gamesPlayed) * 100);
      this.txt('results', 'txt-winrate', `Win Rate: ${rate}% (${s.wins}/${s.gamesPlayed})`);
    } else {
      this.txt('results', 'txt-winrate', '');
    }
    // Show any pending achievement
    if (g.pendingAchievement) {
      const ach = ACHIEVEMENTS.find(a => a.id === g.pendingAchievement);
      if (ach) {
        this.txt('results', 'txt-achievement', `[*] ${ach.name}`);
      } else {
        this.txt('results', 'txt-achievement', '');
      }
    } else {
      this.txt('results', 'txt-achievement', '');
    }
    // Difficulty suggestion
    const suggestion = g.getDifficultySuggestion();
    this.txt('results', 'txt-suggest', suggestion);
    this.showPanel('results');
  }

  private showAchNotification(id: string) {
    const ach = ACHIEVEMENTS.find(a => a.id === id);
    if (!ach) return;
    this.txt('hud', 'txt-hint', `Achievement: ${ach.name}!`);
  }

  private updAchPanel() {
    const perPage = 5;
    const start = this.achPage * perPage;
    for (let i = 0; i < perPage; i++) {
      const idx = start + i;
      if (idx < ACHIEVEMENTS.length) {
        const a = ACHIEVEMENTS[idx];
        const unlocked = this.game.unlockedAchievements.has(a.id);
        this.txt('achpanel', `txt-ach-${i + 1}`, `${unlocked ? '[*]' : '[ ]'} ${a.name}`);
        this.txt('achpanel', `txt-ach-desc-${i + 1}`, a.desc);
      } else {
        this.txt('achpanel', `txt-ach-${i + 1}`, '');
        this.txt('achpanel', `txt-ach-desc-${i + 1}`, '');
      }
    }
    const maxPage = Math.ceil(ACHIEVEMENTS.length / perPage) - 1;
    this.txt('achpanel', 'txt-page', `${this.achPage + 1} / ${maxPage + 1}`);
  }

  private updStatsPanel() {
    const s = this.game.stats;
    this.txt('stats', 'txt-played-val', `${s.gamesPlayed}`);
    this.txt('stats', 'txt-wins-val', `${s.wins}`);
    this.txt('stats', 'txt-losses-val', `${s.losses}`);
    this.txt('stats', 'txt-streak-val', `${s.winStreak}`);
    this.txt('stats', 'txt-best-streak', `Best: ${s.bestStreak}`);
    this.txt('stats', 'txt-fastest', `Fastest Win: ${s.fastestWin > 0 ? this.game.getFormattedTime(s.fastestWin) : '--'}`);
    const achCount = this.game.unlockedAchievements.size;
    this.txt('stats', 'txt-achievements', `Achievements: ${achCount} / ${ACHIEVEMENTS.length}`);

    // Per-difficulty win rates
    for (const diff of ['easy', 'medium', 'hard']) {
      const key = diff === 'medium' ? 'txt-med-rate' : `txt-${diff}-rate`;
      const d = s.byDifficulty[diff];
      if (d && d.played > 0) {
        const rate = Math.round((d.won / d.played) * 100);
        this.txt('stats', key, `${rate}% (${d.won}/${d.played})`);
      } else {
        this.txt('stats', key, '--');
      }
    }

    // Per-size win rates
    for (const size of [7, 9, 11]) {
      const sk = `${size}x${size}`;
      const key = `txt-${sk}-rate`;
      const d = s.bySize[sk];
      if (d && d.played > 0) {
        const rate = Math.round((d.won / d.played) * 100);
        this.txt('stats', key, `${rate}% (${d.won}/${d.played})`);
      } else {
        this.txt('stats', key, '--');
      }
    }

    // Game history (last 5)
    const hist = this.game.gameHistory;
    for (let i = 0; i < 5; i++) {
      const idx = hist.length - 1 - i;
      if (idx >= 0) {
        const h = hist[idx];
        const result = h.won ? 'W' : 'L';
        const time = this.game.getFormattedTime(h.time);
        this.txt('stats', `txt-hist-${i + 1}`, `${result} | ${h.diff} ${h.size}x${h.size} | ${time} | ${h.moves} moves`);
      } else {
        this.txt('stats', `txt-hist-${i + 1}`, '--');
      }
    }
  }

  update(delta: number) {
    // Update HUD periodically
    if (this.visible === 'hud' && !this.game.isGameOver) {
      this.hudTimer += delta;
      if (this.hudTimer > 0.25) {
        this.hudTimer = 0;
        this.updHud();
      }
    }

    // Keyboard pause
    if (this.game && this.visible === 'hud' && !this.game.isGameOver) {
      if (this.input.keyboard.getKeyDown('Escape')) {
        this.showPanel('pause');
      }
    }

    // XR pause (menu button or B)
    const rp = this.input.xr?.gamepads?.right;
    if (rp && this.visible === 'hud' && !this.game.isGameOver) {
      if (rp.getButtonDown(InputComponent.B_Button)) {
        this.showPanel('pause');
      }
    }
  }
}
