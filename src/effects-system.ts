import {
  createSystem,
  Mesh,
  SphereGeometry,
  MeshStandardMaterial,
  Color,
  Group,
  BufferGeometry,
  Float32BufferAttribute,
  PointsMaterial,
  Points,
  LineBasicMaterial,
  Line,
  BoxGeometry,
} from '@iwsdk/core';

export class EffectsSystem extends createSystem({}) {
  private orbGroup!: Group;
  private orbs: Mesh[] = [];
  private particles: { mesh: Mesh; vx: number; vy: number; vz: number; life: number }[] = [];
  private winGlowMeshes: Mesh[] = [];
  private accentColor = '#00ffff';
  // Starfield
  private stars: Points | null = null;
  private starSpeeds: Float32Array | null = null;
  // Connection bars between same-color stones
  private connectionLines: Mesh[] = [];
  private connectionGroup!: Group;
  // Threat path overlay
  private threatGroup!: Group;
  private threatLines: Line[] = [];
  private threatDots: Mesh[] = [];

  init() {
    this.orbGroup = new Group();
    this.world.scene.add(this.orbGroup);
    this.createAmbientOrbs();
    this.createStarfield();
    this.connectionGroup = new Group();
    this.world.scene.add(this.connectionGroup);
    this.threatGroup = new Group();
    this.world.scene.add(this.threatGroup);
  }

  // === Starfield background ===
  private createStarfield() {
    const count = 400;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    this.starSpeeds = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      const i3 = i * 3;
      positions[i3] = (Math.random() - 0.5) * 40;
      positions[i3 + 1] = Math.random() * 15 + 1;
      positions[i3 + 2] = (Math.random() - 0.5) * 40 - 5;
      // Vary star colors between white, cyan, and pale blue
      const r = 0.6 + Math.random() * 0.4;
      const g = 0.7 + Math.random() * 0.3;
      const b = 0.9 + Math.random() * 0.1;
      colors[i3] = r;
      colors[i3 + 1] = g;
      colors[i3 + 2] = b;
      this.starSpeeds[i] = 0.2 + Math.random() * 0.8;
    }

    const geo = new BufferGeometry();
    geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
    geo.setAttribute('color', new Float32BufferAttribute(colors, 3));

    const mat = new PointsMaterial({
      size: 0.06,
      vertexColors: true,
      transparent: true,
      opacity: 0.8,
    });

    this.stars = new Points(geo, mat);
    this.world.scene.add(this.stars);
  }

  private animateStarfield(time: number) {
    if (!this.stars || !this.starSpeeds) return;
    const positions = this.stars.geometry.attributes.position;
    const arr = positions.array as Float32Array;
    const count = arr.length / 3;
    for (let i = 0; i < count; i++) {
      const i3 = i * 3;
      // Slow twinkle by modulating y slightly
      arr[i3 + 1] += Math.sin(time * this.starSpeeds[i] + i) * 0.0003;
    }
    positions.needsUpdate = true;
  }

  // === Connection lines between adjacent same-color stones ===
  updateConnections(
    board: number[][],
    boardSize: number,
    hexToWorld: (q: number, r: number) => [number, number, number],
    boardGroup: Group,
    colorScheme: { p1: string; p2: string }
  ) {
    // Clear old lines
    while (this.connectionGroup.children.length > 0) {
      this.connectionGroup.remove(this.connectionGroup.children[0]);
    }
    this.connectionLines = [];

    // Match board group transform
    this.connectionGroup.position.copy(boardGroup.position);
    this.connectionGroup.rotation.copy(boardGroup.rotation);
    this.connectionGroup.scale.copy(boardGroup.scale);

    const dirs: [number, number][] = [[1, 0], [0, 1], [1, -1]]; // Only 3 dirs to avoid duplicates

    for (let r = 0; r < boardSize; r++) {
      for (let q = 0; q < boardSize; q++) {
        const owner = board[r][q];
        if (owner === 0) continue;
        const color = owner === 1 ? colorScheme.p1 : colorScheme.p2;
        const [x1, y1, z1] = hexToWorld(q, r);

        for (const [dq, dr] of dirs) {
          const nq = q + dq, nr = r + dr;
          if (nq >= 0 && nq < boardSize && nr >= 0 && nr < boardSize && board[nr][nq] === owner) {
            const [x2, y2, z2] = hexToWorld(nq, nr);
            // Use a thin box instead of a line for better visibility
            const dx = x2 - x1, dz = z2 - z1;
            const len = Math.sqrt(dx * dx + dz * dz);
            const angle = Math.atan2(dx, dz);
            const barGeo = new BoxGeometry(0.02, 0.01, len, 1, 1, 1);
            const barMat = new MeshStandardMaterial({
              color: new Color(color),
              emissive: new Color(color),
              emissiveIntensity: 0.6,
              transparent: true,
              opacity: 0.4,
            });
            const bar = new Mesh(barGeo, barMat);
            bar.position.set((x1 + x2) / 2, 0.09, (z1 + z2) / 2);
            bar.rotation.y = angle;
            this.connectionGroup.add(bar);
            this.connectionLines.push(bar as any);
          }
        }
      }
    }
  }

  setAccentColor(c: string) { this.accentColor = c; this.updateOrbColors(); }

  // === Threat path overlay ===
  updateThreatPaths(
    p1Path: { q: number; r: number }[],
    p2Path: { q: number; r: number }[],
    board: number[][],
    hexToWorld: (q: number, r: number) => [number, number, number],
    boardGroup: Group,
    colorScheme: { p1: string; p2: string }
  ) {
    // Clear old threat visuals
    while (this.threatGroup.children.length > 0) {
      this.threatGroup.remove(this.threatGroup.children[0]);
    }
    this.threatLines = [];
    this.threatDots = [];

    this.threatGroup.position.copy(boardGroup.position);
    this.threatGroup.rotation.copy(boardGroup.rotation);
    this.threatGroup.scale.copy(boardGroup.scale);

    const renderPath = (path: { q: number; r: number }[], color: string, owner: number) => {
      for (let i = 0; i < path.length - 1; i++) {
        const [x1, y1, z1] = hexToWorld(path[i].q, path[i].r);
        const [x2, y2, z2] = hexToWorld(path[i + 1].q, path[i + 1].r);
        const geo = new BufferGeometry();
        const pts = new Float32Array([x1, y1 + 0.05, z1, x2, y2 + 0.05, z2]);
        geo.setAttribute('position', new Float32BufferAttribute(pts, 3));
        const mat = new LineBasicMaterial({
          color: new Color(color),
          transparent: true,
          opacity: 0.12,
        });
        const line = new Line(geo, mat);
        this.threatGroup.add(line);
        this.threatLines.push(line);
      }

      // Show dots on empty cells in the path (potential moves)
      const dotGeo = new SphereGeometry(0.035, 6, 6);
      for (const cell of path) {
        if (board[cell.r][cell.q] === 0) {
          const [x, , z] = hexToWorld(cell.q, cell.r);
          const dotMat = new MeshStandardMaterial({
            color: new Color(color),
            emissive: new Color(color),
            emissiveIntensity: 0.4,
            transparent: true,
            opacity: 0.15,
          });
          const dot = new Mesh(dotGeo, dotMat);
          dot.position.set(x, 0.05, z);
          this.threatGroup.add(dot);
          this.threatDots.push(dot);
        }
      }
    };

    if (p1Path.length > 1) renderPath(p1Path, colorScheme.p1, 1);
    if (p2Path.length > 1) renderPath(p2Path, colorScheme.p2, 2);
  }

  createAmbientOrbs() {
    const geo = new SphereGeometry(0.03, 8, 8);
    for (let i = 0; i < 30; i++) {
      const mat = new MeshStandardMaterial({
        color: new Color(this.accentColor),
        emissive: new Color(this.accentColor),
        emissiveIntensity: 0.8,
        transparent: true,
        opacity: 0.4,
      });
      const orb = new Mesh(geo, mat);
      orb.position.set(
        (Math.random() - 0.5) * 6,
        Math.random() * 3 + 0.5,
        (Math.random() - 0.5) * 6 - 2
      );
      (orb as any)._baseY = orb.position.y;
      (orb as any)._phase = Math.random() * Math.PI * 2;
      (orb as any)._speed = 0.3 + Math.random() * 0.5;
      this.orbGroup.add(orb);
      this.orbs.push(orb);
    }
  }

  updateOrbColors() {
    const c = new Color(this.accentColor);
    for (const orb of this.orbs) {
      (orb.material as MeshStandardMaterial).color.copy(c);
      (orb.material as MeshStandardMaterial).emissive.copy(c);
    }
  }

  spawnBurst(x: number, y: number, z: number, color: string) {
    const geo = new SphereGeometry(0.02, 6, 6);
    for (let i = 0; i < 12; i++) {
      const mat = new MeshStandardMaterial({
        color: new Color(color),
        emissive: new Color(color),
        emissiveIntensity: 1.0,
        transparent: true,
        opacity: 1.0,
      });
      const p = new Mesh(geo, mat);
      p.position.set(x, y, z);
      this.world.scene.add(p);
      const angle = Math.random() * Math.PI * 2;
      const speed = 0.5 + Math.random() * 1.5;
      this.particles.push({
        mesh: p,
        vx: Math.cos(angle) * speed * 0.3,
        vy: 0.5 + Math.random() * 1.0,
        vz: Math.sin(angle) * speed * 0.3,
        life: 1.0,
      });
    }
  }

  showWinPath(path: { q: number; r: number }[], hexToWorld: (q: number, r: number) => [number, number, number], color: string, boardGroup: Group) {
    this.clearWinGlow();
    const geo = new SphereGeometry(0.18, 16, 16);
    for (const cell of path) {
      const [x, y, z] = hexToWorld(cell.q, cell.r);
      const mat = new MeshStandardMaterial({
        color: new Color(color),
        emissive: new Color(color),
        emissiveIntensity: 1.2,
        transparent: true,
        opacity: 0.6,
      });
      const glow = new Mesh(geo, mat);
      glow.position.set(x, y + 0.08, z);
      boardGroup.add(glow);
      this.winGlowMeshes.push(glow);
    }

    // Confetti burst celebration
    this.spawnConfetti(boardGroup.position.x, boardGroup.position.y + 0.5, boardGroup.position.z, color);
  }

  spawnConfetti(x: number, y: number, z: number, baseColor: string) {
    const geo = new SphereGeometry(0.015, 4, 4);
    const colors = [baseColor, '#ffffff', '#ffcc00', '#ff66ff', '#66ffcc'];
    for (let i = 0; i < 40; i++) {
      const c = colors[Math.floor(Math.random() * colors.length)];
      const mat = new MeshStandardMaterial({
        color: new Color(c),
        emissive: new Color(c),
        emissiveIntensity: 0.8,
        transparent: true,
        opacity: 1.0,
      });
      const p = new Mesh(geo, mat);
      p.position.set(x + (Math.random() - 0.5) * 0.5, y, z + (Math.random() - 0.5) * 0.5);
      this.world.scene.add(p);
      const angle = Math.random() * Math.PI * 2;
      const upAngle = Math.random() * Math.PI * 0.4 + Math.PI * 0.1;
      const speed = 1.5 + Math.random() * 2.5;
      this.particles.push({
        mesh: p,
        vx: Math.cos(angle) * Math.sin(upAngle) * speed * 0.5,
        vy: Math.cos(upAngle) * speed,
        vz: Math.sin(angle) * Math.sin(upAngle) * speed * 0.5,
        life: 1.5 + Math.random() * 0.5,
      });
    }
  }

  clearWinGlow() {
    for (const m of this.winGlowMeshes) {
      m.parent?.remove(m);
    }
    this.winGlowMeshes = [];
  }

  update(delta: number) {
    const t = Date.now() * 0.001;
    // Animate orbs
    for (const orb of this.orbs) {
      const baseY = (orb as any)._baseY as number;
      const phase = (orb as any)._phase as number;
      const speed = (orb as any)._speed as number;
      orb.position.y = baseY + Math.sin(t * speed + phase) * 0.15;
      (orb.material as MeshStandardMaterial).opacity = 0.2 + Math.sin(t * speed * 1.5 + phase) * 0.15;
    }

    // Animate starfield
    this.animateStarfield(t);

    // Animate particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= delta * 1.5;
      if (p.life <= 0) {
        this.world.scene.remove(p.mesh);
        this.particles.splice(i, 1);
        continue;
      }
      p.mesh.position.x += p.vx * delta;
      p.mesh.position.y += p.vy * delta;
      p.mesh.position.z += p.vz * delta;
      p.vy -= 2.0 * delta;
      (p.mesh.material as MeshStandardMaterial).opacity = p.life;
    }

    // Animate win glow
    for (let i = 0; i < this.winGlowMeshes.length; i++) {
      const m = this.winGlowMeshes[i];
      (m.material as MeshStandardMaterial).opacity = 0.4 + Math.sin(t * 3 + i * 0.5) * 0.25;
      m.scale.setScalar(1.0 + Math.sin(t * 2 + i * 0.3) * 0.1);
    }

    // Animate connection bar opacity pulse
    for (let i = 0; i < this.connectionLines.length; i++) {
      const bar = this.connectionLines[i];
      (bar.material as MeshStandardMaterial).opacity = 0.3 + Math.sin(t * 1.5 + i * 0.7) * 0.12;
      (bar.material as MeshStandardMaterial).emissiveIntensity = 0.4 + Math.sin(t * 2 + i * 0.5) * 0.3;
    }

    // Animate threat path dots and lines
    for (let i = 0; i < this.threatDots.length; i++) {
      const dot = this.threatDots[i];
      (dot.material as MeshStandardMaterial).opacity = 0.1 + Math.sin(t * 2 + i * 0.9) * 0.06;
    }
    for (let i = 0; i < this.threatLines.length; i++) {
      const line = this.threatLines[i];
      (line.material as LineBasicMaterial).opacity = 0.08 + Math.sin(t * 2 + i * 0.5) * 0.04;
    }
  }
}
