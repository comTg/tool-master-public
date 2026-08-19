// 场景 id → 组件。元数据在 lib/scenes.ts，这里只做映射。
//
// 全部静态引入而不是 next/dynamic：八个场景加起来也就几 KB 的路径数据与 JSX，
// 换成动态分包反而会在挂载后多一次往返，地表比天空晚半秒才出现，那一下很明显。

import type { SceneId } from "@/lib/scenes";
import type { ComponentType } from "react";
import City from "./City";
import CloudSea from "./CloudSea";
import Desert from "./Desert";
import Forest from "./Forest";
import Glacier from "./Glacier";
import Grassland from "./Grassland";
import Ocean from "./Ocean";
import SnowMountain from "./SnowMountain";
import type { SceneProps } from "./_shared";

export const SCENE_COMPONENTS: Record<SceneId, ComponentType<SceneProps>> = {
  ocean: Ocean,
  snow: SnowMountain,
  glacier: Glacier,
  grassland: Grassland,
  desert: Desert,
  forest: Forest,
  city: City,
  cloudsea: CloudSea,
};

export type { SceneProps };
