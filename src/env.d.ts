/**
  ● 파일명: env.d.ts
  ● 설명: 파일 입출력과 문서 변경 상태를 전달하는 데스크톱 브리지 타입 선언
  ● 작성자: 이희원
  ● 작성일자: 2026-11-18
 */
/// <reference types="vite/client" />
type DesktopMapProject = import('./shared/desktop/bridge.d.ts').DesktopMapProject
interface Window {
  desktop?: import('./shared/desktop/bridge.d.ts').DesktopBridge
}
