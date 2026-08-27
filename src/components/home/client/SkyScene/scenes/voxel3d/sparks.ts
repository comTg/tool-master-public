// 萤火：一片会飘会明灭的加性小方块（方案 §6 草原与森林两行的「萤火」）。
//
// 抽出来的理由是**加性混合能不能用，取决于它在地平线的哪一侧**——
// 这条规律很容易踩错，写在一处比两处强：
//
//   萤火全在地平线**以下**（贴着地面），那一带的画布已经被地形填成不透明的了，
//   所以往上加光就是加光。而地平线**以上**（极光）的画布是透明的，
//   加性混合会把 dst.a 一起顶到 1，整片光把星空挡掉——那种效果只能走 DOM 层，
//   原因写在 GlacierAurora.tsx 顶部。

import {
  AdditiveBlending,
  BoxGeometry,
  type Color,
  InstancedMesh,
  type InstancedMesh as InstancedMeshType,
  Matrix4,
  MeshBasicMaterial,
  Quaternion,
  Vector3,
} from "three";
import { Color as ThreeColor } from "three";

const matrix = new Matrix4();
const quat = new Quaternion();
const pos = new Vector3();
const box = new Vector3();
const tmp = new ThreeColor();

export interface SparkField {
  mesh: InstancedMeshType;
  /** 重涂一帧。`strength` 为 0 时整层隐藏，连实例都不写 */
  paint(t: number, strength: number, color: Color): void;
  dispose(): void;
}

/**
 * @param spots 每只萤火的静止位置与相位种子，四个一组：x, y, z, seed(0~1)
 * @param size  单只的边长（世界单位）。0.34 在 40 格处约占画面高的 0.8%——
 *              再大就读成飞过的白纸片，再小在移动端会被抗锯齿吃掉
 */
export function createSparks(spots: Float32Array, size = 0.34): SparkField {
  const count = Math.floor(spots.length / 4);
  const mesh = new InstancedMesh(
    new BoxGeometry(1, 1, 1),
    // 加性 + 不写深度：这一层只往画面里加光，不参与遮挡
    new MeshBasicMaterial({ color: 0xffffff, transparent: true, blending: AdditiveBlending, depthWrite: false }),
    Math.max(1, count),
  );
  mesh.count = count;
  mesh.castShadow = false;
  mesh.receiveShadow = false;

  return {
    mesh,
    paint(t, strength, color) {
      const visible = strength > 0.02;
      mesh.visible = visible;
      if (!visible) return;
      for (let i = 0; i < count; i++) {
        const ph = spots[i * 4 + 3] * 6.283;
        /**
         * 明灭用 `max(0, sin)³` 而不是 `0.5 + 0.5sin`。
         *
         * 后者是"一直亮着、忽明忽暗"，读成一排小灯；三次幂之后大半个周期是暗的，
         * 只在很短的一段里冲到最亮——那才是萤火"一闪一闪"的样子。
         */
        const blink = Math.max(0, Math.sin(t * 0.85 + ph)) ** 3;
        box.set(size, size, size);
        // 三条不同周期的慢飘。同周期会让整片萤火像一块布一起晃
        pos.set(
          spots[i * 4] + Math.sin(t * 0.21 + ph) * 1.6,
          spots[i * 4 + 1] + 0.6 + Math.sin(t * 0.31 + ph * 1.7) * 0.7,
          spots[i * 4 + 2] + Math.cos(t * 0.17 + ph) * 1.2,
        );
        matrix.compose(pos, quat, box);
        mesh.setMatrixAt(i, matrix);
        tmp.copy(color).multiplyScalar(strength * blink);
        mesh.setColorAt(i, tmp);
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    },
    dispose() {
      mesh.geometry.dispose();
      (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).forEach((m) => m.dispose());
      mesh.dispose();
    },
  };
}
