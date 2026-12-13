/**
 * 파일명: stageGlbModel.ts
 * 설명: 가져온 GLB 임시 자산 구성
 * 작성자: hwlee
 * 작성일자: 2026-12-02
 */
/** 데스크톱 리소스 계약 또는 웹 데이터 형식으로 등록용 GLB 바이트 준비 */
export const stageGlbModel = async (file: File, bytes: ArrayBuffer) => {
  return window.desktop?.stageSceneModel
    ? await window.desktop.stageSceneModel(bytes)
    : {
        data: await new Promise<string>((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '')
          reader.onerror = () => reject(new Error('GLB 파일을 읽을 수 없습니다.'))
          reader.readAsDataURL(file)
        }),
      }
}
