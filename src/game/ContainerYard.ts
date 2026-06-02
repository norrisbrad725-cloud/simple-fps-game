import * as THREE from 'three';
import { arenaBounds, arenaColliders, spawnPoints, type RectCollider } from '../shared/protocol';

type YardMaterials = {
  asphalt: THREE.MeshStandardMaterial;
  concrete: THREE.MeshStandardMaterial;
  containerRed: THREE.MeshStandardMaterial;
  containerBlue: THREE.MeshStandardMaterial;
  containerYellow: THREE.MeshStandardMaterial;
  containerGreen: THREE.MeshStandardMaterial;
  barrier: THREE.MeshStandardMaterial;
  metal: THREE.MeshStandardMaterial;
  light: THREE.MeshBasicMaterial;
  spawn: THREE.MeshBasicMaterial;
};

export class ContainerYard {
  readonly colliders: RectCollider[] = arenaColliders;
  readonly spawnPoints = spawnPoints;
  private scene: THREE.Scene;
  private materials: YardMaterials;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.materials = this.createMaterials();
  }

  build(): void {
    this.scene.clear();
    this.scene.background = new THREE.Color('#9aa1a2');
    this.scene.fog = new THREE.Fog('#9aa1a2', 52, 132);
    this.createLighting();
    this.createGround();
    this.createBoundary();
    this.createContainers();
    this.createBarriers();
    this.createYardDetails();
    this.createSpawnPads();
  }

  isBlocked(x: number, z: number, radius = 0.44): boolean {
    if (
      x - radius < arenaBounds.x1 ||
      x + radius > arenaBounds.x2 ||
      z - radius < arenaBounds.z1 ||
      z + radius > arenaBounds.z2
    ) {
      return true;
    }

    return this.colliders.some(
      (rect) => x + radius > rect.x1 && x - radius < rect.x2 && z + radius > rect.z1 && z - radius < rect.z2,
    );
  }

  private createMaterials(): YardMaterials {
    return {
      asphalt: new THREE.MeshStandardMaterial({
        color: '#252a2c',
        map: this.createAsphaltTexture(),
        roughness: 0.93,
        metalness: 0.02,
      }),
      concrete: new THREE.MeshStandardMaterial({ color: '#777d7d', roughness: 0.86 }),
      containerRed: new THREE.MeshStandardMaterial({
        color: '#8f2f2a',
        map: this.createContainerTexture('#8f2f2a', '#5d201d'),
        roughness: 0.62,
        metalness: 0.28,
      }),
      containerBlue: new THREE.MeshStandardMaterial({
        color: '#245b7d',
        map: this.createContainerTexture('#245b7d', '#17384e'),
        roughness: 0.62,
        metalness: 0.28,
      }),
      containerYellow: new THREE.MeshStandardMaterial({
        color: '#a68431',
        map: this.createContainerTexture('#a68431', '#6e571f'),
        roughness: 0.62,
        metalness: 0.28,
      }),
      containerGreen: new THREE.MeshStandardMaterial({
        color: '#386946',
        map: this.createContainerTexture('#386946', '#23442d'),
        roughness: 0.62,
        metalness: 0.28,
      }),
      barrier: new THREE.MeshStandardMaterial({ color: '#a0a39f', roughness: 0.84 }),
      metal: new THREE.MeshStandardMaterial({ color: '#4b5254', roughness: 0.48, metalness: 0.5 }),
      light: new THREE.MeshBasicMaterial({ color: '#fff1c4', toneMapped: false }),
      spawn: new THREE.MeshBasicMaterial({ color: '#f6e27a', transparent: true, opacity: 0.32 }),
    };
  }

  private createLighting(): void {
    this.scene.add(new THREE.HemisphereLight('#d9e5ef', '#4a4b42', 1.1));
    const sun = new THREE.DirectionalLight('#fff1d0', 1.55);
    sun.position.set(-24, 34, 18);
    this.scene.add(sun);

    const towers: Array<[number, number]> = [
      [-42, -30],
      [42, -30],
      [-42, 30],
      [42, 30],
    ];
    towers.forEach(([x, z]) => {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 8, 10), this.materials.metal);
      pole.position.set(x, 4, z);
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.28, 0.5), this.materials.light);
      lamp.position.set(x, 8.1, z);
      const light = new THREE.PointLight('#ffe4a3', 1.4, 30, 1.7);
      light.position.set(x, 7.7, z);
      this.scene.add(pole, lamp, light);
    });
  }

  private createGround(): void {
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(arenaBounds.x2 - arenaBounds.x1, arenaBounds.z2 - arenaBounds.z1),
      this.materials.asphalt,
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.scene.add(ground);

    const lineMaterial = new THREE.MeshBasicMaterial({ color: '#d8c65a', transparent: true, opacity: 0.82 });
    for (let z = -24; z <= 24; z += 16) {
      const line = new THREE.Mesh(new THREE.BoxGeometry(74, 0.025, 0.12), lineMaterial);
      line.position.set(0, 0.028, z);
      this.scene.add(line);
    }
  }

  private createBoundary(): void {
    const fenceMaterial = this.materials.metal;
    const posts: Array<[number, number]> = [];
    for (let x = arenaBounds.x1; x <= arenaBounds.x2; x += 6) {
      posts.push([x, arenaBounds.z1], [x, arenaBounds.z2]);
    }
    for (let z = arenaBounds.z1; z <= arenaBounds.z2; z += 6) {
      posts.push([arenaBounds.x1, z], [arenaBounds.x2, z]);
    }
    posts.forEach(([x, z]) => {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 3.2, 8), fenceMaterial);
      post.position.set(x, 1.6, z);
      this.scene.add(post);
    });

    this.addFenceRail(0, 1.4, arenaBounds.z1, arenaBounds.x2 - arenaBounds.x1, 0);
    this.addFenceRail(0, 2.5, arenaBounds.z1, arenaBounds.x2 - arenaBounds.x1, 0);
    this.addFenceRail(0, 1.4, arenaBounds.z2, arenaBounds.x2 - arenaBounds.x1, 0);
    this.addFenceRail(0, 2.5, arenaBounds.z2, arenaBounds.x2 - arenaBounds.x1, 0);
    this.addFenceRail(arenaBounds.x1, 1.4, 0, arenaBounds.z2 - arenaBounds.z1, Math.PI / 2);
    this.addFenceRail(arenaBounds.x1, 2.5, 0, arenaBounds.z2 - arenaBounds.z1, Math.PI / 2);
    this.addFenceRail(arenaBounds.x2, 1.4, 0, arenaBounds.z2 - arenaBounds.z1, Math.PI / 2);
    this.addFenceRail(arenaBounds.x2, 2.5, 0, arenaBounds.z2 - arenaBounds.z1, Math.PI / 2);
  }

  private createContainers(): void {
    const mats = [
      this.materials.containerRed,
      this.materials.containerBlue,
      this.materials.containerYellow,
      this.materials.containerGreen,
    ];
    this.colliders.forEach((rect, index) => {
      const width = rect.x2 - rect.x1;
      const depth = rect.z2 - rect.z1;
      const centerX = rect.x1 + width / 2;
      const centerZ = rect.z1 + depth / 2;
      const isCentral = index === 0;
      const height = isCentral ? 5.2 : index % 4 === 0 ? 4.8 : 2.6;
      const container = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), mats[index % mats.length]);
      container.position.set(centerX, height / 2, centerZ);
      this.scene.add(container);

      const trim = new THREE.Mesh(new THREE.BoxGeometry(width + 0.08, 0.12, depth + 0.08), this.materials.metal);
      trim.position.set(centerX, height + 0.08, centerZ);
      this.scene.add(trim);
    });
  }

  private createBarriers(): void {
    const barriers: Array<[number, number, number]> = [
      [-12, -8, 0],
      [12, 8, Math.PI],
      [-30, -17, Math.PI / 2],
      [30, 17, Math.PI / 2],
      [0, -15, 0],
      [0, 15, 0],
    ];
    barriers.forEach(([x, z, rotationY]) => {
      const barrier = new THREE.Group();
      const base = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.8, 0.55), this.materials.barrier);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.22, 0.42), this.materials.concrete);
      cap.position.y = 0.5;
      barrier.add(base, cap);
      barrier.position.set(x, 0.4, z);
      barrier.rotation.y = rotationY;
      this.scene.add(barrier);
    });
  }

  private createYardDetails(): void {
    const truckBody = new THREE.Mesh(new THREE.BoxGeometry(6.8, 2.2, 2.5), this.materials.containerBlue);
    truckBody.position.set(-8, 1.1, 30.8);
    const cab = new THREE.Mesh(new THREE.BoxGeometry(2.5, 2.1, 2.4), this.materials.containerRed);
    cab.position.set(-13, 1.05, 30.8);
    this.scene.add(truckBody, cab);

    for (let i = 0; i < 7; i += 1) {
      const tire = new THREE.Mesh(new THREE.TorusGeometry(0.52, 0.16, 8, 18), this.materials.metal);
      tire.position.set(18 + i * 0.52, 0.52, -30.3);
      tire.rotation.x = Math.PI / 2;
      this.scene.add(tire);
    }

    const craneRail = new THREE.Mesh(new THREE.BoxGeometry(70, 0.22, 0.3), this.materials.metal);
    craneRail.position.set(0, 7.2, -33.2);
    const craneLegA = new THREE.Mesh(new THREE.BoxGeometry(0.45, 7.2, 0.45), this.materials.metal);
    const craneLegB = craneLegA.clone();
    craneLegA.position.set(-32, 3.6, -33.2);
    craneLegB.position.set(32, 3.6, -33.2);
    this.scene.add(craneRail, craneLegA, craneLegB);
  }

  private createSpawnPads(): void {
    this.spawnPoints.forEach(([x, , z]) => {
      const pad = new THREE.Mesh(new THREE.RingGeometry(1.2, 1.7, 32), this.materials.spawn);
      pad.position.set(x, 0.04, z);
      pad.rotation.x = -Math.PI / 2;
      this.scene.add(pad);
    });
  }

  private addFenceRail(x: number, y: number, z: number, length: number, rotationY: number): void {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(length, 0.06, 0.08), this.materials.metal);
    rail.position.set(x, y, z);
    rail.rotation.y = rotationY;
    this.scene.add(rail);
  }

  private createAsphaltTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Could not create asphalt texture.');
    }
    ctx.fillStyle = '#252a2c';
    ctx.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 2200; i += 1) {
      const shade = Math.floor(42 + Math.random() * 48);
      ctx.fillStyle = `rgba(${shade}, ${shade}, ${shade}, 0.28)`;
      ctx.fillRect(Math.random() * 512, Math.random() * 512, 1.5, 1.5);
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(10, 8);
    return texture;
  }

  private createContainerTexture(base: string, shadow: string): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Could not create container texture.');
    }
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, 512, 256);
    ctx.fillStyle = shadow;
    for (let x = 18; x < 512; x += 34) {
      ctx.fillRect(x, 0, 7, 256);
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      ctx.fillRect(x + 7, 0, 3, 256);
      ctx.fillStyle = shadow;
    }
    ctx.strokeStyle = 'rgba(0,0,0,0.32)';
    ctx.lineWidth = 10;
    ctx.strokeRect(8, 8, 496, 240);
    ctx.lineWidth = 3;
    for (let y = 52; y < 240; y += 58) {
      ctx.beginPath();
      ctx.moveTo(10, y);
      ctx.lineTo(502, y);
      ctx.stroke();
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  }
}
