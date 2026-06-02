import * as THREE from 'three';
import type { InputPayload } from '../shared/protocol';
import type { ContainerYard } from './ContainerYard';

export class PlayerController {
  readonly camera: THREE.PerspectiveCamera;
  private canvas: HTMLCanvasElement;
  private arena: ContainerYard;
  private keys = new Set<string>();
  private yaw = 0;
  private pitch = 0;
  private height = 1.7;
  private locked = false;
  private ads = false;
  private fireCallback?: () => void;
  private reloadCallback?: () => void;

  constructor(camera: THREE.PerspectiveCamera, canvas: HTMLCanvasElement, arena: ContainerYard) {
    this.camera = camera;
    this.canvas = canvas;
    this.arena = arena;
    this.bindEvents();
    this.applyRotation();
  }

  requestLock(): void {
    const lockResult = this.canvas.requestPointerLock();
    if (lockResult instanceof Promise) {
      lockResult.catch(() => undefined);
    }
  }

  setPose(x: number, y: number, z: number, yaw?: number, pitch?: number): void {
    this.camera.position.set(x, y, z);
    this.height = y;
    if (!this.locked) {
      this.yaw = yaw ?? this.yaw;
      this.pitch = pitch ?? this.pitch;
      this.applyRotation();
    }
  }

  updateLocal(dt: number): void {
    const input = this.getInput();
    const desiredHeight = input.crouch ? 1.18 : 1.7;
    this.height = THREE.MathUtils.lerp(this.height, desiredHeight, Math.min(1, dt * 12));
    const speed = (input.sprint ? 9.4 : 7.0) * (input.crouch ? 0.58 : 1) * (input.ads ? 0.76 : 1);
    const forward = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    const move = new THREE.Vector3();

    if (input.forward) move.add(forward);
    if (input.backward) move.sub(forward);
    if (input.right) move.add(right);
    if (input.left) move.sub(right);
    if (move.lengthSq() > 0) {
      move.normalize().multiplyScalar(speed * dt);
      const nextX = this.camera.position.x + move.x;
      const nextZ = this.camera.position.z + move.z;
      if (!this.arena.isBlocked(nextX, this.camera.position.z, input.crouch ? 0.36 : 0.44)) {
        this.camera.position.x = nextX;
      }
      if (!this.arena.isBlocked(this.camera.position.x, nextZ, input.crouch ? 0.36 : 0.44)) {
        this.camera.position.z = nextZ;
      }
    }
    this.camera.position.y = this.height;
  }

  getInput(): InputPayload {
    return {
      forward: this.keys.has('KeyW'),
      backward: this.keys.has('KeyS'),
      left: this.keys.has('KeyA'),
      right: this.keys.has('KeyD'),
      sprint: this.keys.has('ShiftLeft') || this.keys.has('ShiftRight'),
      crouch: this.keys.has('KeyC') || this.keys.has('ControlLeft') || this.keys.has('ControlRight'),
      yaw: this.yaw,
      pitch: this.pitch,
      ads: this.ads,
    };
  }

  onFire(callback: () => void): void {
    this.fireCallback = callback;
  }

  onReload(callback: () => void): void {
    this.reloadCallback = callback;
  }

  getForwardDirection(): THREE.Vector3 {
    const direction = new THREE.Vector3();
    this.camera.getWorldDirection(direction);
    return direction.normalize();
  }

  addRecoil(amount: number): void {
    this.pitch = THREE.MathUtils.clamp(this.pitch + amount, -1.35, 1.35);
    this.applyRotation();
  }

  isLocked(): boolean {
    return this.locked;
  }

  private bindEvents(): void {
    this.canvas.addEventListener('click', () => {
      if (!this.locked) {
        this.requestLock();
      }
    });
    this.canvas.addEventListener('contextmenu', (event) => event.preventDefault());
    this.canvas.addEventListener('mousedown', (event) => {
      if (!this.locked) {
        return;
      }
      if (event.button === 0) {
        this.fireCallback?.();
      }
      if (event.button === 2) {
        this.ads = true;
      }
    });
    this.canvas.addEventListener('mouseup', (event) => {
      if (event.button === 2) {
        this.ads = false;
      }
    });
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.canvas;
    });
    document.addEventListener('mousemove', (event) => {
      if (!this.locked) {
        return;
      }
      const sensitivity = this.ads ? 0.00135 : 0.0021;
      this.yaw -= event.movementX * sensitivity;
      this.pitch -= event.movementY * sensitivity;
      this.pitch = THREE.MathUtils.clamp(this.pitch, -1.35, 1.35);
      this.applyRotation();
    });
    document.addEventListener('keydown', (event) => {
      this.keys.add(event.code);
      if (event.code === 'KeyR') {
        this.reloadCallback?.();
      }
    });
    document.addEventListener('keyup', (event) => {
      this.keys.delete(event.code);
    });
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.ads = false;
    });
  }

  private applyRotation(): void {
    this.camera.rotation.order = 'YXZ';
    this.camera.rotation.y = this.yaw;
    this.camera.rotation.x = this.pitch;
  }
}
