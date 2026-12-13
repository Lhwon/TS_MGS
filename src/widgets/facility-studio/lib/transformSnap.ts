/**
 * 파일명: transformSnap.ts
 * 설명: 변환 핸들 스냅 계산
 * 작성자: hwlee
 * 작성일자: 2026-11-25
 */
import type { Point3 } from '@bem/map3d'

export const transformSnapSteps = [10, 50, 100] as const
export type TransformSnapStep = (typeof transformSnapSteps)[number]
export const defaultTransformSnap: TransformSnapStep = 100

/** 원점 기준의 가장 가까운 격자 간격으로 좌표나 치수 보정 */
export const snapToStep = (value: number, step: number) => Math.round(value / step) * step + 0
/** 배치 원점의 각 좌표를 가장 가까운 정수 밀리미터로 변환 */
export const roundPosition = ({ x, y, z }: Point3): Point3 => ({
  x: snapToStep(x, 1),
  y: snapToStep(y, 1),
  z: snapToStep(z, 1),
})
