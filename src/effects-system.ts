import {
  createSystem,
  Mesh,
  SphereGeometry,
  MeshStandardMaterial,
  Color,
  Group,
} from '@iwsdk/core';

export class EffectsSystem extends createSystem({}) {
  private orbGroup!: Group;
  private orbs: Mesh[] = [];
  private particles: { mesh: Mesh; vx: number; vy: number; vz: number; life: number }[] = [];
  private winGlowMeshes: Mesh[] = [];
  private accentColor = '#00ffff';

  init() {
    this.orbGroup = new Group();
    this.world.scene.add(this.orbGroup);
    this.createAmbientOrbs();
  }

  setAccentColor(c: string) { this.accentColor = c; this.updateOrbColors(); }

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
  }
}
